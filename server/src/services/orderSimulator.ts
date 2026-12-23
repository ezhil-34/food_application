import { EventEmitter } from 'node:events';
import { COLLECTIONS, getDb } from '../db/database.js';
import { ORDER_LIFECYCLE, ORDER_STAGE_INTERVAL_MS } from '../config.js';
import type { OrderStatus, OrderView, StatusEvent } from '../types.js';

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(100);

const STAGE_NOTES: Record<OrderStatus, string> = {
  PLACED: 'Order received by Twiggy',
  ACCEPTED: 'Restaurant accepted your order and started prep',
  PREPARING: 'Chef is freshly preparing your dishes',
  OUT_FOR_DELIVERY: 'Delivery partner picked up your order and is on the way',
  DELIVERED: 'Order delivered! Enjoy your meal',
  CANCELLED: 'Order cancelled',
};

let simulatorTimer: NodeJS.Timeout | null = null;

export async function advanceOrderLifecycle(): Promise<void> {
  const db = getDb();
  const snap = await db
    .collection(COLLECTIONS.orders)
    .where('status', 'in', ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'])
    .get();

  if (snap.empty) return;
  const nowMs = Date.now();

  for (const doc of snap.docs) {
    const row = doc.data();
    const updatedMs = new Date(String(row.updated_at)).getTime();
    if (nowMs - updatedMs < ORDER_STAGE_INTERVAL_MS) continue;

    const currentStatus = String(row.status) as (typeof ORDER_LIFECYCLE)[number];
    const idx = ORDER_LIFECYCLE.indexOf(currentStatus);
    if (idx === -1 || idx >= ORDER_LIFECYCLE.length - 1) continue;

    const nextStatus = ORDER_LIFECYCLE[idx + 1];
    const nowIso = new Date().toISOString();
    const history: StatusEvent[] = Array.isArray(row.status_history)
      ? [...(row.status_history as StatusEvent[])]
      : [];
    history.push({ status: nextStatus, timestamp: nowIso, note: STAGE_NOTES[nextStatus] });

    await doc.ref.update({
      status: nextStatus,
      status_history: history,
      updated_at: nowIso,
    });

    const payload: Partial<OrderView> & {
      id: string;
      user_id: string;
      status: OrderStatus;
      status_history: StatusEvent[];
    } = {
      id: String(row.id),
      user_id: String(row.user_id),
      restaurant_name: String(row.restaurant_name),
      status: nextStatus,
      status_history: history,
      updated_at: nowIso,
    };

    orderEvents.emit('update', payload);
  }
}

export function startOrderSimulator(): void {
  if (simulatorTimer) return;
  simulatorTimer = setInterval(() => {
    advanceOrderLifecycle().catch((err) => {
      console.error('Order simulator error:', err);
    });
  }, 3000);
}

export function stopOrderSimulator(): void {
  if (simulatorTimer) {
    clearInterval(simulatorTimer);
    simulatorTimer = null;
  }
}
