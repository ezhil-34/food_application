export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ['veg', 'egg', 'nonveg'] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const ROLES = ['user', 'partner'] as const;
export type Role = (typeof ROLES)[number];

export const LLM_PROVIDERS = ['gemini', 'claude', 'openrouter', 'groq', 'openai', 'custom'] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

/** Per-request LLM credentials supplied from the UI. Never persisted or logged. */
export interface UserLlmConfig {
  provider: LlmProvider;
  apiKey: string;
  model?: string;
  baseUrl?: string;
}

export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface GeoPoint {
  lat: number;
  lng: number;
}

/** The part of a user that guardrails and delivery estimates depend on. */
export interface DinerProfile extends GeoPoint {
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  budget: number;
}

export interface User extends DinerProfile {
  id: string;
  email: string;
  name: string;
  role: Role;
  restaurant_id: string | null;
  /** False until the person has listed their allergies or said they have none. */
  allergens_confirmed: boolean;
  /** Demo and eval accounts. Demo partners only ever see sandbox orders. */
  sandbox: boolean;
  created_at: string;
}

export interface Restaurant extends GeoPoint {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface DishView extends Dish {
  restaurant_name: string;
  cuisine: string;
  eta_minutes: number;
  safe_to_order: boolean;
  blocked_reason: string | null;
}

export interface RestaurantView {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  /** Screened text. Raw descriptions never leave the catalogue. */
  description: string;
  description_withheld: boolean;
  rating: number;
  is_open: boolean;
  open_hours: string;
  price_band: number;
  distance_km: number;
  eta_minutes: number;
  min_price: number;
  matching_dishes: number;
}

export interface CartLineView {
  dish_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface CartView {
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: CartLineView[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number | null;
  budget: number;
  over_budget: boolean;
  requires_high_value_confirm: boolean;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  cart: CartView;
  delivery_address: string;
  high_value_warning: boolean;
  warnings: string[];
  message: string;
}

export interface OrderLine {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
}

export interface StatusEvent {
  status: OrderStatus;
  timestamp: string;
  note: string;
}

export interface Order {
  id: string;
  user_id: string;
  user_name: string;
  restaurant_id: string;
  restaurant_name: string;
  items: OrderLine[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  status: OrderStatus;
  status_history: StatusEvent[];
  delivery_address: string;
  confirmation_id: string;
  sandbox: boolean;
  created_at: string;
  updated_at: string;
}

/** Only ever sent to the customer who placed the order. */
export interface DeliveryCode {
  order_id: string;
  restaurant_name: string;
  code: string;
  message: string;
}

/** What a rider's link shows. */
export interface DeliveryView {
  status: OrderStatus;
  restaurant_name: string;
  /** Null when the delivery is over. */
  drop: { customer_name: string; address: string; items: Array<{ name: string; quantity: number }> } | null;
}

export interface PartnerInvite {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  city: string;
  /** Last characters of the code, to tell invites apart. */
  hint: string;
  status: 'active' | 'used' | 'expired';
  created_at: string;
  expires_at: string;
  used_at: string | null;
}

export interface AdminOverview {
  restaurants: Array<Pick<Restaurant, 'id' | 'name' | 'city'> & { has_partner: boolean }>;
  invites: PartnerInvite[];
}

export interface ToolCallTrace {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  duration_ms: number;
}

export interface DishOption {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  price: number;
  veg_type: VegType;
  spice_level: number;
  eta_minutes: number;
  rating: number;
}

export type ReplyKind = 'question' | 'preview' | 'placed' | 'refusal' | 'info';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
  kind?: ReplyKind;
  tool_calls?: ToolCallTrace[];
  options?: DishOption[];
  preview?: OrderPreview | null;
  order_id?: string | null;
  /** A bare yes would do something right now. */
  awaits_yes?: boolean;
}

export interface SearchHit extends RestaurantView {
  top_dishes: DishView[];
}

export interface BlockedSummary {
  count: number;
  reasons: string[];
}

export interface SearchResult {
  city: string;
  restaurants: SearchHit[];
  /** Dishes that fit the request but not the diner. Lets an agent explain a refusal. */
  blocked: BlockedSummary;
  /** Only when nothing matched. */
  closest: Closest | null;
}

export interface Closest {
  dishes: DishView[];
  /** The filters these dishes do not satisfy. */
  dropped: string[];
}

export const TIME_SLOTS = ['breakfast', 'lunch', 'snacks', 'dinner', 'late night'] as const;
export type TimeSlot = (typeof TIME_SLOTS)[number];

export interface Weather {
  temperature_c: number;
  condition: string;
  feel: 'rainy' | 'hot' | 'cool' | 'mild';
}

export interface Suggestion {
  city: string;
  time_slot: TimeSlot;
  weather: Weather | null;
  headline: string;
  reason: string;
  dishes: DishView[];
}

export interface PublicGroupOrder {
  id: string;
  host_name: string;
  restaurant_id: string;
  restaurant_name: string;
  city: string;
  status: 'OPEN' | 'LOCKED';
  participants: Array<{ id: string; name: string }>;
  items: GroupLine[];
  subtotal: number;
  estimated_total: number;
  created_at: string;
}

export interface SkippedItem {
  name: string;
  added_by: string;
  reason: string;
}

export interface KitchenMessage {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  user_id: string;
  user_name: string;
  sender: 'user' | 'partner';
  text: string;
  sandbox: boolean;
  created_at: string;
}

/** One conversation as one side sees it. */
export interface KitchenThread {
  restaurant_id: string;
  restaurant_name: string;
  user_id: string;
  user_name: string;
  last_message: string;
  /** Messages from the other side that this side has not opened. */
  unread: number;
  updated_at: string;
}

export interface TurnResult {
  message: ChatMessage;
  reply: string;
  kind: ReplyKind;
  preview: OrderPreview | null;
  order: Order | null;
  options: DishOption[];
  tool_calls: ToolCallTrace[];
  engine: 'llm' | 'planner' | 'code';
  usage: { input_tokens: number; output_tokens: number };
  cost_usd: number;
  latency_ms: number;
}

export interface GroupLine {
  id: string;
  dish_id: string;
  quantity: number;
  participant_id: string;
  name: string;
  unit_price: number;
  veg_type: VegType;
  added_by: string;
}

export interface MenuResult {
  restaurant: RestaurantView;
  dishes: DishView[];
  blocked: BlockedSummary;
}

export interface AssistantToken {
  id: string;
  label: string;
  hint: string;
  created_at: string;
  expires_at: string;
}

export interface PartnerDashboard {
  restaurant: RestaurantView;
  dishes: DishView[];
  orders: Order[];
  read_only: boolean;
}

export type DirectoryEntry = Pick<Restaurant, 'id' | 'name' | 'city' | 'cuisine'>;

export interface ShowcaseExample {
  says: string;
  diet: Diet;
  allergens: string[];
  city: string;
  dish: DishView;
  quantity: number;
  blocked: BlockedSummary;
  total: number;
}

export interface Meta {
  cities: string[];
  cuisines: string[];
  cuisines_by_city: Record<string, string[]>;
  allergens: Array<{ id: string; label: string }>;
  diets: readonly Diet[];
  restaurants: number;
  dishes: number;
  delivery_fee: number;
  tax_rate: number;
  high_value_threshold: number;
  default_budget: number;
  max_item_quantity: number;
  order_stage_ms: number;
  delivery_code_length: number;
  price_steps: number[];
  minute_steps: number[];
  chat_starters: string[];
  demo_enabled: boolean;
  assistant: { engine: 'llm' | 'planner'; model: string | null };
  tools: Array<{ name: string; title: string; description: string }>;
}
