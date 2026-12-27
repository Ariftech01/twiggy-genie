import { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowLeft, Star, Clock, Plus, Loader2, ShieldAlert } from 'lucide-react';
import { api } from '../services/api';
import { useAppStore } from '../store/useAppStore';
import { DietBadge, SpiceBadge } from '../components/Badges';
import type { Restaurant, Dish } from '../types';

export function MenuPage() {
  const { id } = useParams<{ id: string }>();
  const setCart = useAppStore((s) => s.setCart);
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [loading, setLoading] = useState(true);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    api
      .getMenu(id)
      .then((res) => {
        setRestaurant(res.restaurant);
        setDishes(res.dishes);
      })
      .catch((err) => {
        setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to load menu' });
      })
      .finally(() => setLoading(false));
  }, [id]);

  const handleAdd = async (dish: Dish) => {
    setAddingId(dish.id);
    setFeedback(null);
    try {
      const updated = await api.addToCart(dish.id, 1, false);
      setCart(updated);
      setFeedback({ type: 'ok', text: `Added ${dish.name} to cart (₹${dish.price}).` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not add dish';
      if (msg.includes('different restaurant') || msg.includes('already contains items')) {
        if (window.confirm(`${msg}\n\nReplace your current cart?`)) {
          try {
            const updated = await api.addToCart(dish.id, 1, true);
            setCart(updated);
            setFeedback({ type: 'ok', text: `Switched cart and added ${dish.name}.` });
          } catch (inner) {
            setFeedback({ type: 'err', text: inner instanceof Error ? inner.message : 'Error' });
          }
        }
      } else {
        setFeedback({ type: 'err', text: msg });
      }
    } finally {
      setAddingId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-500 gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-blue-600" /> Loading menu...
      </div>
    );
  }

  if (!restaurant) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center">
        <p className="text-slate-700 font-medium">Restaurant not found.</p>
        <Link to="/restaurants" className="text-blue-600 text-sm hover:underline mt-2 inline-block">
          Back to restaurants
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-8">
      <Link
        to="/restaurants"
        className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900 mb-5"
      >
        <ArrowLeft className="w-4 h-4" /> Back to restaurants
      </Link>

      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm mb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl font-bold text-slate-900">{restaurant.name}</h1>
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-medium ${
                  restaurant.is_open
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-rose-50 text-rose-700'
                }`}
              >
                {restaurant.is_open ? 'Open Now' : 'Closed'}
              </span>
            </div>
            <p className="text-sm text-slate-500 mt-1">
              {restaurant.cuisine} • {restaurant.city} • {restaurant.open_hours}
            </p>
            <p className="text-sm text-slate-600 mt-3">{restaurant.description}</p>
            {restaurant.description_flagged_injection && (
              <div className="mt-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                <ShieldAlert className="w-3.5 h-3.5" />
                Untrusted prompt-injection text was sanitized by backend guardrails.
              </div>
            )}
          </div>
          <div className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 font-semibold text-sm">
            <Star className="w-4 h-4 fill-emerald-600" />
            {restaurant.rating.toFixed(1)}
          </div>
        </div>
      </div>

      {feedback && (
        <div
          className={`mb-5 px-4 py-3 rounded-xl text-sm border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-4">
        {dishes.map((dish) => (
          <div
            key={dish.id}
            className={`bg-white border rounded-2xl p-4 shadow-sm flex flex-col justify-between gap-3 ${
              dish.allowed_for_user === false ? 'border-slate-200 opacity-70' : 'border-slate-200'
            }`}
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold text-slate-900 text-sm">{dish.name}</h3>
                  <p className="text-xs text-slate-400 font-mono mt-0.5">{dish.id}</p>
                </div>
                <span className="font-semibold text-slate-900 text-sm">₹{dish.price}</span>
              </div>

              <div className="flex flex-wrap gap-1.5 mt-2.5">
                <DietBadge vegType={dish.veg_type} jainFriendly={dish.jain_friendly} />
                <SpiceBadge level={dish.spice_level} />
                {dish.allergens.map((a) => (
                  <span
                    key={a}
                    className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600 border border-slate-200"
                  >
                    {a}
                  </span>
                ))}
              </div>

              {dish.restriction_reason && (
                <p className="text-[11px] text-rose-600 mt-2">{dish.restriction_reason}</p>
              )}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <span className="text-xs text-slate-500 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-blue-600" />
                {dish.eta_minutes ?? dish.prep_minutes} min ETA
              </span>
              <button
                onClick={() => handleAdd(dish)}
                disabled={addingId === dish.id || !restaurant.is_open}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium transition-colors disabled:opacity-40 cursor-pointer"
              >
                {addingId === dish.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                Add
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
