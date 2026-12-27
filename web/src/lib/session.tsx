import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, listen } from './api';
import type { CartView, DirectoryEntry, KitchenMessage, KitchenThread, Meta, Order, OrderPreview, User } from './types';

interface Session {
  meta: Meta;
  user: User;
  setUser: (user: User) => void;
  signOut: () => Promise<void>;
  go: (path: string) => void;
  cart: CartView | null;
  setCart: (cart: CartView) => void;
  /** The last preview, only while it still describes the cart. */
  preview: OrderPreview | null;
  setPreview: (preview: OrderPreview | null) => void;
  orders: Order[];
  upsertOrder: (order: Order) => void;
  latestKitchenMessage: KitchenMessage | null;
  /** Goes up each time the live connection comes back, when messages may have been missed. */
  reconnects: number;
  /** Conversations with the other side: restaurants for a customer, customers for a restaurant. */
  threads: KitchenThread[];
  refreshThreads: () => Promise<void>;
  cuisineOf: (restaurantId: string) => string;
  restaurantNamed: (restaurantId: string) => string;
}

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession needs a SessionProvider above it.');
  return session;
}

const contents = (cart: CartView) =>
  cart.items.map(({ dish_id, quantity }) => `${dish_id}×${quantity}`).join() + cart.total;

interface Props {
  meta: Meta;
  user: User;
  setUser: (user: User | null) => void;
  go: (path: string) => void;
  children: ReactNode;
}

export function SessionProvider({ meta, user, setUser, go, children }: Props) {
  const [cart, setCart] = useState<CartView | null>(null);
  const [lastPreview, setPreview] = useState<OrderPreview | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [latestKitchenMessage, setLatestKitchenMessage] = useState<KitchenMessage | null>(null);

  const [directory, setDirectory] = useState<ReadonlyMap<string, DirectoryEntry>>(new Map());
  const [reconnects, setReconnects] = useState(0);
  const [threads, setThreads] = useState<KitchenThread[]>([]);
  const upsertOrder = useCallback((order: Order) => {
    setOrders((current) => {
      const known = current.find(({ id }) => id === order.id);
      // Live events and responses can cross on the wire. Keep whichever is newer.
      if (known && known.updated_at > order.updated_at) return current;
      return known ? current.map((item) => (item.id === order.id ? order : item)) : [order, ...current];
    });
  }, []);

  useEffect(() => {
    void api
      .directory()
      .then(({ restaurants }) => setDirectory(new Map(restaurants.map((entry) => [entry.id, entry]))));
  }, []);

  const isDiner = user.role === 'user';
  useEffect(() => {
    const catchUp = async () => {
      if (isDiner) {
        void api.cart().then((result) => setCart(result.cart));
        (await api.orders()).orders.toReversed().forEach(upsertOrder);
      } else (await api.partner.dashboard()).orders.toReversed().forEach(upsertOrder);
    };
    if (isDiner) {
      void api.cart().then((result) => setCart(result.cart));
      void api.orders().then((result) => setOrders(result.orders));
    }
    return listen('/events', { order: upsertOrder, cart: setCart, kitchen_message: setLatestKitchenMessage }, () => {
      void catchUp().catch(() => {});
      setReconnects((count) => count + 1);
    });
  }, [user.id, isDiner, upsertOrder]);

  const latestRefresh = useRef(0);
  const refreshThreads = useCallback(async () => {
    const mine = ++latestRefresh.current;
    const result = await (isDiner ? api.kitchenThreads() : api.partner.threads());
    // Refreshes can overlap. Only the last one asked for is current.
    if (mine === latestRefresh.current) setThreads(result.threads);
  }, [isDiner]);
  useEffect(() => void refreshThreads().catch(() => {}), [refreshThreads, latestKitchenMessage, reconnects]);

  // A saved diet, allergy or address changes what the cart is allowed to hold and how long it takes.
  useEffect(() => {
    if (isDiner) void api.cart().then((result) => setCart(result.cart));
  }, [user, isDiner]);

  const preview = lastPreview && cart && contents(lastPreview.cart) === contents(cart) ? lastPreview : null;
  const value = useMemo<Session>(
    () => ({
      meta,
      user,
      setUser,
      signOut: async () => {
        await api.signOut();
        setUser(null);
        go(isDiner ? '/' : '/restaurant');
      },
      go,
      cart,
      setCart,
      preview,
      setPreview,
      orders,
      upsertOrder,
      latestKitchenMessage,
      reconnects,
      threads,
      refreshThreads,
      cuisineOf: (restaurantId) => directory.get(restaurantId)?.cuisine ?? '',
      restaurantNamed: (restaurantId) => directory.get(restaurantId)?.name ?? 'Restaurant',
    }),
    [
      meta,
      user,
      setUser,
      isDiner,
      go,
      cart,
      preview,
      orders,
      upsertOrder,
      latestKitchenMessage,
      reconnects,
      threads,
      refreshThreads,
      directory,
    ],
  );
  return <SessionContext value={value}>{children}</SessionContext>;
}
