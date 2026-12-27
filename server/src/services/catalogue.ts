import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { ALLERGEN_TERMS, canonicalAllergenList, dishAllergens, isAllergenName } from '../lib/allergens.js';
import { AppError, notFound } from '../lib/errors.js';
import { distanceKm, etaMinutes } from '../lib/geo.js';
import { checkDish, explainBlocked } from '../lib/guardrails.js';
import { billFor } from '../lib/pricing.js';
import { CITY_ALIASES } from '../lib/reference.js';
import { readableId, sha256 } from '../lib/secrets.js';
import { screenDescription } from '../lib/untrusted.js';
import type { Store } from '../store/index.js';
import type {
  BlockedSummary,
  Closest,
  Dish,
  DishView,
  GeoPoint,
  MenuResult,
  Restaurant,
  RestaurantView,
  SearchHit,
  SearchResult,
  User,
  VegType,
} from '../types.js';

/** One stored document per restaurant: a menu is always read together with its restaurant. */
interface MenuDoc {
  restaurant: Restaurant;
  dishes: Dish[];
}

export type Eater = Pick<User, 'diet' | 'allergens' | 'city' | 'lat' | 'lng'>;

export interface DishFilters {
  max_price?: number;
  /** All-in cost (dishes, delivery and tax) for `quantity` portions. */
  max_total?: number;
  quantity?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  veg_only?: boolean;
  jain_only?: boolean;
  veg_type?: VegType;
  exclude_allergens?: string[];
}

export interface SearchFilters extends DishFilters {
  query?: string;
  city?: string;
  cuisine?: string;
  exclude_cuisines?: string[];
  min_rating?: number;
  open_only?: boolean;
  sort_by?: 'rating' | 'price' | 'eta';
  limit?: number;
  dishes_per_restaurant?: number;
}

const MAX_BLOCKED_REASONS = 3;
const MAX_CLOSEST = 3;

const DISH_ORDER: Record<NonNullable<SearchFilters['sort_by']>, (a: DishView, b: DishView) => number> = {
  rating: (a, b) => b.rating - a.rating || a.price - b.price,
  price: (a, b) => a.price - b.price || b.rating - a.rating,
  eta: (a, b) => a.eta_minutes - b.eta_minutes || b.rating - a.rating,
};

const singular = (word: string) => word.replace(/(?<=[a-z]{3})s$/, '');
export const words = (text: string) => (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).map(singular);

const wordSets = new Map<string, Set<string>>();
const wordSet = (text: string) => {
  const cached = wordSets.get(text);
  if (cached) return cached;
  const set = new Set(words(text));
  wordSets.set(text, set);
  return set;
};
/** Shorter readings of a dish name, longest first and dropping from the left: "egg fried rice" → "fried rice" → "egg fried" … */
function partsOf(needles: string[]): string[] {
  const parts: string[] = [];
  for (let size = needles.length - 1; size > 0; size--) {
    for (let from = needles.length - size; from >= 0; from--) parts.push(needles.slice(from, from + size).join(' '));
  }
  return parts;
}

const AVOIDED = ALLERGEN_TERMS.filter(isAllergenName).join('|');
const FREE_OF = new RegExp(String.raw`\b(${AVOIDED})(?:s|es)?[ -]free\b|\b(?:no|without) (${AVOIDED})(?:s|es)?\b`, 'g');

/** Assistants search for "jain food" or "gluten free pasta". Those words are rules, not dish names, so they become filters. */
export function withRulesFrom<F extends DishFilters & { query?: string; cuisine?: string }>(filters: F): F {
  const avoided: string[] = [];
  let jain = false;
  let vegetarian = false;
  const strip = (text: string) => {
    const rest = text
      .toLowerCase()
      .replace(FREE_OF, (_, before?: string, after?: string) => {
        avoided.push((before ?? after)!);
        return ' ';
      })
      .replace(/\bjain\b/g, () => ((jain = true), ' '))
      .replace(/\bvegetarian\b/g, () => ((vegetarian = true), ' '));
    if (rest === text.toLowerCase()) return text;
    const topic = rest.replace(/\b(?:and|foods?|dish(?:es)?|meals?|options?)\b|[,&]/g, ' ').trim();
    if (!/^(?:pure +)?veg$/.test(topic)) return topic || undefined;
    vegetarian = true;
    return undefined;
  };
  const query = filters.query && strip(filters.query);
  const cuisine = filters.cuisine && strip(filters.cuisine);
  if (!jain && !vegetarian && avoided.length === 0) return filters;
  return {
    ...filters,
    query,
    cuisine,
    ...(jain ? { jain_only: true } : {}),
    ...(vegetarian ? { veg_only: true } : {}),
    exclude_allergens: [...(filters.exclude_allergens ?? []), ...avoided],
  };
}

const containsAll = (haystack: string, needles: string[]) => needles.every((needle) => wordSet(haystack).has(needle));

export class Catalogue {
  private readonly restaurants = new Map<string, Restaurant>();
  private readonly dishes = new Map<string, Dish>();
  private readonly menus = new Map<string, Dish[]>();
  private readonly centres = new Map<string, GeoPoint>();

  private constructor(private readonly store: Store) {}

  static async open(store: Store): Promise<Catalogue> {
    const catalogue = new Catalogue(store);
    await catalogue.seedIfChanged();
    for (const menu of await store.find<MenuDoc>('menus', {})) catalogue.index(menu);
    catalogue.locateCities();
    return catalogue;
  }

  /** Seeds on first run and again whenever the dataset files change. */
  private async seedIfChanged(): Promise<void> {
    const read = (name: string) => fs.readFileSync(path.join(config.DATASET_DIR, name), 'utf8');
    const [restaurantsJson, dishesJson] = [read('restaurants.json'), read('dishes.json')];
    const version = sha256(restaurantsJson + dishesJson).slice(0, 16);
    if ((await this.store.get<{ version: string }>('meta', 'catalogue'))?.version === version) return;

    const byRestaurant = Map.groupBy(JSON.parse(dishesJson) as Dish[], (dish) => dish.restaurant_id);
    const docs = (JSON.parse(restaurantsJson) as Restaurant[]).map((restaurant) => ({
      id: restaurant.id,
      doc: { restaurant, dishes: byRestaurant.get(restaurant.id) ?? [] } satisfies MenuDoc,
    }));
    await this.store.setMany('menus', docs);
    await this.store.set('meta', 'catalogue', { version, seeded_at: new Date().toISOString() });
  }

  private index({ restaurant, dishes }: MenuDoc): void {
    this.restaurants.set(restaurant.id, restaurant);
    this.menus.set(restaurant.id, dishes);
    for (const dish of dishes) this.dishes.set(dish.id, dish);
  }

  private locateCities(): void {
    for (const [city, places] of Map.groupBy(this.restaurants.values(), (r) => r.city)) {
      const mean = (pick: (r: Restaurant) => number) => places.reduce((sum, r) => sum + pick(r), 0) / places.length;
      this.centres.set(city, { lat: mean((r) => r.lat), lng: mean((r) => r.lng) });
    }
  }

  get cities(): string[] {
    return [...this.centres.keys()].sort();
  }

  get cuisines(): string[] {
    return [...new Set([...this.restaurants.values()].map((r) => r.cuisine))].sort();
  }

  /** Cuisines someone in this city can order right now. */
  cuisinesIn(city: string): string[] {
    const open = this.listRestaurants().filter((restaurant) => restaurant.city === city && restaurant.is_open);
    return [...new Set(open.map((restaurant) => restaurant.cuisine))].sort();
  }

  get size() {
    return { restaurants: this.restaurants.size, dishes: this.dishes.size };
  }

  /** Every distinct word used in a dish name; the planner's food vocabulary. */
  dishVocabulary(): Set<string> {
    return new Set([...this.dishes.values()].flatMap((dish) => words(dish.name.replace(/\([^)]*\)/g, ''))));
  }

  /** True when one dish somewhere has all of these words in its name. */
  namesADish(terms: string[]): boolean {
    return terms.length > 0 && [...this.dishes.values()].some((dish) => containsAll(dish.name, terms));
  }

  listRestaurants(): Restaurant[] {
    return [...this.restaurants.values()];
  }

  /** Resolves user-typed names ("bangalore", "MUMBAI") to a served city. */
  resolveCity(name: string): string | null {
    const wanted = name.trim().toLowerCase();
    const canonical = CITY_ALIASES[wanted]?.toLowerCase() ?? wanted;
    return this.cities.find((city) => city.toLowerCase() === canonical) ?? null;
  }

  requireCity(name: string): string {
    const city = this.resolveCity(name);
    if (!city) {
      throw new AppError(
        'UNKNOWN_CITY',
        `Twiggy does not deliver in "${name}". Cities: ${this.cities.join(', ')}.`,
        400,
        {
          cities: this.cities,
        },
      );
    }
    return city;
  }

  centreOf(city: string): GeoPoint {
    const centre = this.centres.get(city);
    if (!centre) throw notFound(`City ${city}`, 'UNKNOWN_CITY');
    return centre;
  }

  resolveCuisine(name: string): string | null {
    const wanted = words(name).join(' ');
    return this.cuisines.find((cuisine) => words(cuisine).join(' ') === wanted) ?? null;
  }

  restaurant(id: string): Restaurant {
    const restaurant = this.restaurants.get(id.trim().toUpperCase());
    if (!restaurant) throw notFound(`Restaurant ${id}`, 'RESTAURANT_NOT_FOUND');
    return restaurant;
  }

  dish(id: string): Dish {
    const dish = this.dishes.get(id.trim().toUpperCase());
    if (!dish) throw notFound(`Dish ${id}`, 'DISH_NOT_FOUND');
    return dish;
  }

  findDish(id: string): Dish | null {
    return this.dishes.get(id) ?? null;
  }

  dishView(dish: Dish, eater: Eater): DishView {
    const restaurant = this.restaurant(dish.restaurant_id);
    const verdict = checkDish(dish, eater);
    return {
      ...dish,
      allergens: dishAllergens(dish),
      restaurant_name: restaurant.name,
      cuisine: restaurant.cuisine,
      eta_minutes: etaMinutes(dish.prep_minutes, distanceKm(eater, restaurant)),
      safe_to_order: verdict.safe,
      blocked_reason: verdict.safe ? null : verdict.reason,
    };
  }

  private restaurantView(restaurant: Restaurant, eater: Eater, matching: DishView[]): RestaurantView {
    const km = distanceKm(eater, restaurant);
    const menu = this.menus.get(restaurant.id) ?? [];
    const quickest = matching.length
      ? Math.min(...matching.map((dish) => dish.eta_minutes))
      : etaMinutes(Math.min(...menu.map((dish) => dish.prep_minutes)), km);
    const { id, name, city, cuisine, rating, is_open, open_hours, price_band } = restaurant;
    return {
      id,
      name,
      city,
      cuisine,
      ...screenDescription(restaurant.description, restaurant),
      rating,
      is_open,
      open_hours,
      price_band,
      distance_km: km,
      eta_minutes: quickest,
      min_price: Math.min(...(matching.length ? matching : menu).map((dish) => dish.price)),
      matching_dishes: matching.length,
    };
  }

  private static fits(dish: DishView, filters: DishFilters): boolean {
    const quantity = filters.quantity ?? 1;
    return (
      (filters.max_price === undefined || dish.price <= filters.max_price) &&
      (filters.max_total === undefined || billFor(dish.price * quantity).total <= filters.max_total) &&
      (filters.max_eta_minutes === undefined || dish.eta_minutes <= filters.max_eta_minutes) &&
      (filters.min_spice === undefined || dish.spice_level >= filters.min_spice) &&
      (filters.max_spice === undefined || dish.spice_level <= filters.max_spice) &&
      (!filters.veg_only || dish.veg_type === 'veg') &&
      (!filters.jain_only || (dish.veg_type === 'veg' && dish.jain_friendly)) &&
      (filters.veg_type === undefined || dish.veg_type === filters.veg_type)
    );
  }

  /** Allergens named in one request bind that request exactly like the saved ones. */
  private static avoiding(eater: Eater, extra: string[] = []): Eater {
    return extra.length
      ? { ...eater, allergens: [...new Set([...eater.allergens, ...canonicalAllergenList(extra)])] }
      : eater;
  }

  search(diner: Eater, asked: SearchFilters = {}): SearchResult {
    const filters = withRulesFrom(asked);
    const eater = Catalogue.avoiding(diner, filters.exclude_allergens);
    const city = this.requireCity(filters.city ?? eater.city);
    const { hits, blocked } = this.match(eater, { ...filters, city });
    return {
      city,
      restaurants: hits.slice(0, filters.limit ?? 10),
      blocked,
      closest: hits.length === 0 ? this.closest(eater, { ...filters, city }) : null,
    };
  }

  private match(
    eater: Eater,
    filters: SearchFilters & { city: string },
  ): { hits: SearchHit[]; blocked: BlockedSummary } {
    const key = (name: string) => words(name).join(' ');
    const cuisine = filters.cuisine === undefined ? null : key(filters.cuisine);
    const skipped = new Set(filters.exclude_cuisines?.map(key));
    const needles = words(filters.query ?? '');
    const sortBy = filters.sort_by ?? 'rating';
    // "biryani" means the dish, even at a place called Biryani Hub that only sells seafood.
    const namesADish = this.namesADish(needles);
    const unsafe: DishView[] = [];

    const hits: SearchHit[] = [];
    for (const restaurant of this.restaurants.values()) {
      if (restaurant.city !== filters.city) continue;
      if (filters.open_only !== false && !restaurant.is_open) continue;
      if (cuisine !== null && key(restaurant.cuisine) !== cuisine) continue;
      if (skipped.has(key(restaurant.cuisine))) continue;
      if (filters.min_rating !== undefined && restaurant.rating < filters.min_rating) continue;

      const wholeMenu =
        needles.length === 0 ||
        (!namesADish && (containsAll(restaurant.name, needles) || containsAll(restaurant.cuisine, needles)));
      const candidates = (this.menus.get(restaurant.id) ?? [])
        .filter((dish) => wholeMenu || containsAll(dish.name, needles))
        .map((dish) => this.dishView(dish, eater))
        .filter((dish) => Catalogue.fits(dish, filters));

      const safe = candidates.filter((dish) => dish.safe_to_order).sort(DISH_ORDER[sortBy]);
      unsafe.push(...candidates.filter((dish) => !dish.safe_to_order));
      if (safe.length === 0) continue;
      hits.push({
        ...this.restaurantView(restaurant, eater, safe),
        top_dishes: safe.slice(0, filters.dishes_per_restaurant ?? 3),
      });
    }

    const best = (hit: SearchHit) => hit.top_dishes[0]!;
    // A well-rated kitchen with one mediocre match should not beat a good kitchen with a great one.
    const rating = (hit: SearchHit) => hit.rating + best(hit).rating;
    hits.sort(
      (a, b) =>
        Number(b.is_open) - Number(a.is_open) ||
        (sortBy === 'rating' ? rating(b) - rating(a) : DISH_ORDER[sortBy](best(a), best(b))),
    );
    return { hits, blocked: { count: unsafe.length, reasons: explainBlocked(unsafe, eater, MAX_BLOCKED_REASONS) } };
  }

  /**
   * What to propose when nothing fits. Drops one part of the request at a time, starting
   * with the least surprising, and names what it dropped so the caller can say so.
   */
  private closest(eater: Eater, filters: SearchFilters & { city: string }): Closest | null {
    const { query, cuisine, max_price, max_total, max_eta_minutes, min_rating, min_spice, max_spice, ...rest } =
      filters;
    const topic = { ...(query ? { query } : {}), ...(cuisine ? { cuisine } : {}) };
    const limits = Object.fromEntries(
      Object.entries({ max_price, max_total, max_eta_minutes, min_rating, min_spice, max_spice }).filter(
        ([, value]) => value !== undefined,
      ),
    );
    const best = (relaxed: SearchFilters, dropped: object): Closest | null => {
      const { hits } = this.match(eater, { ...rest, ...relaxed, city: filters.city });
      if (hits.length === 0) return null;
      return { dishes: hits.slice(0, MAX_CLOSEST).map((hit) => hit.top_dishes[0]!), dropped: Object.keys(dropped) };
    };

    const hasTopic = Object.keys(topic).length > 0;
    const hasLimits = Object.keys(limits).length > 0;
    if (hasTopic && hasLimits) {
      const pricier = best({ ...topic, sort_by: 'price' }, limits);
      if (pricier) return pricier;
    }
    for (const phrase of partsOf(words(query ?? ''))) {
      const related = best({ ...limits, query: phrase }, { query });
      if (related) return related;
    }
    return (
      (hasTopic ? best(limits, topic) : null) ??
      (hasLimits ? best({ sort_by: 'price' }, { ...topic, ...limits }) : null)
    );
  }

  menu(
    diner: Eater,
    restaurantId: string,
    asked: DishFilters & { query?: string; include_unsafe?: boolean } = {},
  ): MenuResult {
    const filters = withRulesFrom(asked);
    const eater = Catalogue.avoiding(diner, filters.exclude_allergens);
    const restaurant = this.restaurant(restaurantId);
    const needles = words(filters.query ?? '');
    const matching = (this.menus.get(restaurant.id) ?? [])
      .filter((dish) => needles.length === 0 || containsAll(dish.name, needles))
      .map((dish) => this.dishView(dish, eater))
      .filter((dish) => Catalogue.fits(dish, filters))
      .sort((a, b) => b.rating - a.rating || a.price - b.price);

    const safe = matching.filter((dish) => dish.safe_to_order);
    const unsafe = matching.filter((dish) => !dish.safe_to_order);
    return {
      restaurant: this.restaurantView(restaurant, eater, safe),
      dishes: filters.include_unsafe ? [...safe, ...unsafe] : safe,
      blocked: { count: unsafe.length, reasons: explainBlocked(unsafe, eater, MAX_BLOCKED_REASONS) },
    };
  }

  /** Throws unless the restaurant can take an order for this address right now. */
  assertCanDeliver(restaurant: Restaurant, eater: GeoPoint): void {
    if (!restaurant.is_open) {
      throw new AppError('RESTAURANT_CLOSED', `${restaurant.name} is closed and cannot take orders.`, 409, {
        restaurant_id: restaurant.id,
      });
    }
    const tooFar = this.distanceWarning(restaurant, eater);
    if (tooFar && config.ENFORCE_DELIVERY_RADIUS) {
      throw new AppError('OUT_OF_DELIVERY_RANGE', `${tooFar} Pick a restaurant in your city.`, 409, {
        restaurant_id: restaurant.id,
      });
    }
  }

  distanceWarning(restaurant: Restaurant, eater: GeoPoint): string | null {
    const km = distanceKm(eater, restaurant);
    if (km <= config.DELIVERY_RADIUS_KM) return null;
    return `${restaurant.name} is in ${restaurant.city}, ${Math.round(km)} km from your address.`;
  }

  private async save(id: string, change: (doc: MenuDoc) => MenuDoc): Promise<MenuDoc> {
    const saved = await this.store.transaction(async (tx) => {
      const current = await tx.get<MenuDoc>('menus', id);
      if (!current) throw notFound(`Restaurant ${id}`, 'RESTAURANT_NOT_FOUND');
      const next = change(current);
      tx.set('menus', id, next);
      return next;
    });
    this.index(saved);
    return saved;
  }

  async setOpen(restaurantId: string, isOpen: boolean): Promise<Restaurant> {
    const saved = await this.save(restaurantId, (doc) => ({
      ...doc,
      restaurant: { ...doc.restaurant, is_open: isOpen },
    }));
    return saved.restaurant;
  }

  async addDish(restaurantId: string, input: Omit<Dish, 'id' | 'restaurant_id' | 'rating'>): Promise<Dish> {
    const { rating } = this.restaurant(restaurantId);
    const dish: Dish = {
      ...input,
      id: readableId('D'),
      restaurant_id: restaurantId,
      allergens: dishAllergens(input),
      rating,
    };
    await this.save(restaurantId, (doc) => ({ ...doc, dishes: [...doc.dishes, dish] }));
    return dish;
  }
}
