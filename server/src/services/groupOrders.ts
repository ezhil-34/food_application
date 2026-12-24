import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { billFor } from '../lib/pricing.js';
import { randomToken, readableId, sha256 } from '../lib/secrets.js';
import type { Store } from '../store/index.js';
import type { StoreTransaction } from '../store/types.js';
import type { Dish, OrderPreview, PublicGroupOrder, SkippedItem, User } from '../types.js';
import type { CartService } from './cart.js';
import type { Catalogue } from './catalogue.js';
import type { EventBus } from './events.js';
import type { OrderService } from './orders.js';

interface GroupItem {
  id: string;
  dish_id: string;
  quantity: number;
  participant_id: string;
}

interface GroupDoc {
  id: string;
  host_user_id: string;
  host_name: string;
  restaurant_id: string;
  status: 'OPEN' | 'LOCKED';
  participants: Array<{ id: string; name: string; token_hash: string }>;
  items: GroupItem[];
  created_at: string;
}

const MAX_PARTICIPANTS = 20;
const HOST = 'host';

/** A shared basket. The link lets friends join; each friend can only edit their own dishes. */
export class GroupOrders {
  constructor(
    private readonly store: Store,
    private readonly catalogue: Catalogue,
    private readonly carts: CartService,
    private readonly orders: OrderService,
    private readonly bus: EventBus,
  ) {}

  private publish(doc: GroupDoc): PublicGroupOrder {
    const restaurant = this.catalogue.restaurant(doc.restaurant_id);
    const names = new Map(doc.participants.map(({ id, name }) => [id, name]));
    const items = doc.items.flatMap((item) => {
      const dish = this.catalogue.findDish(item.dish_id);
      return dish
        ? [
            {
              ...item,
              name: dish.name,
              unit_price: dish.price,
              veg_type: dish.veg_type,
              added_by: names.get(item.participant_id) ?? 'Friend',
            },
          ]
        : [];
    });
    const { subtotal, total } = billFor(items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0));
    return {
      id: doc.id,
      host_name: doc.host_name,
      restaurant_id: restaurant.id,
      restaurant_name: restaurant.name,
      city: restaurant.city,
      status: doc.status,
      participants: doc.participants.map(({ id, name }) => ({ id, name })),
      items,
      subtotal,
      estimated_total: total,
      created_at: doc.created_at,
    };
  }

  private async load(tx: Pick<StoreTransaction, 'get'>, id: string): Promise<GroupDoc> {
    const doc = await tx.get<GroupDoc>('group_orders', id);
    if (!doc) throw new AppError('GROUP_NOT_FOUND', 'This group order does not exist.', 404);
    return doc;
  }

  private async edit(id: string, change: (doc: GroupDoc) => GroupDoc): Promise<PublicGroupOrder> {
    const saved = await this.store.transaction(async (tx) => {
      const doc = await this.load(tx, id);
      if (doc.status !== 'OPEN') {
        throw new AppError('GROUP_LOCKED', 'The host has already checked out this group order.', 409);
      }
      const next = change(doc);
      tx.set('group_orders', id, next);
      return next;
    });
    const group = this.publish(saved);
    this.bus.emit('group', group);
    return group;
  }

  async create(host: User, restaurantId: string): Promise<PublicGroupOrder> {
    const restaurant = this.catalogue.restaurant(restaurantId);
    this.catalogue.assertCanDeliver(restaurant, host);
    const doc: GroupDoc = {
      id: randomToken('grp', 12),
      host_user_id: host.id,
      host_name: host.name,
      restaurant_id: restaurant.id,
      status: 'OPEN',
      participants: [{ id: HOST, name: host.name, token_hash: '' }],
      items: [],
      created_at: new Date().toISOString(),
    };
    await this.store.set('group_orders', doc.id, doc);
    return this.publish(doc);
  }

  async get(id: string): Promise<PublicGroupOrder> {
    return this.publish(await this.load(this.store, id));
  }

  async listHosted(host: User): Promise<PublicGroupOrder[]> {
    const docs = await this.store.find<GroupDoc>('group_orders', { host_user_id: host.id });
    return docs
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 10)
      .map((doc) => this.publish(doc));
  }

  async join(
    id: string,
    name: string,
  ): Promise<{ participant_id: string; guest_token: string; group: PublicGroupOrder }> {
    const guestToken = randomToken('gst', 18);
    const participantId = readableId('P', 4);
    const group = await this.edit(id, (doc) => {
      if (doc.participants.length >= MAX_PARTICIPANTS) {
        throw new AppError('GROUP_FULL', `A group order holds up to ${MAX_PARTICIPANTS} people.`, 409);
      }
      return {
        ...doc,
        participants: [...doc.participants, { id: participantId, name, token_hash: sha256(guestToken) }],
      };
    });
    return { participant_id: participantId, guest_token: guestToken, group };
  }

  private participant(doc: GroupDoc, actor: { guestToken?: string; user?: User | null }): string {
    if (actor.user?.id === doc.host_user_id) return HOST;
    const hash = actor.guestToken ? sha256(actor.guestToken) : null;
    const match = hash && doc.participants.find((participant) => participant.token_hash === hash);
    if (!match) throw new AppError('NOT_A_PARTICIPANT', 'Join this group order before changing it.', 403);
    return match.id;
  }

  setItem(
    id: string,
    actor: { guestToken?: string; user?: User | null },
    dishId: string,
    quantity: number,
  ): Promise<PublicGroupOrder> {
    const dish: Dish = this.catalogue.dish(dishId);
    return this.edit(id, (doc) => {
      if (dish.restaurant_id !== doc.restaurant_id) {
        throw new AppError('WRONG_RESTAURANT', 'That dish is not on this menu.');
      }
      if (quantity > config.MAX_ITEM_QUANTITY) {
        throw new AppError('INVALID_QUANTITY', `Quantity can be at most ${config.MAX_ITEM_QUANTITY}.`);
      }
      const participantId = this.participant(doc, actor);
      const mine = (item: GroupItem) => item.dish_id === dish.id && item.participant_id === participantId;
      const existing = doc.items.find(mine);
      const others = doc.items.filter((item) => !mine(item));
      return {
        ...doc,
        items:
          quantity === 0
            ? others
            : [
                ...others,
                { id: existing?.id ?? readableId('I', 4), dish_id: dish.id, quantity, participant_id: participantId },
              ],
      };
    });
  }

  /**
   * Moves the basket into the host's cart. The host's guardrails still apply, so
   * dishes they cannot order are reported back rather than silently dropped.
   */
  async checkout(host: User, id: string): Promise<{ preview: OrderPreview; skipped: SkippedItem[] }> {
    const doc = await this.load(this.store, id);
    if (doc.host_user_id !== host.id) throw new AppError('NOT_THE_HOST', 'Only the host can check out.', 403);
    if (doc.status !== 'OPEN') throw new AppError('GROUP_LOCKED', 'This group order was already checked out.', 409);
    const { items } = this.publish(doc);
    if (items.length === 0) throw new AppError('EMPTY_GROUP', 'Nobody has added a dish yet.', 409);

    const skipped: SkippedItem[] = [];
    const orderable = items.filter((item) => {
      const { safe_to_order, blocked_reason } = this.catalogue.dishView(this.catalogue.dish(item.dish_id), host);
      if (!safe_to_order) skipped.push({ name: item.name, added_by: item.added_by, reason: blocked_reason! });
      return safe_to_order;
    });
    if (orderable.length === 0) {
      throw new AppError('NOTHING_ORDERABLE', 'None of these dishes fit your diet and allergy profile.', 422, {
        skipped,
      });
    }

    const portions = Map.groupBy(orderable, (item) => item.dish_id);
    const wanted = [...portions].map(([dishId, lines]) => ({
      dishId,
      name: lines[0]!.name,
      quantity: lines.reduce((sum, line) => sum + line.quantity, 0),
    }));
    // Everything that could fail is checked before the host's current cart is replaced.
    const tooMany = wanted.find(({ quantity }) => quantity > config.MAX_ITEM_QUANTITY);
    if (tooMany) {
      throw new AppError(
        'INVALID_QUANTITY',
        `The group wants ${tooMany.quantity} × ${tooMany.name}. The limit is ${config.MAX_ITEM_QUANTITY}.`,
      );
    }
    this.catalogue.assertCanDeliver(this.catalogue.restaurant(doc.restaurant_id), host);

    await this.carts.clear(host);
    for (const { dishId, quantity } of wanted) await this.carts.add(host, dishId, quantity);
    const preview = await this.orders.preview(host);
    await this.edit(id, (current) => ({ ...current, status: 'LOCKED' }));
    return { preview, skipped };
  }
}
