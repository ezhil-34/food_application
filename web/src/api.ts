import type {
  Cart,
  ChatMessage,
  Diet,
  Dish,
  GroupOrder,
  HotelChatMessage,
  HotelChatThread,
  MetaInfo,
  Order,
  OrderPreview,
  OrderStatus,
  Restaurant,
  User,
  UserRole,
  VegType,
  WeatherSuggestion,
} from './types';

const TOKEN_KEY = 'twiggy_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getMeta: () => apiFetch<MetaInfo>('/api/meta'),

  signup: (payload: {
    email: string;
    password: string;
    name: string;
    role: UserRole;
    restaurant_id?: string | null;
    city: string;
    diet: Diet;
    allergens: string[];
    budget: number;
  }) => apiFetch<{ token: string; user: User }>('/api/auth/signup', { method: 'POST', body: JSON.stringify(payload) }),

  login: (email: string, password: string) =>
    apiFetch<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  me: () => apiFetch<{ user: User; token: string }>('/api/auth/me'),

  updateProfile: (patch: Partial<Pick<User, 'name' | 'city' | 'address' | 'diet' | 'allergens' | 'budget'>>) =>
    apiFetch<{ user: User }>('/api/auth/profile', { method: 'PUT', body: JSON.stringify(patch) }),

  getUsuals: () =>
    apiFetch<{ usuals: Array<{ restaurant_id: string; restaurant_name: string; dish_id: string; dish_name: string; count: number }> }>(
      '/api/profile/usuals'
    ),

  getSuggestions: () => apiFetch<WeatherSuggestion>('/api/suggestions'),

  createEvalToken: (profile: { diet: Diet; allergens: string[]; city: string; budget: number }) =>
    apiFetch<{ token: string; user: User }>('/api/eval/token', { method: 'POST', body: JSON.stringify(profile) }),

  getRestaurants: (params: Record<string, string | number | boolean | undefined> = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    });
    return apiFetch<{ restaurants: Restaurant[] }>(`/api/restaurants?${qs.toString()}`);
  },

  getMenu: (restaurantId: string, includeUnsafe = true) =>
    apiFetch<{ restaurant: Restaurant; dishes: Dish[]; filtered_out_count: number; safety_note: string }>(
      `/api/restaurants/${restaurantId}/menu?include_unsafe=${includeUnsafe}`
    ),

  getCart: () => apiFetch<{ cart: Cart }>('/api/cart'),

  addToCart: (dish_id: string, quantity = 1, replace_restaurant = false) =>
    apiFetch<{ cart: Cart; added_dish: Dish }>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ dish_id, quantity, replace_restaurant }),
    }),

  updateCartItem: (dishId: string, quantity: number) =>
    apiFetch<{ cart: Cart }>(`/api/cart/items/${dishId}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),

  clearCart: () => apiFetch<{ cart: Cart }>('/api/cart', { method: 'DELETE' }),

  previewOrder: () => apiFetch<OrderPreview>('/api/orders/preview', { method: 'POST' }),

  placeOrder: (confirmation_id: string, confirm_high_value = false) =>
    apiFetch<{ order: Order }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ confirmation_id, confirm_high_value }),
    }),

  getOrders: () => apiFetch<{ orders: Order[] }>('/api/orders'),

  cancelOrder: (orderId: string, reason = 'Cancelled by user') =>
    apiFetch<{ order: Order }>(`/api/orders/${orderId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  // Hotel Partner Dashboard
  getHotelDashboard: () =>
    apiFetch<{
      restaurant: Restaurant;
      dishes: Dish[];
      orders: Order[];
      chats: HotelChatThread[];
      stats: { total_orders: number; active_orders: number; revenue: number; rating: number };
    }>('/api/hotel/dashboard'),

  setHotelStatus: (is_open: boolean) =>
    apiFetch<{ restaurant: Restaurant }>('/api/hotel/status', {
      method: 'PATCH',
      body: JSON.stringify({ is_open }),
    }),

  updateHotelOrderStatus: (orderId: string, status: OrderStatus, note?: string) =>
    apiFetch<{ order: Order }>(`/api/hotel/orders/${orderId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, note }),
    }),

  addHotelDish: (input: {
    name: string;
    veg_type: VegType;
    jain_friendly: boolean;
    spice_level: number;
    allergens: string[];
    price: number;
    prep_minutes: number;
  }) =>
    apiFetch<{ dish: Dish }>('/api/hotel/menu', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  // Real-time Hotel <-> Customer Chat
  getHotelChatThreads: () => apiFetch<{ threads: HotelChatThread[] }>('/api/hotel-chat/threads'),

  getHotelChatMessages: (restaurantId: string, userId?: string) => {
    const qs = userId ? `?user_id=${encodeURIComponent(userId)}` : '';
    return apiFetch<{ messages: HotelChatMessage[] }>(`/api/hotel-chat/${restaurantId}${qs}`);
  },

  sendHotelChatMessage: (restaurantId: string, text: string, user_id?: string, user_name?: string) =>
    apiFetch<{ message: HotelChatMessage }>(`/api/hotel-chat/${restaurantId}`, {
      method: 'POST',
      body: JSON.stringify({ text, user_id, user_name }),
    }),

  // Group Orders (Shared Link)
  getGroups: () => apiFetch<{ groups: GroupOrder[] }>('/api/groups'),

  createGroup: (restaurant_id: string) =>
    apiFetch<{ group: GroupOrder }>('/api/groups', {
      method: 'POST',
      body: JSON.stringify({ restaurant_id }),
    }),

  getGroupPublic: (groupId: string) =>
    apiFetch<{ group: GroupOrder; restaurant: Restaurant; dishes: Dish[] }>(`/api/groups/${groupId}`),

  addGroupItem: (groupId: string, dish_id: string, quantity: number, added_by: string) =>
    apiFetch<{ group: GroupOrder }>(`/api/groups/${groupId}/items`, {
      method: 'POST',
      body: JSON.stringify({ dish_id, quantity, added_by }),
    }),

  updateGroupItemQty: (groupId: string, itemId: string, quantity: number) =>
    apiFetch<{ group: GroupOrder }>(`/api/groups/${groupId}/items/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),

  checkoutGroup: (groupId: string) =>
    apiFetch<{ preview: OrderPreview; skipped: Array<{ name: string; added_by: string; reason: string }>; group_id: string }>(
      `/api/groups/${groupId}/checkout`,
      { method: 'POST' }
    ),

  // Genie Chat
  getChatHistory: () => apiFetch<{ messages: ChatMessage[] }>('/api/chat/history'),

  clearChatHistory: () => apiFetch<{ ok: boolean }>('/api/chat/history', { method: 'DELETE' }),

  async streamChat(
    message: string,
    handlers: {
      onEvent: (event: string, data: Record<string, unknown>) => void;
    }
  ): Promise<void> {
    const token = getStoredToken();
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ message }),
    });

    if (!res.ok || !res.body) {
      const err = await res.json().catch(() => ({ error: 'Chat stream failed' }));
      throw new Error(err.error || 'Chat stream failed');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const parts = buffer.split('\n\n');
      buffer = parts.pop() || '';

      for (const part of parts) {
        const lines = part.split('\n');
        let event = 'message';
        let dataLine = '';
        for (const line of lines) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
        }
        if (!dataLine) continue;
        try {
          handlers.onEvent(event, JSON.parse(dataLine));
        } catch {
          // ignore malformed keepalive
        }
      }
    }
  },
};
