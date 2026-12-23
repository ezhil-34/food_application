import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { COLLECTIONS, getDb } from '../db/database.js';
import type { GroupOrder, GroupOrderItem, User } from '../types.js';
import {
  addToCart,
  clearCart,
  CommerceError,
  getDishById,
  getRestaurantById,
  previewOrder,
} from './commerce.js';

export const groupOrderEvents = new EventEmitter();
groupOrderEvents.setMaxListeners(100);

function mapGroupDoc(data: Record<string, unknown>): GroupOrder {
  const items = Array.isArray(data.items) ? (data.items as GroupOrderItem[]) : [];
  const subtotal = items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0);
  return {
    id: String(data.id),
    host_user_id: String(data.host_user_id),
    host_name: String(data.host_name),
    restaurant_id: String(data.restaurant_id),
    restaurant_name: String(data.restaurant_name),
    city: String(data.city),
    status: (data.status as GroupOrder['status']) || 'OPEN',
    participants: Array.isArray(data.participants)
      ? (data.participants as GroupOrder['participants'])
      : [],
    items,
    subtotal,
    created_at: String(data.created_at),
    updated_at: String(data.updated_at),
  };
}

export async function createGroupOrder(host: User, restaurantId: string): Promise<GroupOrder> {
  const db = getDb();
  const rest = await getRestaurantById(restaurantId);
  if (!rest) {
    throw new CommerceError(`Restaurant ${restaurantId} not found`, 'RESTAURANT_NOT_FOUND', 404);
  }
  if (!rest.is_open) {
    throw new CommerceError(`${rest.name} is currently closed and cannot start a group order.`, 'RESTAURANT_CLOSED', 400);
  }

  const id = `GRP_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  const group: GroupOrder = {
    id,
    host_user_id: host.id,
    host_name: host.name,
    restaurant_id: rest.id,
    restaurant_name: rest.name,
    city: rest.city,
    status: 'OPEN',
    participants: [{ name: host.name, joined_at: now }],
    items: [],
    subtotal: 0,
    created_at: now,
    updated_at: now,
  };

  await db.collection(COLLECTIONS.groupOrders).doc(id).set(group);
  return group;
}

export async function getGroupOrder(groupId: string): Promise<GroupOrder> {
  const db = getDb();
  const snap = await db.collection(COLLECTIONS.groupOrders).doc(groupId).get();
  if (!snap.exists) {
    throw new CommerceError(`Group order ${groupId} not found`, 'GROUP_NOT_FOUND', 404);
  }
  return mapGroupDoc(snap.data()!);
}

export async function listHostGroupOrders(hostUserId: string): Promise<GroupOrder[]> {
  const db = getDb();
  const snap = await db
    .collection(COLLECTIONS.groupOrders)
    .where('host_user_id', '==', hostUserId)
    .get();
  return snap.docs
    .map((d) => mapGroupDoc(d.data()))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 15);
}

export async function addGroupOrderItem(
  groupId: string,
  dishId: string,
  quantity: number,
  addedBy: string
): Promise<GroupOrder> {
  const db = getDb();
  const group = await getGroupOrder(groupId);
  if (group.status !== 'OPEN') {
    throw new CommerceError(`This group order is ${group.status.toLowerCase()} and no longer accepting items.`, 'GROUP_CLOSED', 400);
  }

  const dish = await getDishById(dishId);
  if (!dish || dish.restaurant_id !== group.restaurant_id) {
    throw new CommerceError(`Dish ${dishId} does not belong to ${group.restaurant_name}.`, 'INVALID_DISH', 400);
  }

  const cleanName = addedBy.trim().slice(0, 40) || 'Friend';
  const qty = Math.min(Math.max(Math.floor(quantity || 1), 1), 20);
  const now = new Date().toISOString();

  const participants = [...group.participants];
  if (!participants.some((p) => p.name.toLowerCase() === cleanName.toLowerCase())) {
    participants.push({ name: cleanName, joined_at: now });
  }

  const items = [...group.items];
  const existing = items.find(
    (i) => i.dish_id === dish.id && i.added_by.toLowerCase() === cleanName.toLowerCase()
  );
  if (existing) {
    existing.quantity += qty;
  } else {
    items.push({
      id: `gi_${crypto.randomUUID().slice(0, 6)}`,
      dish_id: dish.id,
      name: dish.name,
      unit_price: dish.price,
      quantity: qty,
      added_by: cleanName,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      spice_level: dish.spice_level,
      allergens: dish.allergens,
      prep_minutes: dish.prep_minutes,
    });
  }

  const subtotal = items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0);
  const updated: GroupOrder = {
    ...group,
    participants,
    items,
    subtotal,
    updated_at: now,
  };

  await db.collection(COLLECTIONS.groupOrders).doc(groupId).update({
    participants,
    items,
    subtotal,
    updated_at: now,
  });

  groupOrderEvents.emit('update', updated);
  return updated;
}

export async function updateGroupOrderItemQty(
  groupId: string,
  itemId: string,
  quantity: number
): Promise<GroupOrder> {
  const db = getDb();
  const group = await getGroupOrder(groupId);
  if (group.status !== 'OPEN') {
    throw new CommerceError('Group order is closed.', 'GROUP_CLOSED', 400);
  }

  const qty = Math.floor(quantity);
  const items =
    qty <= 0
      ? group.items.filter((i) => i.id !== itemId)
      : group.items.map((i) => (i.id === itemId ? { ...i, quantity: Math.min(qty, 20) } : i));

  const subtotal = items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0);
  const updated_at = new Date().toISOString();
  await db.collection(COLLECTIONS.groupOrders).doc(groupId).update({ items, subtotal, updated_at });

  const updated = { ...group, items, subtotal, updated_at };
  groupOrderEvents.emit('update', updated);
  return updated;
}

export async function checkoutGroupOrderToHostCart(host: User, groupId: string) {
  const db = getDb();
  const group = await getGroupOrder(groupId);
  if (group.host_user_id !== host.id) {
    throw new CommerceError('Only the group order host can check out this order.', 'FORBIDDEN', 403);
  }
  if (group.items.length === 0) {
    throw new CommerceError('Group order has no items yet.', 'EMPTY_GROUP', 400);
  }

  await clearCart(host);
  const skipped: Array<{ name: string; added_by: string; reason: string }> = [];

  for (const item of group.items) {
    try {
      await addToCart(host, item.dish_id, item.quantity, { replace_restaurant: true });
    } catch (err) {
      skipped.push({
        name: item.name,
        added_by: item.added_by,
        reason: err instanceof Error ? err.message : 'Blocked by safety profile',
      });
    }
  }

  const preview = await previewOrder(host);
  const updated_at = new Date().toISOString();
  await db.collection(COLLECTIONS.groupOrders).doc(groupId).update({
    status: 'LOCKED',
    updated_at,
  });
  groupOrderEvents.emit('update', { ...group, status: 'LOCKED', updated_at });

  return { preview, skipped, group_id: groupId };
}
