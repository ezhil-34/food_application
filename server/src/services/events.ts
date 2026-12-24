import { EventEmitter } from 'node:events';
import type { CartView, KitchenMessage, Order, PublicGroupOrder } from '../types.js';

export interface DomainEvents {
  order: [order: Order];
  cart: [change: { user_id: string; cart: CartView }];
  kitchen_message: [message: KitchenMessage];
  group: [group: PublicGroupOrder];
}

export class EventBus extends EventEmitter<DomainEvents> {
  constructor() {
    super();
    this.setMaxListeners(0);
  }
}
