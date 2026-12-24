import { AppError } from '../lib/errors.js';
import { readableId } from '../lib/secrets.js';
import type { Store } from '../store/index.js';
import type { KitchenMessage, KitchenThread, Order, User } from '../types.js';
import type { Catalogue } from './catalogue.js';
import type { EventBus } from './events.js';

const oldestFirst = (a: KitchenMessage, b: KitchenMessage) => a.created_at.localeCompare(b.created_at);

/** Direct messages between a diner and a restaurant. A partner's restaurant always comes from their account. */
export class KitchenChat {
  constructor(
    private readonly store: Store,
    private readonly catalogue: Catalogue,
    private readonly bus: EventBus,
  ) {}

  private async post(message: Omit<KitchenMessage, 'id' | 'created_at'>): Promise<KitchenMessage> {
    const saved: KitchenMessage = { ...message, id: readableId('MSG', 8), created_at: new Date().toISOString() };
    await this.store.set('kitchen_messages', saved.id, saved);
    this.bus.emit('kitchen_message', saved);
    return saved;
  }

  async thread(restaurantId: string, userId: string): Promise<KitchenMessage[]> {
    const messages = await this.store.find<KitchenMessage>('kitchen_messages', {
      restaurant_id: restaurantId,
      user_id: userId,
    });
    return messages.sort(oldestFirst);
  }

  sendFromDiner(user: User, restaurantId: string, text: string): Promise<KitchenMessage> {
    const restaurant = this.catalogue.restaurant(restaurantId);
    return this.post({
      restaurant_id: restaurant.id,
      restaurant_name: restaurant.name,
      user_id: user.id,
      user_name: user.name,
      sender: 'user',
      text,
      sandbox: user.sandbox,
    });
  }

  /** Partners can only write to people who have ordered from or messaged them. */
  private async customer(partner: User, userId: string): Promise<{ name: string; sandbox: boolean }> {
    const scope = { restaurant_id: partner.restaurant_id!, user_id: userId };
    const [message] = await this.store.find<KitchenMessage>('kitchen_messages', scope);
    const [order] = message ? [] : await this.store.find<Order>('orders', scope);
    const known = message ?? order;
    if (!known || (partner.sandbox && !known.sandbox)) {
      throw new AppError('CUSTOMER_NOT_FOUND', 'No conversation or order from that customer.', 404);
    }
    return { name: known.user_name, sandbox: known.sandbox };
  }

  async threadForPartner(partner: User, userId: string): Promise<KitchenMessage[]> {
    await this.customer(partner, userId);
    return this.thread(partner.restaurant_id!, userId);
  }

  async sendFromPartner(partner: User, userId: string, text: string): Promise<KitchenMessage> {
    const customer = await this.customer(partner, userId);
    const restaurant = this.catalogue.restaurant(partner.restaurant_id!);
    return this.post({
      restaurant_id: restaurant.id,
      restaurant_name: restaurant.name,
      user_id: userId,
      user_name: customer.name,
      sender: 'partner',
      text,
      sandbox: customer.sandbox,
    });
  }

  async threadsForPartner(partner: User): Promise<KitchenThread[]> {
    const messages = await this.store.find<KitchenMessage>('kitchen_messages', {
      restaurant_id: partner.restaurant_id!,
    });
    const visible = messages.filter((message) => !partner.sandbox || message.sandbox).sort(oldestFirst);
    return [...Map.groupBy(visible, (message) => message.user_id)]
      .map(([user_id, thread]) => {
        const last = thread.at(-1)!;
        return { user_id, user_name: last.user_name, last_message: last.text, updated_at: last.created_at };
      })
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }
}
