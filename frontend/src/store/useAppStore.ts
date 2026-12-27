import { create } from 'zustand';
import type { AuthUser, Cart } from '../types';
import { api } from '../services/api';

interface AppState {
  token: string | null;
  user: AuthUser | null;
  cart: Cart | null;
  authLoading: boolean;
  setSession: (token: string, user: AuthUser) => void;
  setUser: (user: AuthUser) => void;
  setCart: (cart: Cart | null) => void;
  loadSession: () => Promise<void>;
  refreshCart: () => Promise<void>;
  logout: () => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => ({
  token: localStorage.getItem('twiggy_token'),
  user: null,
  cart: null,
  authLoading: Boolean(localStorage.getItem('twiggy_token')),

  setSession: (token, user) => {
    localStorage.setItem('twiggy_token', token);
    set({ token, user, authLoading: false });
    get().refreshCart().catch(() => {});
  },

  setUser: (user) => set({ user }),
  setCart: (cart) => set({ cart }),

  loadSession: async () => {
    const token = localStorage.getItem('twiggy_token');
    if (!token) {
      set({ token: null, user: null, cart: null, authLoading: false });
      return;
    }
    try {
      const { user } = await api.getProfile();
      const cart = await api.getCart();
      set({ token, user, cart, authLoading: false });
    } catch {
      localStorage.removeItem('twiggy_token');
      set({ token: null, user: null, cart: null, authLoading: false });
    }
  },

  refreshCart: async () => {
    if (!get().token) return;
    const cart = await api.getCart();
    set({ cart });
  },

  logout: async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    localStorage.removeItem('twiggy_token');
    set({ token: null, user: null, cart: null });
  },
}));
