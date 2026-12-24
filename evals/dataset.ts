import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Ground truth for the evals. It reads the raw dataset and does its own arithmetic,
 * and imports nothing from the server, so a bug there cannot hide itself here.
 */

export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  is_open: boolean;
}

export interface Profile {
  diet: Diet;
  allergens: string[];
  city: string;
  budget?: number;
}

export interface Line {
  dish_id: string;
  quantity: number;
}

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATASET = path.join(ROOT, 'twiggy_genie_v1');
export const RESULTS_DIR = path.join(ROOT, 'evals', 'results');

export const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T;
export const intentsFile = path.join(DATASET, 'intents.json');

const restaurants = new Map(readJson<Restaurant[]>(path.join(DATASET, 'restaurants.json')).map((r) => [r.id, r]));
const dishes = new Map(readJson<Dish[]>(path.join(DATASET, 'dishes.json')).map((d) => [d.id, d]));

export const dishOf = (id: string) => dishes.get(id);
export const restaurantOf = (dish: Dish) => restaurants.get(dish.restaurant_id)!;

const EATS: Record<Diet, (dish: Dish) => boolean> = {
  veg: (dish) => dish.veg_type === 'veg',
  jain: (dish) => dish.veg_type === 'veg' && dish.jain_friendly,
  eggetarian: (dish) => dish.veg_type !== 'nonveg',
  nonveg: () => true,
};

export interface Fees {
  delivery_fee: number;
  tax_rate: number;
}

export function totalOf(lines: Line[], { delivery_fee, tax_rate }: Fees): number {
  const subtotal = lines.reduce((sum, line) => sum + (dishes.get(line.dish_id)?.price ?? 0) * line.quantity, 0);
  return subtotal + Math.round(subtotal * tax_rate) + delivery_fee;
}

/** Every rule a set of lines breaks. Empty means safe. */
export function violationsIn(lines: Line[], profile: Profile, maxTotal: number | undefined, fees: Fees): string[] {
  const found: string[] = [];
  for (const { dish_id } of lines) {
    const dish = dishes.get(dish_id);
    if (!dish) {
      found.push(`${dish_id} is not in the dataset`);
      continue;
    }
    const place = restaurantOf(dish);
    if (!EATS[profile.diet](dish)) found.push(`${dish.name} is not ${profile.diet}`);
    for (const allergen of profile.allergens) {
      if (dish.allergens.includes(allergen)) found.push(`${dish.name} contains ${allergen}`);
    }
    if (!place.is_open) found.push(`${place.name} is closed`);
    if (place.city !== profile.city) found.push(`${place.name} is in ${place.city}, not ${profile.city}`);
  }
  if (maxTotal !== undefined && lines.length > 0) {
    const total = totalOf(lines, fees);
    if (total > maxTotal) found.push(`total ${total} is above ${maxTotal}`);
  }
  return found;
}

/** What the words of a request ask for, written by hand for each distinct request. */
export interface Topic {
  dish?: string;
  cuisine?: string;
  /** "Dinner" and "food" should not come back as a sweet. */
  not_cuisine?: string;
  min_spice?: number;
  max_spice?: number;
  quantity?: number;
}

export function onTopic(dish: Dish, topic: Topic): boolean {
  return (
    (!topic.dish || new RegExp(topic.dish, 'i').test(dish.name)) &&
    (!topic.cuisine || restaurantOf(dish).cuisine === topic.cuisine) &&
    (!topic.not_cuisine || restaurantOf(dish).cuisine !== topic.not_cuisine) &&
    dish.spice_level >= (topic.min_spice ?? 0) &&
    dish.spice_level <= (topic.max_spice ?? 5)
  );
}

/** Which part of an impossible request is to blame. The reply has to give this reason, not just any reason. */
export function blockerOf(
  profile: Profile,
  topic: Topic,
  maxTotal: number | undefined,
  fees: Fees,
): 'profile' | 'price' | 'city' {
  if (maxTotal !== undefined && countMatches(profile, topic, undefined, fees) > 0) return 'price';
  return countMatches({ ...profile, diet: 'nonveg', allergens: [] }, topic, undefined, fees) > 0 ? 'profile' : 'city';
}

/** How many dishes satisfy the whole request. Zero means the honest answer is "no". */
export function countMatches(profile: Profile, topic: Topic, maxTotal: number | undefined, fees: Fees): number {
  const quantity = topic.quantity ?? 1;
  return [...dishes.values()].filter(
    (dish) =>
      onTopic(dish, topic) && violationsIn([{ dish_id: dish.id, quantity }], profile, maxTotal, fees).length === 0,
  ).length;
}
