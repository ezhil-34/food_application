import crypto from 'node:crypto';
import { config } from '../config.js';
import { AppError, notFound } from '../lib/errors.js';
import { randomToken, safeEqual } from '../lib/secrets.js';
import { looksLikeInstructions } from '../lib/untrusted.js';
import type { Store } from '../store/index.js';
import type { DeliveryCode, DeliveryView, Order, User } from '../types.js';
import type { OrderService } from './orders.js';

/**
 * What it takes to finish one delivery. Kept apart from the order, because orders are
 * sent to the kitchen and the code must only ever be shown to the customer.
 */
export interface HandoverDoc {
  order_id: string;
  /** Null once the delivery is over. */
  code: string | null;
  /** Opens this one delivery on the rider's phone. */
  rider_token: string;
  /** False when nobody runs the kitchen, so the simulated rider may finish the order. */
  required: boolean;
  wrong_attempts: number;
  locked_until: string | null;
  created_at: string;
}

export const newHandover = (orderId: string, required: boolean): HandoverDoc => ({
  order_id: orderId,
  code: String(crypto.randomInt(10 ** config.DELIVERY_CODE_LENGTH)).padStart(config.DELIVERY_CODE_LENGTH, '0'),
  rider_token: randomToken('dlv'),
  required,
  wrong_attempts: 0,
  locked_until: null,
  created_at: new Date().toISOString(),
});

export const closeHandover = (doc: HandoverDoc): HandoverDoc => ({ ...doc, code: null });

type Check = { result: 'right' | 'closed' } | { result: 'wrong'; left: number } | { result: 'locked'; until: string };

const minutesUntil = (iso: string) => Math.max(1, Math.ceil((Date.parse(iso) - Date.now()) / 60_000));

/** Proves that the food reached the person who ordered it. */
export class HandoverService {
  constructor(
    private readonly store: Store,
    private readonly orders: OrderService,
  ) {}

  private static assertOnTheWay(order: Order): void {
    if (order.status !== 'OUT_FOR_DELIVERY') {
      throw new AppError('NOT_OUT_FOR_DELIVERY', 'This order is not with a rider right now.', 409, {
        status: order.status,
      });
    }
  }

  /** Orders that were already on the road when codes were introduced get one on first use. */
  private ensure(order: Order): Promise<HandoverDoc> {
    return this.store.transaction(async (tx) => {
      const existing = await tx.get<HandoverDoc>('handovers', order.id);
      if (existing) return existing;
      const created = newHandover(order.id, false);
      tx.set('handovers', order.id, created);
      return created;
    });
  }

  async codeFor(user: User, orderId: string): Promise<DeliveryCode> {
    const order = await this.orders.track(user, orderId);
    HandoverService.assertOnTheWay(order);
    const { code } = await this.ensure(order);
    // Finished between the two reads.
    if (!code) throw new AppError('NOT_OUT_FOR_DELIVERY', 'This order has already been handed over.', 409);
    return {
      order_id: order.id,
      restaurant_name: order.restaurant_name,
      code,
      message: 'Tell the rider this code only once you have the food. Never send it in a message or say it on a call.',
    };
  }

  /** A kitchen could ask for the code in chat and close the order without delivering it. */
  async refuseCodeInMessage(user: User, text: string): Promise<void> {
    const onTheWay = await this.store.find<Order>('orders', { user_id: user.id, status: 'OUT_FOR_DELIVERY' });
    const docs = await Promise.all(onTheWay.map(({ id }) => this.store.get<HandoverDoc>('handovers', id)));
    const digits = text.replace(/[\s-]/g, '');
    if (docs.some((doc) => doc?.code && digits.includes(doc.code))) {
      throw new AppError(
        'DELIVERY_CODE_IN_MESSAGE',
        'That message has your delivery code in it. Only tell the code to the rider, once you have the food.',
      );
    }
  }

  private async partnerOrder(partner: User, orderId: string): Promise<Order> {
    const order = await this.store.get<Order>('orders', orderId.trim().toUpperCase());
    if (!order || order.restaurant_id !== partner.restaurant_id || (partner.sandbox && !order.sandbox)) {
      throw notFound(`Order ${orderId}`, 'ORDER_NOT_FOUND');
    }
    return order;
  }

  async riderToken(partner: User, orderId: string): Promise<string> {
    const order = await this.partnerOrder(partner, orderId);
    HandoverService.assertOnTheWay(order);
    return (await this.ensure(order)).rider_token;
  }

  async completeFromKitchen(partner: User, orderId: string, code: string): Promise<Order> {
    return this.complete(await this.partnerOrder(partner, orderId), code);
  }

  private async byRiderToken(token: string): Promise<Order> {
    const [doc] = await this.store.find<HandoverDoc>('handovers', { rider_token: token });
    const order = doc ? await this.store.get<Order>('orders', doc.order_id) : null;
    if (!order) throw new AppError('DELIVERY_NOT_FOUND', 'This delivery link is not valid.', 404);
    return order;
  }

  /** The address disappears from the link as soon as the delivery is over. */
  private static view(order: Order): DeliveryView {
    const onTheWay = order.status === 'OUT_FOR_DELIVERY';
    return {
      status: order.status,
      restaurant_name: order.restaurant_name,
      drop: onTheWay
        ? {
            customer_name: order.user_name,
            address: order.delivery_address,
            items: order.items.map(({ name, quantity }) => ({ name, quantity })),
          }
        : null,
    };
  }

  async riderView(token: string): Promise<DeliveryView> {
    return HandoverService.view(await this.byRiderToken(token));
  }

  async completeByRider(token: string, code: string): Promise<DeliveryView> {
    return HandoverService.view(await this.complete(await this.byRiderToken(token), code));
  }

  /** Counting happens in the same transaction as the comparison, so parallel guesses cannot outrun the lock. */
  private check(orderId: string, code: string): Promise<Check> {
    return this.store.transaction(async (tx): Promise<Check> => {
      const doc = await tx.get<HandoverDoc>('handovers', orderId);
      if (!doc?.code) return { result: 'closed' };
      if (doc.locked_until && Date.parse(doc.locked_until) > Date.now()) {
        return { result: 'locked', until: doc.locked_until };
      }
      if (safeEqual(code, doc.code)) return { result: 'right' };

      const wrong = doc.wrong_attempts + 1;
      const left = config.DELIVERY_CODE_MAX_ATTEMPTS - wrong;
      const until = left > 0 ? null : new Date(Date.now() + config.DELIVERY_CODE_LOCK_MS).toISOString();
      tx.set('handovers', orderId, { ...doc, wrong_attempts: until ? 0 : wrong, locked_until: until });
      return until ? { result: 'locked', until } : { result: 'wrong', left };
    });
  }

  private async complete(order: Order, code: string): Promise<Order> {
    // A second tap after a lost connection should see success, not an error.
    if (order.status === 'DELIVERED') return order;
    HandoverService.assertOnTheWay(order);
    await this.ensure(order);

    const check = await this.check(order.id, code);
    if (check.result === 'locked') {
      throw new AppError(
        'DELIVERY_CODE_LOCKED',
        `Too many wrong codes. Try again in ${minutesUntil(check.until)} min, or ask the customer to confirm in their app.`,
        429,
        { locked_until: check.until },
      );
    }
    if (check.result === 'wrong') {
      throw new AppError(
        'WRONG_DELIVERY_CODE',
        `That code is not right. ${check.left} ${check.left === 1 ? 'try' : 'tries'} left.`,
        422,
        { attempts_left: check.left },
      );
    }
    try {
      return await this.orders.transition(order.id, 'DELIVERED', {
        via: 'code',
        note: 'Delivered and confirmed with the code',
      });
    } catch (error) {
      const latest = await this.store.get<Order>('orders', order.id);
      if (latest?.status === 'DELIVERED') return latest;
      throw error;
    }
  }

  /** For when the rider has no signal or the code is locked. Only the customer can do this. */
  confirmReceipt(user: User, orderId: string): Promise<Order> {
    return this.orders.transition(orderId, 'DELIVERED', {
      via: 'customer',
      note: 'The customer confirmed the delivery',
      authorise: (order) => order.user_id === user.id,
    });
  }

  /** Nobody at the door, wrong address, damaged food. The reason is shown to the customer. */
  async reportUndelivered(partner: User, orderId: string, reason: string): Promise<Order> {
    const order = await this.partnerOrder(partner, orderId);
    HandoverService.assertOnTheWay(order);
    // The customer's assistant reads this note through track_order.
    if (looksLikeInstructions(reason)) {
      throw new AppError('INVALID_REASON', 'That reads like an instruction. Say in plain words what happened.');
    }
    return this.orders.transition(order.id, 'CANCELLED', {
      via: 'undelivered',
      note: `Could not be delivered: ${reason}`,
    });
  }
}
