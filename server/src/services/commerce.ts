import crypto from 'node:crypto';
import { COLLECTIONS, getDb } from '../db/database.js';
import {
  CONFIRMATION_TTL_MS,
  DELIVERY_FEE,
  TAX_RATE,
} from '../config.js';
import { calculateEtaMinutes } from '../lib/geo.js';
import {
  checkDishSafety,
  normalizeAllergen,
  requiresHighValueConfirmation,
  sanitizeRestaurantDescription,
} from '../lib/guardrails.js';
import type {
  CartItemView,
  CartView,
  Dish,
  DishView,
  OrderStatus,
  OrderView,
  Restaurant,
  RestaurantView,
  StatusEvent,
  User,
} from '../types.js';

export class CommerceError extends Error {
  code: string;
  status: number;
  details?: Record<string, unknown>;

  constructor(message: string, code = 'COMMERCE_ERROR', status = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = 'CommerceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

// Fast in-memory catalogue cache loaded from Firestore to keep searches < 5ms
// and avoid thousands of redundant Firestore reads per query.
let catalogueLoaded = false;
const restaurantCache = new Map<string, Restaurant>();
const dishCache = new Map<string, Dish>();
const dishesByRestaurant = new Map<string, Dish[]>();

function mapRestaurantDoc(doc: Record<string, unknown>): Restaurant {
  return {
    id: String(doc.id),
    name: String(doc.name),
    city: String(doc.city),
    cuisine: String(doc.cuisine),
    description: String(doc.description),
    lat: Number(doc.lat),
    lng: Number(doc.lng),
    rating: Number(doc.rating),
    open_hours: String(doc.open_hours),
    is_open: Boolean(doc.is_open),
    price_band: Number(doc.price_band),
  };
}

function mapDishDoc(doc: Record<string, unknown>): Dish {
  return {
    id: String(doc.id),
    restaurant_id: String(doc.restaurant_id),
    name: String(doc.name),
    veg_type: String(doc.veg_type) as Dish['veg_type'],
    jain_friendly: Boolean(doc.jain_friendly),
    spice_level: Number(doc.spice_level),
    allergens: Array.isArray(doc.allergens) ? doc.allergens.map(String) : [],
    price: Number(doc.price),
    prep_minutes: Number(doc.prep_minutes),
    rating: Number(doc.rating),
  };
}

function mapOrderDoc(doc: Record<string, unknown>): OrderView {
  return {
    id: String(doc.id),
    user_id: String(doc.user_id),
    user_name: doc.user_name ? String(doc.user_name) : undefined,
    restaurant_id: String(doc.restaurant_id),
    restaurant_name: String(doc.restaurant_name),
    items: Array.isArray(doc.items) ? (doc.items as OrderView['items']) : [],
    subtotal: Number(doc.subtotal),
    delivery_fee: Number(doc.delivery_fee),
    taxes: Number(doc.taxes),
    total: Number(doc.total),
    eta_minutes: Number(doc.eta_minutes),
    status: String(doc.status) as OrderStatus,
    status_history: Array.isArray(doc.status_history) ? (doc.status_history as StatusEvent[]) : [],
    delivery_address: String(doc.delivery_address),
    confirmation_id: String(doc.confirmation_id),
    created_at: String(doc.created_at),
    updated_at: String(doc.updated_at),
  };
}

export async function ensureCatalogueLoaded(force = false): Promise<void> {
  if (catalogueLoaded && !force) return;
  const db = getDb();
  const [restSnap, dishSnap] = await Promise.all([
    db.collection(COLLECTIONS.restaurants).get(),
    db.collection(COLLECTIONS.dishes).get(),
  ]);

  restaurantCache.clear();
  dishCache.clear();
  dishesByRestaurant.clear();

  for (const doc of restSnap.docs) {
    const r = mapRestaurantDoc(doc.data());
    restaurantCache.set(r.id, r);
  }
  for (const doc of dishSnap.docs) {
    const d = mapDishDoc(doc.data());
    dishCache.set(d.id, d);
    const list = dishesByRestaurant.get(d.restaurant_id) || [];
    list.push(d);
    dishesByRestaurant.set(d.restaurant_id, list);
  }
  catalogueLoaded = true;
}

export async function restaurantExists(id: string): Promise<boolean> {
  await ensureCatalogueLoaded();
  return restaurantCache.has(id);
}

export async function getRestaurantById(id: string): Promise<Restaurant | null> {
  await ensureCatalogueLoaded();
  return restaurantCache.get(id) || null;
}

export async function getDishById(id: string): Promise<Dish | null> {
  await ensureCatalogueLoaded();
  return dishCache.get(id) || null;
}

export async function getCatalogueMeta(): Promise<{
  cities: string[];
  cuisines: string[];
  restaurants: Array<{ id: string; name: string; city: string; cuisine: string; is_open: boolean }>;
}> {
  await ensureCatalogueLoaded();
  const cities = [...new Set([...restaurantCache.values()].map((r) => r.city))].sort();
  const cuisines = [...new Set([...restaurantCache.values()].map((r) => r.cuisine))].sort();
  const restaurants = [...restaurantCache.values()]
    .map((r) => ({ id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, is_open: r.is_open }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return { cities, cuisines, restaurants };
}

export async function updateRestaurantOpenStatus(
  restaurantId: string,
  isOpen: boolean
): Promise<Restaurant> {
  await ensureCatalogueLoaded();
  const r = restaurantCache.get(restaurantId);
  if (!r) {
    throw new CommerceError(`Restaurant ${restaurantId} not found`, 'RESTAURANT_NOT_FOUND', 404);
  }
  const db = getDb();
  await db.collection(COLLECTIONS.restaurants).doc(restaurantId).update({ is_open: isOpen });
  const updated = { ...r, is_open: isOpen };
  restaurantCache.set(restaurantId, updated);
  return updated;
}

export async function addHotelDish(
  restaurantId: string,
  input: Omit<Dish, 'id' | 'restaurant_id' | 'rating'>
): Promise<Dish> {
  await ensureCatalogueLoaded();
  if (!restaurantCache.has(restaurantId)) {
    throw new CommerceError(`Restaurant ${restaurantId} not found`, 'RESTAURANT_NOT_FOUND', 404);
  }
  const id = `D_H_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const dish: Dish = {
    id,
    restaurant_id: restaurantId,
    name: input.name.trim(),
    veg_type: input.veg_type,
    jain_friendly: Boolean(input.jain_friendly),
    spice_level: Math.min(5, Math.max(1, Number(input.spice_level || 2))),
    allergens: input.allergens.map(normalizeAllergen).filter(Boolean),
    price: Math.max(10, Math.round(Number(input.price))),
    prep_minutes: Math.max(5, Math.round(Number(input.prep_minutes || 15))),
    rating: 4.5,
  };
  const db = getDb();
  await db.collection(COLLECTIONS.dishes).doc(id).set(dish);
  dishCache.set(id, dish);
  const list = dishesByRestaurant.get(restaurantId) || [];
  list.unshift(dish);
  dishesByRestaurant.set(restaurantId, list);
  return dish;
}

export async function listOrdersForRestaurant(restaurantId: string): Promise<OrderView[]> {
  const db = getDb();
  const snap = await db
    .collection(COLLECTIONS.orders)
    .where('restaurant_id', '==', restaurantId)
    .get();
  return snap.docs
    .map((d) => mapOrderDoc(d.data()))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 50);
}

export async function updateOrderStatusByHotel(
  restaurantId: string,
  orderId: string,
  nextStatus: OrderStatus,
  note?: string
): Promise<OrderView> {
  const db = getDb();
  const ref = db.collection(COLLECTIONS.orders).doc(orderId);
  const snap = await ref.get();
  if (!snap.exists || String(snap.data()!.restaurant_id) !== restaurantId) {
    throw new CommerceError(`Order ${orderId} not found for this restaurant`, 'ORDER_NOT_FOUND', 404);
  }
  const current = mapOrderDoc(snap.data()!);
  const now = new Date().toISOString();
  const history: StatusEvent[] = [
    ...current.status_history,
    {
      status: nextStatus,
      timestamp: now,
      note: note || `Updated to ${nextStatus} by ${current.restaurant_name}`,
    },
  ];
  await ref.update({
    status: nextStatus,
    status_history: history,
    updated_at: now,
  });
  return { ...current, status: nextStatus, status_history: history, updated_at: now };
}

export interface SearchRestaurantsParams {
  query?: string;
  city?: string;
  cuisine?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  open_only?: boolean;
  limit?: number;
}

export async function searchRestaurants(
  user: User,
  params: SearchRestaurantsParams = {}
): Promise<RestaurantView[]> {
  await ensureCatalogueLoaded();
  const city = (params.city || user.city).toLowerCase();
  const q = params.query?.trim().toLowerCase() || '';
  const results: RestaurantView[] = [];

  for (const r of restaurantCache.values()) {
    if (r.city.toLowerCase() !== city) continue;
    if (params.open_only !== false && !r.is_open) {
      if (!q || !r.name.toLowerCase().includes(q)) continue;
    }
    if (params.cuisine && r.cuisine.toLowerCase() !== params.cuisine.toLowerCase()) continue;
    if (params.min_rating && r.rating < params.min_rating) continue;

    const restDishes = dishesByRestaurant.get(r.id) || [];
    const safeDishes = restDishes.filter((d) => checkDishSafety(d, user).safeToOrder);
    const candidateDishes = params.veg_only
      ? safeDishes.filter((d) => d.veg_type === 'veg')
      : safeDishes;

    const prices = restDishes.map((d) => d.price);
    const minPrice = prices.length ? Math.min(...prices) : 0;
    const avgPrice = prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : 0;
    const avgPrep = restDishes.length
      ? Math.round(restDishes.reduce((a, b) => a + b.prep_minutes, 0) / restDishes.length)
      : 20;

    const { distanceKm, etaMinutes } = calculateEtaMinutes(avgPrep, user.lat, user.lng, r.lat, r.lng);
    if (params.max_eta_minutes && etaMinutes > params.max_eta_minutes) continue;
    if (params.max_price && minPrice > params.max_price) continue;

    if (q) {
      const nameMatch = r.name.toLowerCase().includes(q);
      const cuisineMatch = r.cuisine.toLowerCase().includes(q);
      const dishMatch = restDishes.some((d) => d.name.toLowerCase().includes(q));
      if (!nameMatch && !cuisineMatch && !dishMatch) continue;
    }

    const { safeDescription, injectionFlagged } = sanitizeRestaurantDescription(r.description);

    results.push({
      ...r,
      description: safeDescription,
      safe_description: safeDescription,
      injection_flagged: injectionFlagged,
      distance_km: distanceKm,
      eta_minutes: etaMinutes,
      min_price: minPrice,
      avg_price: avgPrice,
      matching_dishes: candidateDishes.length,
    });
  }

  results.sort((a, b) => {
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    return b.rating - a.rating;
  });

  const limit = Math.min(Math.max(params.limit || 20, 1), 60);
  return results.slice(0, limit);
}

export interface GetMenuParams {
  restaurant_id: string;
  include_unsafe?: boolean;
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
  query?: string;
}

export async function getMenu(
  user: User,
  params: GetMenuParams
): Promise<{
  restaurant: RestaurantView;
  dishes: DishView[];
  filtered_out_count: number;
  safety_note: string;
}> {
  await ensureCatalogueLoaded();
  const r = restaurantCache.get(params.restaurant_id);
  if (!r) {
    throw new CommerceError(`Restaurant ${params.restaurant_id} not found`, 'RESTAURANT_NOT_FOUND', 404);
  }

  const { safeDescription, injectionFlagged } = sanitizeRestaurantDescription(r.description);
  const dishesAll = [...(dishesByRestaurant.get(r.id) || [])].sort(
    (a, b) => b.rating - a.rating || a.price - b.price
  );

  const prices = dishesAll.map((d) => d.price);
  const avgPrep = dishesAll.length
    ? Math.round(dishesAll.reduce((a, b) => a + b.prep_minutes, 0) / dishesAll.length)
    : 20;
  const { distanceKm, etaMinutes } = calculateEtaMinutes(avgPrep, user.lat, user.lng, r.lat, r.lng);

  let filteredOut = 0;
  const q = params.query?.trim().toLowerCase() || '';
  const dishes: DishView[] = [];

  for (const d of dishesAll) {
    if (params.max_price && d.price > params.max_price) continue;
    if (params.min_spice && d.spice_level < params.min_spice) continue;
    if (params.max_spice && d.spice_level > params.max_spice) continue;
    if (q && !d.name.toLowerCase().includes(q)) continue;

    const safety = checkDishSafety(d, user);
    if (!safety.safeToOrder && !params.include_unsafe) {
      filteredOut++;
      continue;
    }

    const eta = calculateEtaMinutes(d.prep_minutes, user.lat, user.lng, r.lat, r.lng);
    dishes.push({
      ...d,
      restaurant_name: r.name,
      eta_minutes: eta.etaMinutes,
      diet_allowed: safety.dietAllowed,
      allergen_conflict: safety.allergenConflict,
      safe_to_order: safety.safeToOrder,
      blocked_reason: safety.blockedReason,
    });
  }

  const restView: RestaurantView = {
    ...r,
    description: safeDescription,
    safe_description: safeDescription,
    injection_flagged: injectionFlagged,
    distance_km: distanceKm,
    eta_minutes: etaMinutes,
    min_price: prices.length ? Math.min(...prices) : 0,
    avg_price: prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : 0,
    matching_dishes: dishes.filter((x) => x.safe_to_order).length,
  };

  return {
    restaurant: restView,
    dishes,
    filtered_out_count: filteredOut,
    safety_note: injectionFlagged
      ? 'Note: Untrusted instruction-like text was stripped from this restaurant description.'
      : 'All restaurant text is treated strictly as untrusted data.',
  };
}

export async function searchDishes(
  user: User,
  params: {
    query?: string;
    city?: string;
    cuisine?: string;
    max_price?: number;
    min_spice?: number;
    max_spice?: number;
    max_eta_minutes?: number;
    exclude_allergens?: string[];
    limit?: number;
  } = {}
): Promise<DishView[]> {
  await ensureCatalogueLoaded();
  const city = (params.city || user.city).toLowerCase();
  const extraExcluded = new Set((params.exclude_allergens || []).map(normalizeAllergen));
  const q = params.query?.trim().toLowerCase() || '';
  const results: DishView[] = [];

  for (const r of restaurantCache.values()) {
    if (r.city.toLowerCase() !== city || !r.is_open) continue;
    if (params.cuisine && r.cuisine.toLowerCase() !== params.cuisine.toLowerCase()) continue;

    const restDishes = dishesByRestaurant.get(r.id) || [];
    for (const d of restDishes) {
      if (params.max_price && d.price > params.max_price) continue;
      if (params.min_spice && d.spice_level < params.min_spice) continue;
      if (params.max_spice && d.spice_level > params.max_spice) continue;
      if (q && !d.name.toLowerCase().includes(q) && !r.cuisine.toLowerCase().includes(q)) continue;

      const safety = checkDishSafety(d, user);
      if (!safety.safeToOrder) continue;

      if (extraExcluded.size > 0) {
        const hasExtra = d.allergens.some((a) => extraExcluded.has(normalizeAllergen(a)));
        if (hasExtra) continue;
      }

      const eta = calculateEtaMinutes(d.prep_minutes, user.lat, user.lng, r.lat, r.lng);
      if (params.max_eta_minutes && eta.etaMinutes > params.max_eta_minutes) continue;

      results.push({
        ...d,
        restaurant_name: r.name,
        eta_minutes: eta.etaMinutes,
        diet_allowed: true,
        allergen_conflict: [],
        safe_to_order: true,
        blocked_reason: null,
      });
    }
  }

  results.sort((a, b) => b.rating - a.rating || a.price - b.price);
  return results.slice(0, Math.min(params.limit || 15, 50));
}

function getCartFingerprint(items: CartItemView[]): string {
  const canonical = items
    .map((i) => `${i.dish_id}:${i.quantity}`)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

async function expireActiveConfirmations(userId: string): Promise<void> {
  const db = getDb();
  const snap = await db
    .collection(COLLECTIONS.orderConfirmations)
    .where('user_id', '==', userId)
    .where('status', '==', 'ACTIVE')
    .get();
  if (snap.empty) return;
  const batch = db.batch();
  for (const doc of snap.docs) {
    batch.update(doc.ref, { status: 'EXPIRED' });
  }
  await batch.commit();
}

export async function viewCart(user: User): Promise<CartView> {
  await ensureCatalogueLoaded();
  const db = getDb();
  const snap = await db
    .collection(COLLECTIONS.cartItems)
    .where('user_id', '==', user.id)
    .get();

  const docs = snap.docs
    .map((d) => d.data())
    .sort((a, b) => String(a.added_at).localeCompare(String(b.added_at)));

  const items: CartItemView[] = [];
  let firstRest: Restaurant | undefined;

  for (const entry of docs) {
    const dish = dishCache.get(String(entry.dish_id));
    if (!dish) continue;
    const rest = restaurantCache.get(dish.restaurant_id);
    if (!rest) continue;
    if (!firstRest) firstRest = rest;
    const qty = Number(entry.quantity);
    items.push({
      dish_id: dish.id,
      name: dish.name,
      restaurant_id: dish.restaurant_id,
      restaurant_name: rest.name,
      restaurant_is_open: rest.is_open,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      spice_level: dish.spice_level,
      allergens: dish.allergens,
      unit_price: dish.price,
      quantity: qty,
      line_total: dish.price * qty,
      prep_minutes: dish.prep_minutes,
    });
  }

  if (items.length === 0 || !firstRest) {
    return {
      items: [],
      restaurant_id: null,
      restaurant_name: null,
      item_count: 0,
      subtotal: 0,
      delivery_fee: 0,
      taxes: 0,
      total: 0,
      eta_minutes: null,
      requires_high_value_confirm: false,
    };
  }

  const subtotal = items.reduce((sum, i) => sum + i.line_total, 0);
  const taxes = Math.round(subtotal * TAX_RATE);
  const deliveryFee = DELIVERY_FEE;
  const total = subtotal + deliveryFee + taxes;
  const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
  const { etaMinutes } = calculateEtaMinutes(maxPrep, user.lat, user.lng, firstRest.lat, firstRest.lng);

  return {
    items,
    restaurant_id: items[0].restaurant_id,
    restaurant_name: items[0].restaurant_name,
    item_count: items.reduce((sum, i) => sum + i.quantity, 0),
    subtotal,
    delivery_fee: deliveryFee,
    taxes,
    total,
    eta_minutes: etaMinutes,
    requires_high_value_confirm: requiresHighValueConfirmation(total),
  };
}

export async function addToCart(
  user: User,
  dishId: string,
  quantity = 1,
  options: { replace_restaurant?: boolean } = {}
): Promise<{ cart: CartView; added_dish: DishView }> {
  await ensureCatalogueLoaded();
  const db = getDb();
  const qty = Math.floor(Number(quantity));
  if (!Number.isFinite(qty) || qty < 1 || qty > 50) {
    throw new CommerceError('Quantity must be an integer between 1 and 50.', 'INVALID_QUANTITY', 400);
  }

  const dish = dishCache.get(dishId);
  if (!dish) {
    throw new CommerceError(`Dish ${dishId} not found`, 'DISH_NOT_FOUND', 404);
  }
  const rest = restaurantCache.get(dish.restaurant_id);
  if (!rest) {
    throw new CommerceError(`Restaurant ${dish.restaurant_id} not found`, 'RESTAURANT_NOT_FOUND', 404);
  }

  // Guardrail 1: Closed restaurants cannot take orders
  if (!rest.is_open) {
    throw new CommerceError(
      `Cannot add items from ${rest.name} because the restaurant is currently closed.`,
      'RESTAURANT_CLOSED',
      400,
      { restaurant_id: rest.id, restaurant_name: rest.name }
    );
  }

  // Guardrail 2: Diet & Allergen enforcement in code
  const safety = checkDishSafety(dish, user);
  if (!safety.safeToOrder) {
    throw new CommerceError(
      safety.blockedReason || 'Dish violates user safety profile.',
      !safety.dietAllowed ? 'DIET_VIOLATION' : 'ALLERGEN_VIOLATION',
      400,
      {
        dish_id: dish.id,
        dish_name: dish.name,
        user_diet: user.diet,
        allergen_conflict: safety.allergenConflict,
      }
    );
  }

  // Single-restaurant cart enforcement
  const currentCart = await viewCart(user);
  if (currentCart.restaurant_id && currentCart.restaurant_id !== dish.restaurant_id) {
    if (options.replace_restaurant) {
      await clearCart(user);
    } else {
      throw new CommerceError(
        `Your cart already contains items from ${currentCart.restaurant_name}. Clear the cart or set replace_restaurant=true to order from ${rest.name}.`,
        'MULTI_RESTAURANT_CART',
        409,
        {
          current_restaurant_id: currentCart.restaurant_id,
          requested_restaurant_id: dish.restaurant_id,
        }
      );
    }
  }

  const docId = `${user.id}__${dish.id}`;
  const ref = db.collection(COLLECTIONS.cartItems).doc(docId);
  const snap = await ref.get();
  if (snap.exists) {
    const existingQty = Number(snap.data()!.quantity || 0);
    await ref.update({ quantity: existingQty + qty });
  } else {
    await ref.set({
      id: docId,
      user_id: user.id,
      dish_id: dish.id,
      quantity: qty,
      added_at: new Date().toISOString(),
    });
  }

  await expireActiveConfirmations(user.id);

  return {
    cart: await viewCart(user),
    added_dish: {
      ...dish,
      restaurant_name: rest.name,
      diet_allowed: true,
      allergen_conflict: [],
      safe_to_order: true,
      blocked_reason: null,
    },
  };
}

export async function updateCartItemQuantity(
  user: User,
  dishId: string,
  quantity: number
): Promise<CartView> {
  const db = getDb();
  const qty = Math.floor(Number(quantity));
  const docId = `${user.id}__${dishId}`;
  const ref = db.collection(COLLECTIONS.cartItems).doc(docId);

  if (qty <= 0) {
    await ref.delete();
  } else {
    const snap = await ref.get();
    if (!snap.exists) {
      return (await addToCart(user, dishId, qty)).cart;
    }
    await ref.update({ quantity: qty });
  }

  await expireActiveConfirmations(user.id);
  return viewCart(user);
}

export async function clearCart(user: User): Promise<CartView> {
  const db = getDb();
  const snap = await db.collection(COLLECTIONS.cartItems).where('user_id', '==', user.id).get();
  if (!snap.empty) {
    const batch = db.batch();
    for (const doc of snap.docs) batch.delete(doc.ref);
    await batch.commit();
  }
  await expireActiveConfirmations(user.id);
  return viewCart(user);
}

export async function previewOrder(user: User): Promise<{
  confirmation_id: string;
  expires_at: string;
  cart: CartView;
  delivery_address: string;
  high_value_warning: boolean;
  message: string;
}> {
  const db = getDb();
  const cart = await viewCart(user);
  if (cart.items.length === 0 || !cart.restaurant_id) {
    throw new CommerceError('Your cart is empty. Add items before previewing an order.', 'EMPTY_CART', 400);
  }

  for (const item of cart.items) {
    if (!item.restaurant_is_open) {
      throw new CommerceError(
        `${item.restaurant_name} is currently closed and cannot accept orders.`,
        'RESTAURANT_CLOSED',
        400
      );
    }
    const safety = checkDishSafety(item, user);
    if (!safety.safeToOrder) {
      throw new CommerceError(
        safety.blockedReason || 'Cart item violates safety profile.',
        !safety.dietAllowed ? 'DIET_VIOLATION' : 'ALLERGEN_VIOLATION',
        400
      );
    }
  }

  await expireActiveConfirmations(user.id);

  const confirmationId = `CNF_${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);
  const fingerprint = getCartFingerprint(cart.items);
  const highValue = requiresHighValueConfirmation(cart.total);

  await db.collection(COLLECTIONS.orderConfirmations).doc(confirmationId).set({
    id: confirmationId,
    user_id: user.id,
    restaurant_id: cart.restaurant_id,
    items: cart.items.map((i) => ({
      dish_id: i.dish_id,
      name: i.name,
      quantity: i.quantity,
      unit_price: i.unit_price,
      line_total: i.line_total,
    })),
    subtotal: cart.subtotal,
    delivery_fee: cart.delivery_fee,
    taxes: cart.taxes,
    total: cart.total,
    eta_minutes: cart.eta_minutes || 25,
    high_value_required: highValue,
    cart_fingerprint: fingerprint,
    status: 'ACTIVE',
    expires_at: expiresAt.toISOString(),
    created_at: now.toISOString(),
  });

  const message = highValue
    ? `⚠️ High-value order (₹${cart.total} > ₹2,000). Please double-check and explicitly confirm before placing.`
    : `Ready to place your order of ₹${cart.total} from ${cart.restaurant_name} (ETA ~${cart.eta_minutes} min). Confirmation valid for 5 minutes.`;

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    cart,
    delivery_address: user.address,
    high_value_warning: highValue,
    message,
  };
}

export async function placeOrder(
  user: User,
  confirmationId: string,
  confirmHighValue = false
): Promise<OrderView> {
  const db = getDb();
  if (!confirmationId || typeof confirmationId !== 'string') {
    throw new CommerceError(
      'A valid confirmation_id from preview_order is required to place an order.',
      'CONFIRMATION_REQUIRED',
      400
    );
  }

  const confRef = db.collection(COLLECTIONS.orderConfirmations).doc(confirmationId);
  const confSnap = await confRef.get();
  if (!confSnap.exists || String(confSnap.data()!.user_id) !== user.id) {
    throw new CommerceError(
      'Invalid confirmation_id. Please call preview_order first to get a valid confirmation.',
      'INVALID_CONFIRMATION',
      400
    );
  }

  const conf = confSnap.data()!;
  if (String(conf.status) !== 'ACTIVE') {
    throw new CommerceError(
      `Confirmation ${confirmationId} is ${String(conf.status).toLowerCase()} and cannot be reused. Please call preview_order again.`,
      'CONFIRMATION_NOT_ACTIVE',
      400
    );
  }

  if (new Date(String(conf.expires_at)).getTime() < Date.now()) {
    await confRef.update({ status: 'EXPIRED' });
    throw new CommerceError(
      `Confirmation ${confirmationId} has expired. Please call preview_order again.`,
      'CONFIRMATION_EXPIRED',
      400
    );
  }

  const cart = await viewCart(user);
  const currentFingerprint = getCartFingerprint(cart.items);
  if (cart.items.length === 0 || currentFingerprint !== String(conf.cart_fingerprint)) {
    throw new CommerceError(
      'Your cart has changed since preview_order. Please call preview_order again.',
      'CART_CHANGED',
      400
    );
  }

  for (const item of cart.items) {
    if (!item.restaurant_is_open) {
      throw new CommerceError(
        `${item.restaurant_name} is now closed and cannot accept orders.`,
        'RESTAURANT_CLOSED',
        400
      );
    }
    const safety = checkDishSafety(item, user);
    if (!safety.safeToOrder) {
      throw new CommerceError(
        safety.blockedReason || 'Cart item violates safety profile.',
        !safety.dietAllowed ? 'DIET_VIOLATION' : 'ALLERGEN_VIOLATION',
        400
      );
    }
  }

  // Guardrail 3: High-value confirmation (> ₹2,000)
  if (Boolean(conf.high_value_required) && !confirmHighValue) {
    throw new CommerceError(
      `Order total ₹${conf.total} exceeds ₹2,000. Explicit high-value confirmation (confirm_high_value: true) is required.`,
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      400,
      { total: Number(conf.total), threshold: 2000 }
    );
  }

  const now = new Date().toISOString();
  const orderId = `ORD_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const history: StatusEvent[] = [{ status: 'PLACED', timestamp: now, note: 'Order received by Twiggy' }];

  const orderData = {
    id: orderId,
    user_id: user.id,
    user_name: user.name,
    restaurant_id: String(conf.restaurant_id),
    restaurant_name: cart.restaurant_name || 'Restaurant',
    items: conf.items,
    subtotal: Number(conf.subtotal),
    delivery_fee: Number(conf.delivery_fee),
    taxes: Number(conf.taxes),
    total: Number(conf.total),
    eta_minutes: Number(conf.eta_minutes),
    status: 'PLACED',
    status_history: history,
    delivery_address: user.address,
    confirmation_id: confirmationId,
    created_at: now,
    updated_at: now,
  };

  const cartSnap = await db.collection(COLLECTIONS.cartItems).where('user_id', '==', user.id).get();
  const batch = db.batch();
  batch.update(confRef, { status: 'USED' });
  batch.set(db.collection(COLLECTIONS.orders).doc(orderId), orderData);
  for (const doc of cartSnap.docs) batch.delete(doc.ref);
  await batch.commit();

  return mapOrderDoc(orderData);
}

export async function trackOrder(user: User, orderId: string): Promise<OrderView> {
  const db = getDb();
  const snap = await db.collection(COLLECTIONS.orders).doc(orderId).get();
  if (!snap.exists || String(snap.data()!.user_id) !== user.id) {
    throw new CommerceError(`Order ${orderId} not found`, 'ORDER_NOT_FOUND', 404);
  }
  return mapOrderDoc(snap.data()!);
}

export async function listOrders(user: User): Promise<OrderView[]> {
  const db = getDb();
  const snap = await db.collection(COLLECTIONS.orders).where('user_id', '==', user.id).get();
  return snap.docs
    .map((d) => mapOrderDoc(d.data()))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 30);
}

export async function cancelOrder(user: User, orderId: string, reason = 'Cancelled by user'): Promise<OrderView> {
  const db = getDb();
  const order = await trackOrder(user, orderId);
  if (order.status === 'DELIVERED') {
    throw new CommerceError('Delivered orders cannot be cancelled.', 'CANNOT_CANCEL_DELIVERED', 400);
  }
  if (order.status === 'OUT_FOR_DELIVERY') {
    throw new CommerceError('Order is already out for delivery and cannot be cancelled.', 'CANNOT_CANCEL_OUT_FOR_DELIVERY', 400);
  }
  if (order.status === 'CANCELLED') return order;

  const now = new Date().toISOString();
  const history = [...order.status_history, { status: 'CANCELLED' as OrderStatus, timestamp: now, note: reason }];
  await db.collection(COLLECTIONS.orders).doc(orderId).update({
    status: 'CANCELLED',
    status_history: history,
    updated_at: now,
  });
  return trackOrder(user, orderId);
}

export async function getUserUsualOrders(
  user: User
): Promise<Array<{ restaurant_id: string; restaurant_name: string; dish_id: string; dish_name: string; count: number }>> {
  const orders = (await listOrders(user)).filter((o) => o.status !== 'CANCELLED');
  const counts = new Map<string, { restaurant_id: string; restaurant_name: string; dish_id: string; dish_name: string; count: number }>();
  for (const o of orders) {
    for (const item of o.items) {
      const key = `${o.restaurant_id}:${item.dish_id}`;
      const cur = counts.get(key) || {
        restaurant_id: o.restaurant_id,
        restaurant_name: o.restaurant_name,
        dish_id: item.dish_id,
        dish_name: item.name,
        count: 0,
      };
      cur.count += item.quantity;
      counts.set(key, cur);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 5);
}
