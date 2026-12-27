export interface UserProfile {
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  defaultBudget: number;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  isEvalUser: boolean;
  profile: UserProfile;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes?: number;
  allowed_for_user?: boolean;
  restriction_reason?: string | null;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  description_flagged_injection?: boolean;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km?: number;
  eta_minutes?: number;
  travel_minutes?: number;
  matching_dish_count?: number;
  min_dish_price?: number | null;
  top_matching_dishes?: Dish[];
}

export interface CartItem {
  dish_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface Cart {
  cart_id: string | null;
  version: number;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
    rating: number;
  } | null;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  eta_minutes: number | null;
  distance_km: number | null;
  delivery_address: string;
  warnings: string[];
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  restaurant: { id: string; name: string };
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  eta_minutes: number;
  distance_km: number;
  delivery_address: string;
  requires_extra_confirmation: boolean;
  high_value_threshold: number;
  warnings: string[];
  note: string;
}

export interface Order {
  order_id: string;
  order_number: string;
  status: 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
  restaurant: { id: string; name: string; city: string; cuisine: string };
  items: { dish_id: string; name: string; unit_price: number; quantity: number; line_total: number }[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  delivery_address: string;
  eta_minutes: number;
  distance_km: number;
  timestamps: {
    placed_at: string;
    accepted_at: string | null;
    preparing_at: string | null;
    out_for_delivery_at: string | null;
    delivered_at: string | null;
    cancelled_at: string | null;
  };
  cancel_reason: string | null;
}

export interface ToolTrace {
  tool: string;
  status: 'ok' | 'error';
  summary: string;
  durationMs?: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolTraces?: ToolTrace[];
  preview?: OrderPreview | null;
  provider?: string;
}
