import type { Cart, ChatMessage, Diet, Dish, Order, OrderPreview, Restaurant, User } from './types';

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
  signup: (payload: {
    email: string;
    password: string;
    name: string;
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
