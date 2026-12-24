import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, listen } from './api';
import type { CartView, KitchenMessage, Meta, Order, OrderPreview, User } from './types';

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
  cuisineOf: (restaurantId: string) => string;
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

  const [directory, setDirectory] = useState<ReadonlyMap<string, string>>(new Map());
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
      .then(({ restaurants }) => setDirectory(new Map(restaurants.map(({ id, cuisine }) => [id, cuisine]))));
  }, []);

  const isDiner = user.role === 'user';
  useEffect(() => {
    if (isDiner) {
      void api.cart().then((result) => setCart(result.cart));
      void api.orders().then((result) => setOrders(result.orders));
    }
    return listen('/events', { order: upsertOrder, cart: setCart, kitchen_message: setLatestKitchenMessage });
  }, [user.id, isDiner, upsertOrder]);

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
        go('/');
      },
      go,
      cart,
      setCart,
      preview,
      setPreview,
      orders,
      upsertOrder,
      latestKitchenMessage,
      cuisineOf: (restaurantId) => directory.get(restaurantId) ?? '',
    }),
    [meta, user, setUser, go, cart, preview, orders, upsertOrder, latestKitchenMessage, directory],
  );
  return <SessionContext value={value}>{children}</SessionContext>;
}
