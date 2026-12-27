import { AppError } from '../lib/errors.js';
import { readableId } from '../lib/secrets.js';
import type { Store } from '../store/index.js';
import type { KitchenMessage, KitchenThread, Order, User } from '../types.js';
import type { Catalogue } from './catalogue.js';
import type { EventBus } from './events.js';

type Side = KitchenMessage['sender'];

/** How far one side has read in one conversation. */
interface ReadMark {
  restaurant_id: string;
  user_id: string;
  reader: Side;
  read_at: string;
}

const threadKey = ({ restaurant_id, user_id }: { restaurant_id: string; user_id: string }) =>
  `${restaurant_id}/${user_id}`;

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
    const scope = { restaurant_id: partner.restaurant_id! };
    const messages = await this.store.find<KitchenMessage>('kitchen_messages', scope);
    return this.summarise(
      messages.filter((message) => !partner.sandbox || message.sandbox),
      await this.store.find<ReadMark>('kitchen_reads', { ...scope, reader: 'partner' }),
      'partner',
    );
  }

  async threadsForDiner(user: User): Promise<KitchenThread[]> {
    const scope = { user_id: user.id };
    return this.summarise(
      await this.store.find<KitchenMessage>('kitchen_messages', scope),
      await this.store.find<ReadMark>('kitchen_reads', { ...scope, reader: 'user' }),
      'user',
    );
  }

  /** Newest conversation first. */
  private summarise(messages: KitchenMessage[], marks: ReadMark[], reader: Side): KitchenThread[] {
    const readAt = new Map(marks.map((mark) => [threadKey(mark), mark.read_at]));
    return [...Map.groupBy(messages.sort(oldestFirst), threadKey)]
      .map(([key, thread]) => {
        const { restaurant_id, restaurant_name, user_id, user_name, text, created_at } = thread.at(-1)!;
        const seen = readAt.get(key) ?? '';
        const unread = thread.filter((message) => message.sender !== reader && message.created_at > seen).length;
        return {
          restaurant_id,
          restaurant_name,
          user_id,
          user_name,
          last_message: text,
          unread,
          updated_at: created_at,
        };
      })
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }

  private async markRead(restaurant_id: string, user_id: string, reader: Side): Promise<void> {
    const mark: ReadMark = { restaurant_id, user_id, reader, read_at: new Date().toISOString() };
    await this.store.set('kitchen_reads', `${restaurant_id}_${user_id}_${reader}`, mark);
  }

  async markReadByDiner(user: User, restaurantId: string): Promise<void> {
    await this.markRead(this.catalogue.restaurant(restaurantId).id, user.id, 'user');
  }

  async markReadByPartner(partner: User, userId: string): Promise<void> {
    await this.customer(partner, userId);
    await this.markRead(partner.restaurant_id!, userId, 'partner');
  }
}
