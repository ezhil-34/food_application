import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { COLLECTIONS, getDb } from '../db/database.js';
import type { HotelChatMessage, User } from '../types.js';
import { getRestaurantById } from './commerce.js';

export const hotelChatEvents = new EventEmitter();
hotelChatEvents.setMaxListeners(100);

function mapChatDoc(data: Record<string, unknown>): HotelChatMessage {
  return {
    id: String(data.id),
    restaurant_id: String(data.restaurant_id),
    restaurant_name: data.restaurant_name ? String(data.restaurant_name) : undefined,
    user_id: String(data.user_id),
    user_name: String(data.user_name || 'Customer'),
    sender_role: data.sender_role === 'hotel' ? 'hotel' : 'user',
    text: String(data.text),
    created_at: String(data.created_at),
  };
}

export async function sendHotelChatMessage(params: {
  sender: User;
  restaurantId: string;
  targetUserId: string;
  targetUserName?: string;
  text: string;
}): Promise<HotelChatMessage> {
  const db = getDb();
  const rest = await getRestaurantById(params.restaurantId);
  const restName = rest?.name || params.restaurantId;

  const id = `hc_${crypto.randomUUID().slice(0, 8)}`;
  const msg: HotelChatMessage = {
    id,
    restaurant_id: params.restaurantId,
    restaurant_name: restName,
    user_id: params.targetUserId,
    user_name: params.targetUserName || (params.sender.role === 'user' ? params.sender.name : 'Customer'),
    sender_role: params.sender.role,
    text: params.text.trim(),
    created_at: new Date().toISOString(),
  };

  await db.collection(COLLECTIONS.hotelChats).doc(id).set(msg);
  hotelChatEvents.emit('message', msg);
  return msg;
}

export async function getHotelChatMessages(
  restaurantId: string,
  userId: string
): Promise<HotelChatMessage[]> {
  const db = getDb();
  const snap = await db
    .collection(COLLECTIONS.hotelChats)
    .where('restaurant_id', '==', restaurantId)
    .where('user_id', '==', userId)
    .get();

  return snap.docs
    .map((d) => mapChatDoc(d.data()))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function getHotelChatThreadsForRestaurant(restaurantId: string): Promise<
  Array<{
    user_id: string;
    user_name: string;
    restaurant_id: string;
    last_message: string;
    last_sender_role: string;
    updated_at: string;
    message_count: number;
  }>
> {
  const db = getDb();
  const snap = await db
    .collection(COLLECTIONS.hotelChats)
    .where('restaurant_id', '==', restaurantId)
    .get();

  const byUser = new Map<string, HotelChatMessage[]>();
  for (const d of snap.docs) {
    const m = mapChatDoc(d.data());
    const arr = byUser.get(m.user_id) || [];
    arr.push(m);
    byUser.set(m.user_id, arr);
  }

  return [...byUser.entries()]
    .map(([userId, msgs]) => {
      msgs.sort((a, b) => a.created_at.localeCompare(b.created_at));
      const last = msgs[msgs.length - 1];
      const userMsg = msgs.find((x) => x.sender_role === 'user');
      return {
        user_id: userId,
        user_name: userMsg?.user_name || last.user_name || 'Customer',
        restaurant_id: restaurantId,
        last_message: last.text,
        last_sender_role: last.sender_role,
        updated_at: last.created_at,
        message_count: msgs.length,
      };
    })
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function getHotelChatThreadsForUser(userId: string): Promise<
  Array<{
    restaurant_id: string;
    restaurant_name: string;
    last_message: string;
    last_sender_role: string;
    updated_at: string;
    message_count: number;
  }>
> {
  const db = getDb();
  const snap = await db
    .collection(COLLECTIONS.hotelChats)
    .where('user_id', '==', userId)
    .get();

  const byRest = new Map<string, HotelChatMessage[]>();
  for (const d of snap.docs) {
    const m = mapChatDoc(d.data());
    const arr = byRest.get(m.restaurant_id) || [];
    arr.push(m);
    byRest.set(m.restaurant_id, arr);
  }

  return [...byRest.entries()]
    .map(([restId, msgs]) => {
      msgs.sort((a, b) => a.created_at.localeCompare(b.created_at));
      const last = msgs[msgs.length - 1];
      return {
        restaurant_id: restId,
        restaurant_name: last.restaurant_name || restId,
        last_message: last.text,
        last_sender_role: last.sender_role,
        updated_at: last.created_at,
        message_count: msgs.length,
      };
    })
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}
