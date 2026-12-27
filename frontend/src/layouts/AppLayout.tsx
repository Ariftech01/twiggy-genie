import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Sparkles,
  Store,
  Package,
  User,
  LogOut,
  ShoppingBag,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

export function AppLayout() {
  const { user, cart, logout } = useAppStore();
  const navigate = useNavigate();

  const itemCount =
    cart?.items?.reduce((sum, i) => sum + i.quantity, 0) ?? 0;

  const handleLogout = async () => {
    await logout();
    navigate('/');
  };

  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
      isActive
        ? 'bg-blue-50 text-blue-700'
        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
    }`;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to={user ? '/genie' : '/'} className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shadow-sm">
              <Sparkles className="w-5 h-5 text-blue-400" />
            </div>
            <div>
              <span className="text-lg font-bold tracking-tight text-slate-900">
                Twiggy
              </span>
              <span className="ml-1 text-lg font-semibold text-blue-600">
                Genie
              </span>
            </div>
          </Link>

          {user ? (
            <>
              <nav className="hidden md:flex items-center gap-1">
                <NavLink to="/genie" className={navClass}>
                  <Sparkles className="w-4 h-4" /> Genie Chat
                </NavLink>
                <NavLink to="/restaurants" className={navClass}>
                  <Store className="w-4 h-4" /> Restaurants
                </NavLink>
                <NavLink to="/orders" className={navClass}>
                  <Package className="w-4 h-4" /> Orders
                </NavLink>
                <NavLink to="/profile" className={navClass}>
                  <User className="w-4 h-4" /> Profile
                </NavLink>
              </nav>

              <div className="flex items-center gap-3">
                <Link
                  to="/genie"
                  className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-100 text-xs font-medium text-slate-700 hover:bg-slate-200 transition-colors"
                >
                  <ShoppingBag className="w-3.5 h-3.5 text-blue-600" />
                  <span>{itemCount} items</span>
                  {cart && cart.total > 0 && (
                    <span className="font-semibold text-slate-900">
                      ₹{cart.total}
                    </span>
                  )}
                </Link>
                <div className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-700 capitalize">
                  <span>{user.profile.diet}</span>
                  <span className="text-emerald-300">•</span>
                  <span>{user.profile.city}</span>
                </div>
                <button
                  onClick={handleLogout}
                  title="Log out"
                  className="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2 shrink-0">
              <Link
                to="/login"
                className="px-3 sm:px-4 py-2 text-sm font-medium text-slate-700 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap"
              >
                Sign in
              </Link>
              <Link
                to="/register"
                className="px-3 sm:px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg shadow-sm transition-colors whitespace-nowrap"
              >
                Get Started
              </Link>
            </div>
          )}
        </div>

        {/* Mobile Nav */}
        {user && (
          <nav className="md:hidden flex items-center justify-around border-t border-slate-100 px-2 py-1.5 bg-white">
            <NavLink to="/genie" className={navClass}>
              <Sparkles className="w-4 h-4" />
              <span className="text-xs">Genie</span>
            </NavLink>
            <NavLink to="/restaurants" className={navClass}>
              <Store className="w-4 h-4" />
              <span className="text-xs">Discover</span>
            </NavLink>
            <NavLink to="/orders" className={navClass}>
              <Package className="w-4 h-4" />
              <span className="text-xs">Orders</span>
            </NavLink>
            <NavLink to="/profile" className={navClass}>
              <User className="w-4 h-4" />
              <span className="text-xs">Profile</span>
            </NavLink>
          </nav>
        )}
      </header>

      <main className="flex-1 flex flex-col">
        <Outlet />
      </main>
    </div>
  );
}
