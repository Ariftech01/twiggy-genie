import {
  ShoppingBag,
  Minus,
  Plus,
  Trash2,
  Clock,
  MapPin,
  AlertTriangle,
  ShieldCheck,
} from 'lucide-react';
import type { Cart, OrderPreview } from '../types';

interface CartPanelProps {
  cart: Cart | null;
  preview: OrderPreview | null;
  busy?: boolean;
  onUpdateQty: (dishId: string, qty: number) => void;
  onClear: () => void;
  onPreview: () => void;
  onConfirmOrder: (confirmationId: string, confirmHighValue: boolean) => void;
}

export function CartPanel({
  cart,
  preview,
  busy,
  onUpdateQty,
  onClear,
  onPreview,
  onConfirmOrder,
}: CartPanelProps) {
  const hasItems = Boolean(cart && cart.items.length > 0);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm flex flex-col h-full overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ShoppingBag className="w-5 h-5 text-blue-600" />
          <h2 className="font-semibold text-slate-900">Your Cart</h2>
        </div>
        {hasItems && (
          <button
            onClick={onClear}
            disabled={busy}
            className="text-xs text-slate-500 hover:text-rose-600 flex items-center gap-1 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" /> Clear
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {!hasItems ? (
          <div className="text-center py-12 text-slate-500">
            <ShoppingBag className="w-10 h-10 mx-auto mb-3 text-slate-300" />
            <p className="text-sm font-medium text-slate-700">Your cart is empty</p>
            <p className="text-xs mt-1">
              Ask Genie to find dishes or browse restaurants.
            </p>
          </div>
        ) : (
          <>
            <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
              <p className="text-sm font-semibold text-slate-900">
                {cart?.restaurant?.name}
              </p>
              <div className="flex items-center gap-3 text-xs text-slate-600 mt-1">
                <span>{cart?.restaurant?.cuisine}</span>
                {cart?.eta_minutes != null && (
                  <span className="flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-blue-600" />
                    {cart.eta_minutes} min
                  </span>
                )}
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {cart?.items.map((item) => (
                <div key={item.dish_id} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">
                      {item.name}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      ₹{item.unit_price} each
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <div className="flex items-center gap-1.5 border border-slate-200 rounded-lg px-1 py-0.5">
                      <button
                        onClick={() => onUpdateQty(item.dish_id, item.quantity - 1)}
                        disabled={busy}
                        className="p-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="text-xs font-semibold w-5 text-center">
                        {item.quantity}
                      </span>
                      <button
                        onClick={() => onUpdateQty(item.dish_id, item.quantity + 1)}
                        disabled={busy}
                        className="p-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                    <span className="text-xs font-semibold text-slate-900">
                      ₹{item.line_total}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-slate-100 pt-3 space-y-1.5 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span>₹{cart?.subtotal}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Delivery fee</span>
                <span>{cart?.delivery_fee === 0 ? 'Free' : `₹${cart?.delivery_fee}`}</span>
              </div>
              <div className="flex justify-between font-semibold text-slate-900 pt-1.5 border-t border-slate-100 text-base">
                <span>Total</span>
                <span>₹{cart?.total}</span>
              </div>
            </div>

            <div className="flex items-start gap-2 text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-100">
              <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <span>Delivering to: <strong className="text-slate-800">{cart?.delivery_address}</strong></span>
            </div>

            {cart?.warnings && cart.warnings.length > 0 && (
              <div className="space-y-1.5">
                {cart.warnings.map((w, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5"
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {preview && (
              <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-900">
                  <ShieldCheck className="w-4 h-4 text-blue-600" />
                  Order Preview Ready
                </div>
                <p className="text-[11px] text-blue-800 font-mono break-all">
                  ID: {preview.confirmation_id}
                </p>
                {preview.requires_extra_confirmation && (
                  <p className="text-xs text-amber-800 font-medium">
                    High-value order (&gt; ₹{preview.high_value_threshold}). Requires explicit extra confirmation.
                  </p>
                )}
                <button
                  onClick={() =>
                    onConfirmOrder(
                      preview.confirmation_id,
                      preview.requires_extra_confirmation
                    )
                  }
                  disabled={busy}
                  className="w-full py-2 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                >
                  {preview.requires_extra_confirmation
                    ? `Confirm High-Value Order (₹${preview.total})`
                    : `Place Order (₹${preview.total})`}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {hasItems && !preview && (
        <div className="p-4 border-t border-slate-100 bg-slate-50/50">
          <button
            onClick={onPreview}
            disabled={busy}
            className="w-full py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors shadow-sm cursor-pointer disabled:opacity-50"
          >
            Preview Order — ₹{cart?.total}
          </button>
        </div>
      )}
    </div>
  );
}
