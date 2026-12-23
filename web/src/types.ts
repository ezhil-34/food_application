export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';
export type UserRole = 'user' | 'hotel';
export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  restaurant_id?: string | null;
  city: string;
  address: string;
  diet: Diet;
  allergens: string[];
  budget: number;
}

export interface MetaInfo {
  cities: string[];
  cuisines: string[];
  restaurants: Array<{ id: string; name: string; city: string; cuisine: string; is_open: boolean }>;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  safe_description: string;
  injection_flagged: boolean;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  eta_minutes: number;
  min_price: number;
  avg_price: number;
  matching_dishes: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  restaurant_name?: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes?: number;
  diet_allowed: boolean;
  allergen_conflict: string[];
  safe_to_order: boolean;
  blocked_reason: string | null;
}

export interface CartItem {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_is_open: boolean;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface Cart {
  items: CartItem[];
  restaurant_id: string | null;
  restaurant_name: string | null;
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number | null;
  requires_high_value_confirm: boolean;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  cart: Cart;
  delivery_address: string;
  high_value_warning: boolean;
  message: string;
}

export interface StatusEvent {
  status: OrderStatus;
  timestamp: string;
  note: string;
}

export interface Order {
  id: string;
  user_id?: string;
  user_name?: string;
  restaurant_id: string;
  restaurant_name: string;
  items: Array<{
    dish_id: string;
    name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
  }>;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  status: OrderStatus;
  status_history: StatusEvent[];
  delivery_address: string;
  confirmation_id: string;
  created_at: string;
  updated_at: string;
}

export interface HotelChatMessage {
  id: string;
  restaurant_id: string;
  restaurant_name?: string;
  user_id: string;
  user_name: string;
  sender_role: UserRole;
  text: string;
  created_at: string;
}

export interface HotelChatThread {
  user_id?: string;
  user_name?: string;
  restaurant_id: string;
  restaurant_name?: string;
  last_message: string;
  last_sender_role: string;
  updated_at: string;
  message_count: number;
}

export interface GroupOrderItem {
  id: string;
  dish_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  added_by: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
}

export interface GroupOrder {
  id: string;
  host_user_id: string;
  host_name: string;
  restaurant_id: string;
  restaurant_name: string;
  city: string;
  status: 'OPEN' | 'LOCKED' | 'PLACED';
  participants: Array<{ name: string; joined_at: string }>;
  items: GroupOrderItem[];
  subtotal: number;
  created_at: string;
  updated_at: string;
}

export interface WeatherSuggestion {
  city: string;
  temperature_c: number | null;
  condition: string;
  is_rainy: boolean;
  is_hot: boolean;
  is_cool: boolean;
  time_slot: 'breakfast' | 'lunch' | 'evening_snack' | 'dinner' | 'late_night';
  headline: string;
  reason: string;
  source: 'open-meteo' | 'time-of-day';
  recommended_cuisines: string[];
  dishes: Dish[];
}

export interface ToolCallTrace {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
  ok: boolean;
  duration_ms: number;
  error?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tool_calls: ToolCallTrace[];
  created_at: string;
  streaming?: boolean;
}
