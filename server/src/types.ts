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
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number;
  is_eval: boolean;
  created_at: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface RestaurantView extends Restaurant {
  distance_km: number;
  eta_minutes: number;
  min_price: number;
  avg_price: number;
  matching_dishes: number;
  safe_description: string;
  injection_flagged: boolean;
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
  restaurant_name?: string;
  eta_minutes?: number;
  diet_allowed: boolean;
  allergen_conflict: string[];
  safe_to_order: boolean;
  blocked_reason: string | null;
}

export interface CartItemView {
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

export interface CartView {
  items: CartItemView[];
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

export interface StatusEvent {
  status: OrderStatus;
  timestamp: string;
  note: string;
}

export interface OrderView {
  id: string;
  user_id: string;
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
  dishes: DishView[];
}

export interface ToolCallTrace {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
  ok: boolean;
  duration_ms: number;
}
