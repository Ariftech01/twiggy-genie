import type { AuthUser, Cart, Order, OrderPreview, Restaurant, Dish } from '../types';

const API_BASE = import.meta.env.VITE_API_URL || '';

function getToken(): string | null {
  return localStorage.getItem('twiggy_token');
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const err = await res.json();
      msg = err.message || err.error || msg;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  baseUrl: API_BASE,

  register: (body: {
    name: string;
    email: string;
    password: string;
    city: string;
    address: string;
    diet: string;
    allergens: string[];
    defaultBudget: number;
  }) =>
    request<{ token: string; user: AuthUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  login: (body: { email: string; password: string }) =>
    request<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  getProfile: () =>
    request<{ user: AuthUser; preferences: { key: string; value: string; count: number }[] }>(
      '/api/profile'
    ),

  updateProfile: (body: Partial<AuthUser['profile'] & { name: string }>) =>
    request<{ user: AuthUser }>('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  createEvalToken: (body: {
    diet: string;
    allergens: string[];
    city: string;
    budget: number;
  }) =>
    request<{ token: string }>('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  searchRestaurants: (params: Record<string, string>) => {
    const qs = new URLSearchParams(params).toString();
    return request<{ city: string; total_matches: number; restaurants: Restaurant[] }>(
      `/api/restaurants${qs ? `?${qs}` : ''}`
    );
  },

  getMenu: (restaurantId: string) =>
    request<{ restaurant: Restaurant; dish_count: number; dishes: Dish[] }>(
      `/api/restaurants/${restaurantId}/menu`
    ),

  getCart: () => request<Cart>('/api/cart'),

  addToCart: (dish_id: string, quantity = 1, replace_cart = false) =>
    request<Cart>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ dish_id, quantity, replace_cart }),
    }),

  updateCartQty: (dishId: string, quantity: number) =>
    request<Cart>(`/api/cart/items/${dishId}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),

  clearCart: () => request<Cart>('/api/cart', { method: 'DELETE' }),

  previewOrder: () => request<OrderPreview>('/api/orders/preview', { method: 'POST' }),

  placeOrder: (confirmation_id: string, confirm_high_value = false) =>
    request<Order>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ confirmation_id, confirm_high_value }),
    }),

  listOrders: () => request<{ orders: Order[] }>('/api/orders'),

  getOrder: (id: string) => request<Order>(`/api/orders/${id}`),

  cancelOrder: (id: string, reason?: string) =>
    request<Order>(`/api/orders/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  health: () =>
    request<{
      status: string;
      llm_provider: string;
      dataset: { restaurants: number; dishes: number };
    }>('/api/health'),
};
