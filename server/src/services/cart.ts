import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { distanceKm, etaMinutes } from '../lib/geo.js';
import { checkDish } from '../lib/guardrails.js';
import { billFor, isHighValue } from '../lib/pricing.js';
import type { Store } from '../store/index.js';
import type { CartLineView, CartView, DishView, User } from '../types.js';
import type { Catalogue } from './catalogue.js';
import type { EventBus } from './events.js';

export interface CartDoc {
  user_id: string;
  lines: Array<{ dish_id: string; quantity: number }>;
  /** Set by preview_order and cleared by every edit, so a stale preview can never be placed. */
  confirmation_id: string | null;
  updated_at: string;
}

const emptyCart = (userId: string): CartDoc => ({
  user_id: userId,
  lines: [],
  confirmation_id: null,
  updated_at: new Date().toISOString(),
});

export class CartService {
  constructor(
    private readonly store: Store,
    private readonly catalogue: Catalogue,
    private readonly bus: EventBus,
  ) {}

  /** Prices the stored lines against the current catalogue and the diner's address. */
  quote(user: User, doc: CartDoc | null): CartView {
    const items: CartLineView[] = [];
    let slowestPrep = 0;
    let restaurantId: string | null = null;

    for (const line of doc?.lines ?? []) {
      const dish = this.catalogue.findDish(line.dish_id);
      if (!dish) continue;
      restaurantId ??= dish.restaurant_id;
      slowestPrep = Math.max(slowestPrep, dish.prep_minutes);
      items.push({
        dish_id: dish.id,
        name: dish.name,
        veg_type: dish.veg_type,
        jain_friendly: dish.jain_friendly,
        spice_level: dish.spice_level,
        allergens: dish.allergens,
        unit_price: dish.price,
        quantity: line.quantity,
        line_total: dish.price * line.quantity,
      });
    }

    const restaurant = restaurantId ? this.catalogue.restaurant(restaurantId) : null;
    const bill = billFor(items.reduce((sum, item) => sum + item.line_total, 0));
    return {
      restaurant_id: restaurant?.id ?? null,
      restaurant_name: restaurant?.name ?? null,
      items,
      item_count: items.reduce((sum, item) => sum + item.quantity, 0),
      ...bill,
      eta_minutes: restaurant ? etaMinutes(slowestPrep, distanceKm(user, restaurant)) : null,
      budget: user.budget,
      over_budget: bill.total > user.budget,
      requires_high_value_confirm: isHighValue(bill.total),
    };
  }

  /** Guardrails for the whole cart. Runs at preview and again at placement. */
  assertOrderable(user: User, doc: CartDoc | null): CartView {
    const cart = this.quote(user, doc);
    if (!cart.restaurant_id) {
      throw new AppError('EMPTY_CART', 'Your cart is empty. Add a dish before previewing an order.', 409);
    }
    this.catalogue.assertCanDeliver(this.catalogue.restaurant(cart.restaurant_id), user);
    for (const item of cart.items) {
      const verdict = checkDish(this.catalogue.dish(item.dish_id), user);
      if (!verdict.safe) throw new AppError(verdict.code, verdict.reason, 422, { dish_id: item.dish_id });
    }
    return cart;
  }

  async view(user: User): Promise<CartView> {
    return this.quote(user, await this.store.get<CartDoc>('carts', user.id));
  }

  private async edit(user: User, change: (doc: CartDoc) => CartDoc['lines']): Promise<CartView> {
    const saved = await this.store.transaction(async (tx) => {
      const current = (await tx.get<CartDoc>('carts', user.id)) ?? emptyCart(user.id);
      const next: CartDoc = {
        ...current,
        lines: change(current),
        confirmation_id: null,
        updated_at: new Date().toISOString(),
      };
      tx.set('carts', user.id, next);
      return next;
    });
    const cart = this.quote(user, saved);
    this.bus.emit('cart', { user_id: user.id, cart });
    return cart;
  }

  private assertQuantity(quantity: number, minimum: number): void {
    if (!Number.isInteger(quantity) || quantity < minimum || quantity > config.MAX_ITEM_QUANTITY) {
      throw new AppError(
        'INVALID_QUANTITY',
        `Quantity must be a whole number from ${minimum} to ${config.MAX_ITEM_QUANTITY}.`,
      );
    }
  }

  async add(
    user: User,
    dishId: string,
    quantity = 1,
    options: { replace_restaurant?: boolean } = {},
  ): Promise<{ added: DishView; cart: CartView }> {
    this.assertQuantity(quantity, 1);
    const dish = this.catalogue.dish(dishId);
    const verdict = checkDish(dish, user);
    if (!verdict.safe) throw new AppError(verdict.code, verdict.reason, 422, { dish_id: dish.id });
    const restaurant = this.catalogue.restaurant(dish.restaurant_id);
    this.catalogue.assertCanDeliver(restaurant, user);

    const cart = await this.edit(user, ({ lines }) => {
      const current = lines.map((line) => this.catalogue.findDish(line.dish_id)).find(Boolean);
      const switching = current !== undefined && current !== null && current.restaurant_id !== restaurant.id;
      if (switching && !options.replace_restaurant) {
        const from = this.catalogue.restaurant(current.restaurant_id);
        throw new AppError(
          'DIFFERENT_RESTAURANT',
          `Your cart has items from ${from.name}, and an order comes from one restaurant. ` +
            `Ask the user, then set replace_restaurant=true to switch to ${restaurant.name}.`,
          409,
          { current_restaurant_id: from.id, requested_restaurant_id: restaurant.id },
        );
      }
      const kept = switching ? [] : lines;
      const total = (kept.find((line) => line.dish_id === dish.id)?.quantity ?? 0) + quantity;
      this.assertQuantity(total, 1);
      return [...kept.filter((line) => line.dish_id !== dish.id), { dish_id: dish.id, quantity: total }];
    });
    return { added: this.catalogue.dishView(dish, user), cart };
  }

  /** Sets an absolute quantity for a dish already in the cart; zero removes it. */
  async setQuantity(user: User, dishId: string, quantity: number): Promise<CartView> {
    this.assertQuantity(quantity, 0);
    const id = dishId.trim().toUpperCase();
    return this.edit(user, ({ lines }) => {
      if (!lines.some((line) => line.dish_id === id)) {
        throw new AppError('NOT_IN_CART', `Dish ${id} is not in your cart.`, 404);
      }
      return quantity === 0
        ? lines.filter((line) => line.dish_id !== id)
        : lines.map((line) => (line.dish_id === id ? { ...line, quantity } : line));
    });
  }

  clear(user: User): Promise<CartView> {
    return this.edit(user, () => []);
  }
}
