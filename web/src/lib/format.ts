import type { Diet, OrderStatus } from './types';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
export const rupees = (amount: number) => money.format(amount);

const clock = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });
const day = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const timeOf = (iso: string) => clock.format(new Date(iso));
export const dateOf = (iso: string) => day.format(new Date(iso));

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export const joinWords = (items: string[], last = 'and') =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} ${last} ${items.at(-1)}`;

export const DIET_LABELS: Record<Diet, string> = {
  veg: 'Vegetarian',
  jain: 'Jain',
  eggetarian: 'Eggetarian',
  nonveg: 'Eats everything',
};

export const STATUS_LABELS: Record<OrderStatus, string> = {
  PLACED: 'Placed',
  ACCEPTED: 'Accepted',
  PREPARING: 'Cooking',
  OUT_FOR_DELIVERY: 'On the way',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

export const STAGES: OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
export const isActive = (status: OrderStatus) => status !== 'DELIVERED' && status !== 'CANCELLED';
export const canCancel = (status: OrderStatus) => STAGES.indexOf(status) >= 0 && STAGES.indexOf(status) < 3;

/** "Masala Cafe 68" is printed as a name and a number, the way matchbox series are. */
export function splitName(name: string): { title: string; number: string | null } {
  const match = /^(.*\D)\s+(\d+)$/.exec(name);
  return match ? { title: match[1]!, number: match[2]! } : { title: name, number: null };
}
