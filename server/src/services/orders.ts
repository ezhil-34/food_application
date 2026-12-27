import { config } from '../config.js';
import { allergenLabel } from '../lib/allergens.js';
import { AppError, notFound } from '../lib/errors.js';
import { untrackedAllergens } from '../lib/guardrails.js';
import { rupees } from '../lib/pricing.js';
import { readableId } from '../lib/secrets.js';
import type { Store } from '../store/index.js';
import type { StoreTransaction } from '../store/types.js';
import type { CartView, Order, OrderPreview, OrderStatus, User } from '../types.js';
import type { CartDoc, CartService } from './cart.js';
import type { Catalogue } from './catalogue.js';
import type { EventBus } from './events.js';
import { closeHandover, newHandover, type HandoverDoc } from './handover.js';

interface ConfirmationDoc {
  id: string;
  user_id: string;
  status: 'ACTIVE' | 'USED';
  order_id: string | null;
  total: number;
  delivery_address: string;
  /** Set once place_order has refused a large total, which is when the user has to be asked again. */
  asked_again?: boolean;
  expires_at: string;
  created_at: string;
}

export interface Favourite {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  times_ordered: number;
}

const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['OUT_FOR_DELIVERY', 'CANCELLED'],
  OUT_FOR_DELIVERY: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

const STATUS_NOTES: Record<OrderStatus, string> = {
  PLACED: 'Order received',
  ACCEPTED: 'The restaurant accepted your order',
  PREPARING: 'Your food is being cooked',
  OUT_FOR_DELIVERY: 'Your rider is on the way',
  DELIVERED: 'Delivered',
  CANCELLED: 'Order cancelled',
};

export const ACTIVE_STATUSES = (Object.keys(TRANSITIONS) as OrderStatus[]).filter((s) => TRANSITIONS[s].length > 0);

export const nextStage = (status: OrderStatus): OrderStatus | null => TRANSITIONS[status][0] ?? null;

/**
 * Who is moving the order. Being delivered needs proof: the customer's code or the customer
 * themselves. The simulator may only finish orders that no real kitchen is looking after.
 */
export type Mover = 'simulator' | 'kitchen' | 'code' | 'customer' | 'undelivered';

const RECENT_ORDERS = 30;
const newestFirst = (a: Order, b: Order) => b.created_at.localeCompare(a.created_at);

export class OrderService {
  constructor(
    private readonly store: Store,
    private readonly catalogue: Catalogue,
    private readonly carts: CartService,
    private readonly bus: EventBus,
  ) {}

  async preview(user: User): Promise<OrderPreview> {
    const id = readableId('CNF', 9);
    const now = Date.now();
    const expiresAt = new Date(now + config.CONFIRMATION_TTL_MS).toISOString();

    const cart = await this.store.transaction(async (tx) => {
      const doc = await tx.get<CartDoc>('carts', user.id);
      const quoted = this.carts.assertOrderable(user, doc);
      tx.set('order_confirmations', id, {
        id,
        user_id: user.id,
        status: 'ACTIVE',
        order_id: null,
        total: quoted.total,
        delivery_address: user.address,
        expires_at: expiresAt,
        created_at: new Date(now).toISOString(),
      } satisfies ConfirmationDoc);
      tx.set('carts', user.id, { ...doc, confirmation_id: id });
      return quoted;
    });

    const highValue = cart.requires_high_value_confirm;
    const warnings = this.warnings(user, cart);
    return {
      confirmation_id: id,
      expires_at: expiresAt,
      cart,
      delivery_address: user.address,
      high_value_warning: highValue,
      warnings,
      message:
        `Show this preview to the user and wait for an explicit yes before calling place_order.` +
        (warnings.length ? ` Tell the user: ${warnings.join(' ')}` : '') +
        (highValue
          ? ` place_order refuses a total above ${rupees(config.HIGH_VALUE_THRESHOLD)} the first time. Then ask a second time, and only after that yes call it again with confirm_high_value=true.`
          : ''),
    };
  }

  private warnings(user: User, cart: CartView): string[] {
    const untracked = untrackedAllergens(user.allergens).map(allergenLabel);
    const farAway = cart.restaurant_id
      ? this.catalogue.distanceWarning(this.catalogue.restaurant(cart.restaurant_id), user)
      : null;
    return [
      ...(farAway ? [farAway] : []),
      ...(cart.requires_high_value_confirm
        ? [`The total of ${rupees(cart.total)} is above ${rupees(config.HIGH_VALUE_THRESHOLD)}.`]
        : []),
      ...(cart.over_budget ? [`The total is over the usual budget of ${rupees(cart.budget)}.`] : []),
      ...(untracked.length
        ? [`Menus carry no ${untracked.join(' or ')} information. Check with the restaurant before eating.`]
        : []),
    ];
  }

  async place(user: User, confirmationId: string, confirmHighValue = false): Promise<Order> {
    const id = confirmationId.trim();
    if (!id) {
      throw new AppError('CONFIRMATION_REQUIRED', 'place_order needs the confirmation_id from preview_order.');
    }

    const outcome = await this.store.transaction(async (tx) => {
      const confirmation = await tx.get<ConfirmationDoc>('order_confirmations', id);
      const cartDoc = await tx.get<CartDoc>('carts', user.id);

      if (!confirmation || confirmation.user_id !== user.id) {
        throw new AppError('INVALID_CONFIRMATION', 'That confirmation_id is not valid. Call preview_order first.', 403);
      }
      if (confirmation.status !== 'ACTIVE') {
        throw new AppError('CONFIRMATION_USED', 'That confirmation_id was already used to place an order.', 409, {
          order_id: confirmation.order_id,
        });
      }
      if (Date.parse(confirmation.expires_at) <= Date.now()) {
        throw new AppError('CONFIRMATION_EXPIRED', 'That confirmation_id has expired. Call preview_order again.', 409);
      }

      const changed = () =>
        new AppError('CART_CHANGED', 'The order changed after it was previewed. Call preview_order again.', 409);
      if (cartDoc?.confirmation_id !== id) throw changed();
      const cart = this.carts.assertOrderable(user, cartDoc);
      if (cart.total !== confirmation.total || user.address !== confirmation.delivery_address) throw changed();

      // The flag alone proves nothing: a caller could send it on the first try. So the first try is always refused.
      if (cart.requires_high_value_confirm && !(confirmHighValue && confirmation.asked_again)) {
        tx.set('order_confirmations', id, { ...confirmation, asked_again: true });
        return { refused: cart.total, placed: null };
      }

      const now = new Date().toISOString();
      const placed: Order = {
        id: readableId('ORD'),
        user_id: user.id,
        user_name: user.name,
        restaurant_id: cart.restaurant_id!,
        restaurant_name: cart.restaurant_name!,
        items: cart.items.map(({ dish_id, name, quantity, unit_price, line_total }) => ({
          dish_id,
          name,
          quantity,
          unit_price,
          line_total,
        })),
        subtotal: cart.subtotal,
        delivery_fee: cart.delivery_fee,
        taxes: cart.taxes,
        total: cart.total,
        eta_minutes: cart.eta_minutes!,
        status: 'PLACED',
        status_history: [{ status: 'PLACED', timestamp: now, note: STATUS_NOTES.PLACED }],
        delivery_address: confirmation.delivery_address,
        confirmation_id: id,
        sandbox: user.sandbox,
        created_at: now,
        updated_at: now,
      };
      tx.set('orders', placed.id, placed);
      tx.set('order_confirmations', id, { ...confirmation, status: 'USED', order_id: placed.id });
      tx.delete('carts', user.id);
      return { refused: null, placed };
    });
    // Thrown out here because a transaction that throws would not save asked_again.
    if (outcome.refused !== null) {
      throw new AppError(
        'HIGH_VALUE_CONFIRMATION_REQUIRED',
        `The total of ${rupees(outcome.refused)} is above ${rupees(config.HIGH_VALUE_THRESHOLD)}. ` +
          `Ask the user again, stating the total, and pass confirm_high_value=true only if they agree.`,
        409,
        { total: outcome.refused, threshold: config.HIGH_VALUE_THRESHOLD },
      );
    }
    const order = outcome.placed;

    this.bus.emit('order', order);
    this.bus.emit('cart', { user_id: user.id, cart: this.carts.quote(user, null) });
    return order;
  }

  async track(user: User, orderId: string): Promise<Order> {
    const order = await this.store.get<Order>('orders', orderId.trim().toUpperCase());
    if (!order || order.user_id !== user.id) throw notFound(`Order ${orderId}`, 'ORDER_NOT_FOUND');
    return order;
  }

  async list(user: User): Promise<Order[]> {
    return (await this.store.find<Order>('orders', { user_id: user.id })).sort(newestFirst).slice(0, RECENT_ORDERS);
  }

  listActive(): Promise<Order[]> {
    return this.store.find<Order>('orders', { status: ACTIVE_STATUSES });
  }

  async listForPartner(partner: User): Promise<Order[]> {
    const orders = await this.store.find<Order>('orders', { restaurant_id: partner.restaurant_id! });
    return orders
      .filter((order) => !partner.sandbox || order.sandbox)
      .sort(newestFirst)
      .slice(0, RECENT_ORDERS * 2);
  }

  private async hasPartner(tx: StoreTransaction, restaurantId: string): Promise<boolean> {
    return (await tx.find('users', { restaurant_id: restaurantId, role: 'partner', sandbox: false })).length > 0;
  }

  /** Every status change goes through here, so an order can only move along the lifecycle. */
  async transition(
    orderId: string,
    to: OrderStatus,
    options: { note?: string; authorise?: (order: Order) => boolean; via?: Mover } = {},
  ): Promise<Order> {
    const via = options.via ?? 'simulator';
    const updated = await this.store.transaction(async (tx) => {
      const order = await tx.get<Order>('orders', orderId.trim().toUpperCase());
      if (!order || (options.authorise && !options.authorise(order))) {
        throw notFound(`Order ${orderId}`, 'ORDER_NOT_FOUND');
      }
      const givingUp = via === 'undelivered' && order.status === 'OUT_FOR_DELIVERY' && to === 'CANCELLED';
      if (!TRANSITIONS[order.status].includes(to) && !givingUp) {
        const readable = order.status.toLowerCase().replaceAll('_', ' ');
        throw new AppError(
          to === 'CANCELLED' ? 'CANNOT_CANCEL' : 'INVALID_TRANSITION',
          to === 'CANCELLED'
            ? `This order is ${readable} and can no longer be cancelled.`
            : `An order that is ${readable} cannot move to ${to}.`,
          409,
          { status: order.status },
        );
      }
      const handover = await tx.get<HandoverDoc>('handovers', order.id);
      if (to === 'DELIVERED' && (via === 'kitchen' || (via === 'simulator' && handover?.required))) {
        throw new AppError(
          'DELIVERY_CODE_REQUIRED',
          'Enter the code the customer gave the rider to finish this delivery.',
          409,
        );
      }
      if (to === 'OUT_FOR_DELIVERY') {
        const required = via === 'kitchen' || (!order.sandbox && (await this.hasPartner(tx, order.restaurant_id)));
        tx.set('handovers', order.id, newHandover(order.id, required));
      } else if (handover) {
        tx.set('handovers', order.id, closeHandover(handover));
      }
      const now = new Date().toISOString();
      const next: Order = {
        ...order,
        status: to,
        status_history: [
          ...order.status_history,
          { status: to, timestamp: now, note: options.note ?? STATUS_NOTES[to] },
        ],
        updated_at: now,
      };
      tx.set('orders', order.id, next);
      return next;
    });
    this.bus.emit('order', updated);
    return updated;
  }

  cancel(user: User, orderId: string, reason?: string): Promise<Order> {
    return this.transition(orderId, 'CANCELLED', {
      note: reason?.trim() ? `Cancelled: ${reason.trim()}` : undefined,
      authorise: (order) => order.user_id === user.id,
    });
  }

  /** What this person orders most, for "my usual". */
  async favourites(user: User, limit = 5): Promise<Favourite[]> {
    const tally = new Map<string, Favourite>();
    for (const order of await this.list(user)) {
      if (order.status === 'CANCELLED') continue;
      for (const item of order.items) {
        const entry = tally.get(item.dish_id) ?? {
          dish_id: item.dish_id,
          dish_name: item.name,
          restaurant_id: order.restaurant_id,
          restaurant_name: order.restaurant_name,
          times_ordered: 0,
        };
        entry.times_ordered += 1;
        tally.set(item.dish_id, entry);
      }
    }
    return [...tally.values()].sort((a, b) => b.times_ordered - a.times_ordered).slice(0, limit);
  }

  /** Gives a demo account one delivered order so "my usual" has something to remember. */
  async seedPastOrder(user: User, restaurantId: string): Promise<void> {
    const affordable = { max_total: user.budget };
    const dish =
      this.catalogue.menu(user, restaurantId, affordable).dishes[0] ??
      this.catalogue.search(user, { ...affordable, limit: 1 }).restaurants[0]?.top_dishes[0];
    if (!dish) return;
    const cart = this.carts.quote(user, {
      user_id: user.id,
      lines: [{ dish_id: dish.id, quantity: 1 }],
      confirmation_id: null,
      updated_at: '',
    });
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const id = readableId('ORD');
    await this.store.set('orders', id, {
      id,
      user_id: user.id,
      user_name: user.name,
      restaurant_id: dish.restaurant_id,
      restaurant_name: dish.restaurant_name,
      items: [{ dish_id: dish.id, name: dish.name, quantity: 1, unit_price: dish.price, line_total: dish.price }],
      subtotal: cart.subtotal,
      delivery_fee: cart.delivery_fee,
      taxes: cart.taxes,
      total: cart.total,
      eta_minutes: cart.eta_minutes!,
      status: 'DELIVERED',
      status_history: (['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const).map((status) => ({
        status,
        timestamp: yesterday,
        note: STATUS_NOTES[status],
      })),
      delivery_address: user.address,
      confirmation_id: 'seeded',
      sandbox: true,
      created_at: yesterday,
      updated_at: yesterday,
    } satisfies Order);
  }
}
