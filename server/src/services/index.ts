import type { Store } from '../store/index.js';
import { AccountService } from './accounts.js';
import { CartService } from './cart.js';
import { Catalogue } from './catalogue.js';
import { EventBus } from './events.js';
import { GroupOrders } from './groupOrders.js';
import { KitchenChat } from './kitchenChat.js';
import { LifecycleSimulator } from './lifecycle.js';
import { OrderService } from './orders.js';
import { Suggestions } from './suggestions.js';

export async function createServices(store: Store) {
  const bus = new EventBus();
  const catalogue = await Catalogue.open(store);
  const carts = new CartService(store, catalogue, bus);
  const orders = new OrderService(store, catalogue, carts, bus);
  return {
    store,
    bus,
    catalogue,
    carts,
    orders,
    accounts: new AccountService(store, catalogue),
    groups: new GroupOrders(store, catalogue, carts, orders, bus),
    kitchen: new KitchenChat(store, catalogue, bus),
    suggestions: new Suggestions(catalogue),
    lifecycle: new LifecycleSimulator(orders, bus),
  };
}

export type Services = Awaited<ReturnType<typeof createServices>>;
