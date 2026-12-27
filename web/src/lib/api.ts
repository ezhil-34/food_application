import type {
  AdminOverview,
  AssistantToken,
  CartView,
  ChatMessage,
  DeliveryCode,
  DeliveryView,
  Diet,
  DirectoryEntry,
  DishView,
  KitchenMessage,
  KitchenThread,
  MenuResult,
  Meta,
  Order,
  OrderPreview,
  OrderStatus,
  PartnerDashboard,
  PartnerInvite,
  PublicGroupOrder,
  SearchResult,
  ShowcaseExample,
  SkippedItem,
  Suggestion,
  TurnResult,
  User,
  UserLlmConfig,
  VegType,
} from './types';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

interface Options {
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

async function send(method: string, path: string, { body, headers, signal }: Options = {}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError("Twiggy can't be reached. Check your connection and try again.", 0, 'OFFLINE');
  }
  if (response.ok) return response;
  const problem = (await response.json().catch(() => null)) as { error?: string; code?: string } | null;
  throw new ApiError(problem?.error ?? 'Something went wrong. Try again.', response.status, problem?.code ?? 'UNKNOWN');
}

async function call<T>(method: string, path: string, options?: Options): Promise<T> {
  const response = await send(method, path, options);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

const query = (params: object) => {
  const entries = Object.entries(params).filter(([, value]) => value !== undefined && value !== '' && value !== false);
  return entries.length ? `?${new URLSearchParams(entries.map(([key, value]) => [key, String(value)]))}` : '';
};

export interface ProfileInput {
  name?: string;
  city?: string;
  address?: string;
  location?: { lat: number; lng: number };
  diet?: Diet;
  allergens?: string[];
  budget?: number;
}

export interface SearchFilters {
  query?: string;
  city?: string;
  cuisine?: string;
  max_price?: number;
  max_eta_minutes?: number;
  min_rating?: number;
  min_spice?: number;
  max_spice?: number;
  open_only?: boolean;
  sort_by?: 'rating' | 'price' | 'eta';
  limit?: number;
}

export interface NewDish {
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
}

const withKey = (key: string): Options => ({ headers: { Authorization: `Bearer ${key}` } });

export const api = {
  meta: () => call<Meta>('GET', '/meta'),
  showcase: () =>
    call<{ examples: ShowcaseExample[]; wall: Array<{ name: string; cuisine: string }> }>('GET', '/showcase'),
  directory: () => call<{ restaurants: DirectoryEntry[] }>('GET', '/directory'),

  me: () => call<{ user: User }>('GET', '/auth/me'),
  signUp: (
    body: ProfileInput & { email: string; password: string; partner?: { restaurant_id: string; invite_code: string } },
  ) => call<{ user: User }>('POST', '/auth/signup', { body }),
  signIn: (email: string, password: string, role: User['role']) =>
    call<{ user: User }>('POST', '/auth/login', { body: { email, password, role } }),
  demo: (role: User['role'], foodRules: Pick<ProfileInput, 'diet' | 'allergens'> = {}) =>
    call<{ user: User }>('POST', '/auth/demo', { body: { role, ...foodRules } }),
  signOut: () => call<void>('POST', '/auth/logout'),
  updateProfile: (body: ProfileInput) => call<{ user: User }>('PATCH', '/auth/profile', { body }),

  assistants: () => call<{ assistants: AssistantToken[] }>('GET', '/auth/assistants'),
  createAssistant: (label: string) =>
    call<{ token: string; expires_at: string }>('POST', '/auth/assistants', { body: { label } }),
  revokeAssistant: (id: string) => call<void>('DELETE', `/auth/assistants/${id}`),

  search: (filters: SearchFilters, signal?: AbortSignal) =>
    call<SearchResult>('GET', `/restaurants${query(filters)}`, signal ? { signal } : {}),
  menu: (restaurantId: string) => call<MenuResult>('GET', `/restaurants/${restaurantId}/menu?include_unsafe=true`),
  suggestions: () => call<Suggestion>('GET', '/suggestions'),

  cart: () => call<{ cart: CartView }>('GET', '/cart'),
  addToCart: (dish_id: string, quantity = 1, replace_restaurant = false) =>
    call<{ cart: CartView }>('POST', '/cart/items', { body: { dish_id, quantity, replace_restaurant } }),
  setQuantity: (dishId: string, quantity: number) =>
    call<{ cart: CartView }>('PUT', `/cart/items/${dishId}`, { body: { quantity } }),
  clearCart: () => call<{ cart: CartView }>('DELETE', '/cart'),

  preview: () => call<OrderPreview>('POST', '/orders/preview'),
  place: (confirmation_id: string, confirm_high_value: boolean) =>
    call<{ order: Order }>('POST', '/orders', { body: { confirmation_id, confirm_high_value } }),
  orders: () => call<{ orders: Order[] }>('GET', '/orders'),
  cancel: (orderId: string) => call<{ order: Order }>('POST', `/orders/${orderId}/cancel`, { body: {} }),

  deliveryCode: (orderId: string) => call<DeliveryCode>('GET', `/orders/${orderId}/delivery-code`),
  confirmReceipt: (orderId: string) => call<{ order: Order }>('POST', `/orders/${orderId}/received`),
  delivery: (token: string) => call<{ delivery: DeliveryView }>('GET', `/deliveries/${token}`),
  completeDelivery: (token: string, code: string) =>
    call<{ delivery: DeliveryView }>('POST', `/deliveries/${token}`, { body: { code } }),

  history: () => call<{ messages: ChatMessage[] }>('GET', '/chat'),
  clearChat: () => call<void>('DELETE', '/chat'),

  groups: () => call<{ groups: PublicGroupOrder[] }>('GET', '/groups'),
  createGroup: (restaurant_id: string) =>
    call<{ group: PublicGroupOrder }>('POST', '/groups', { body: { restaurant_id } }),
  group: (id: string) => call<{ group: PublicGroupOrder } & MenuResult>('GET', `/groups/${id}`),
  joinGroup: (id: string, name: string) =>
    call<{ participant_id: string; guest_token: string; group: PublicGroupOrder }>('POST', `/groups/${id}/join`, {
      body: { name },
    }),
  setGroupItem: (id: string, dishId: string, quantity: number, guestToken?: string) =>
    call<{ group: PublicGroupOrder }>('PUT', `/groups/${id}/items/${dishId}`, {
      body: { quantity },
      ...(guestToken ? { headers: { 'x-guest-token': guestToken } } : {}),
    }),
  checkoutGroup: (id: string) =>
    call<{ preview: OrderPreview; skipped: SkippedItem[] }>('POST', `/groups/${id}/checkout`),

  kitchenThreads: () => call<{ threads: KitchenThread[] }>('GET', '/kitchen/threads'),
  markKitchenRead: (restaurantId: string) => call<void>('POST', `/kitchen/${restaurantId}/read`),
  kitchenThread: (restaurantId: string) =>
    call<{ messages: KitchenMessage[] }>('GET', `/kitchen/${restaurantId}/messages`),
  messageKitchen: (restaurantId: string, text: string) =>
    call<{ message: KitchenMessage }>('POST', `/kitchen/${restaurantId}/messages`, { body: { text } }),

  admin: {
    overview: (key: string) => call<AdminOverview>('GET', '/admin/overview', withKey(key)),
    invite: (key: string, restaurant_id: string) =>
      call<{ code: string; invite: PartnerInvite }>('POST', '/admin/invites', {
        ...withKey(key),
        body: { restaurant_id },
      }),
    revoke: (key: string, id: string) => call<void>('DELETE', `/admin/invites/${id}`, withKey(key)),
  },

  partner: {
    dashboard: () => call<PartnerDashboard>('GET', '/partner/dashboard'),
    setOpen: (is_open: boolean) => call<{ is_open: boolean }>('PATCH', '/partner/restaurant', { body: { is_open } }),
    addDish: (body: NewDish) => call<{ dish: DishView }>('POST', '/partner/dishes', { body }),
    moveOrder: (orderId: string, status: OrderStatus) =>
      call<{ order: Order }>('POST', `/partner/orders/${orderId}/status`, { body: { status } }),
    riderToken: (orderId: string) => call<{ token: string }>('GET', `/partner/orders/${orderId}/rider-link`),
    handOver: (orderId: string, code: string) =>
      call<{ order: Order }>('POST', `/partner/orders/${orderId}/handover`, { body: { code } }),
    undelivered: (orderId: string, reason: string) =>
      call<{ order: Order }>('POST', `/partner/orders/${orderId}/undelivered`, { body: { reason } }),
    threads: () => call<{ threads: KitchenThread[] }>('GET', '/partner/threads'),
    markRead: (userId: string) => call<void>('POST', `/partner/customers/${userId}/read`),
    thread: (userId: string) => call<{ messages: KitchenMessage[] }>('GET', `/partner/customers/${userId}/messages`),
    message: (userId: string, text: string) =>
      call<{ message: KitchenMessage }>('POST', `/partner/customers/${userId}/messages`, { body: { text } }),
  },
};

/** Events that arrive while Genie is working on one message. */
export interface ChatEvents {
  tool_start: { id: string; tool: string };
  tool_end: import('./types').ToolCallTrace;
  token: { text: string };
  token_reset: object;
  cart: CartView;
  preview: OrderPreview;
  order: Order;
}

/** Sends one message and reports progress as it streams in. Resolves with the finished turn. */
export async function chat(
  message: string,
  onEvent: <E extends keyof ChatEvents>(event: E, data: ChatEvents[E]) => void,
  llm?: UserLlmConfig | null,
): Promise<TurnResult> {
  const body = llm ? { message, llm } : { message };
  const response = await send('POST', '/chat', { body, headers: { Accept: 'text/event-stream' } });
  let buffer = '';
  for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() ?? '';
    for (const block of blocks) {
      const event = /^event: (.+)$/m.exec(block)?.[1];
      const data = /^data: (.+)$/m.exec(block)?.[1];
      if (!event || !data) continue;
      const payload = JSON.parse(data);
      if (event === 'done') return payload as TurnResult;
      if (event === 'error') throw new ApiError(payload.error, 500, 'CHAT_FAILED');
      onEvent(event as keyof ChatEvents, payload);
    }
  }
  throw new ApiError('The connection dropped before Genie finished. Check your cart, then try again.', 0, 'OFFLINE');
}

interface LiveEvents {
  order: Order;
  cart: CartView;
  kitchen_message: KitchenMessage;
  group: PublicGroupOrder;
}

/**
 * Opens a server-sent event stream. The browser reconnects by itself, but events sent in between
 * are lost, so `onReconnect` should load the current state again. Returns a function that closes it.
 */
export function listen(
  path: string,
  handlers: { [E in keyof LiveEvents]?: (data: LiveEvents[E]) => void },
  onReconnect?: () => void,
): () => void {
  const source = new EventSource(`/api${path}`);
  let opened = false;
  source.addEventListener('open', () => {
    if (opened) onReconnect?.();
    opened = true;
  });
  for (const [event, handler] of Object.entries(handlers)) {
    source.addEventListener(event, ({ data }: MessageEvent<string>) =>
      (handler as (data: unknown) => void)(JSON.parse(data)),
    );
  }
  return () => source.close();
}
