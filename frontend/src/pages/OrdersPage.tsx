import { useState, useEffect } from 'react';
import { Package, CheckCircle2, Clock, MapPin, XCircle, Loader2 } from 'lucide-react';
import { api } from '../services/api';
import { useAppStore } from '../store/useAppStore';
import type { Order } from '../types';

const STEPS: Order['status'][] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

function stepLabel(s: Order['status']): string {
  return s.replace(/_/g, ' ');
}

export function OrdersPage() {
  const token = useAppStore((s) => s.token);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [error, setError] = useState('');

  const loadOrders = async () => {
    try {
      const res = await api.listOrders();
      setOrders(res.orders);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load orders');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOrders();
    // Poll gently alongside SSE updates so statuses stay live
    const id = setInterval(loadOrders, 6000);
    return () => clearInterval(id);
  }, []);

  // Live SSE subscription for the most recent active order
  useEffect(() => {
    const active = orders.find(
      (o) => !['DELIVERED', 'CANCELLED'].includes(o.status)
    );
    if (!active || !token) return;

    const controller = new AbortController();
    fetch(`${api.baseUrl}/api/orders/${active.order_id}/stream`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const parts = buf.split('\n\n');
          buf = parts.pop() ?? '';
          for (const p of parts) {
            if (!p.startsWith('data: ')) continue;
            try {
              const updated = JSON.parse(p.slice(6)) as Order;
              setOrders((prev) =>
                prev.map((o) => (o.order_id === updated.order_id ? updated : o))
              );
            } catch {
              // ignore keepalive
            }
          }
        }
      })
      .catch(() => {});

    return () => controller.abort();
  }, [orders.find((o) => !['DELIVERED', 'CANCELLED'].includes(o.status))?.order_id, token]);

  const handleCancel = async (orderId: string) => {
    setCancelling(orderId);
    setError('');
    try {
      const updated = await api.cancelOrder(orderId, 'Cancelled by user');
      setOrders((prev) =>
        prev.map((o) => (o.order_id === updated.order_id ? updated : o))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel order');
    } finally {
      setCancelling(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-500 gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-blue-600" /> Loading orders...
      </div>
    );
  }

  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-8">
      <h1 className="text-2xl font-bold text-slate-900 mb-1">Your Orders</h1>
      <p className="text-sm text-slate-500 mb-6">
        Live status updates powered by the backend order simulator &amp; SSE.
      </p>

      {error && (
        <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-700">
          {error}
        </div>
      )}

      {orders.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-16 text-center">
          <Package className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <p className="font-medium text-slate-700">No orders yet</p>
          <p className="text-xs text-slate-500 mt-1">
            Order through Genie Chat or browse restaurants to place your first order.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {orders.map((order) => {
            const currentIdx = STEPS.indexOf(order.status);
            const canCancel = order.status === 'PLACED' || order.status === 'ACCEPTED';

            return (
              <div
                key={order.order_id}
                className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <h2 className="font-semibold text-slate-900">
                        {order.restaurant.name}
                      </h2>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                          order.status === 'CANCELLED'
                            ? 'bg-rose-50 text-rose-700'
                            : order.status === 'DELIVERED'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-blue-50 text-blue-700'
                        }`}
                      >
                        {stepLabel(order.status)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 font-mono mt-1">
                      {order.order_number}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-bold text-slate-900">₹{order.total}</p>
                    <p className="text-xs text-slate-500 flex items-center justify-end gap-1">
                      <Clock className="w-3.5 h-3.5" /> ETA {order.eta_minutes} min
                    </p>
                  </div>
                </div>

                {/* Timeline */}
                {order.status !== 'CANCELLED' ? (
                  <div className="py-5 grid grid-cols-5 gap-2">
                    {STEPS.map((s, idx) => {
                      const done = currentIdx >= idx;
                      return (
                        <div key={s} className="flex flex-col items-center text-center gap-1.5">
                          <div
                            className={`w-7 h-7 rounded-full flex items-center justify-center border ${
                              done
                                ? 'bg-blue-600 border-blue-600 text-white'
                                : 'bg-white border-slate-200 text-slate-300'
                            }`}
                          >
                            <CheckCircle2 className="w-4 h-4" />
                          </div>
                          <span
                            className={`text-[10px] font-medium ${
                              done ? 'text-slate-900' : 'text-slate-400'
                            }`}
                          >
                            {stepLabel(s)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="py-4 flex items-center gap-2 text-xs text-rose-700">
                    <XCircle className="w-4 h-4" />
                    Order cancelled{order.cancel_reason ? `: ${order.cancel_reason}` : ''}.
                  </div>
                )}

                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
                  <div className="space-y-1">
                    <p>
                      {order.items
                        .map((i) => `${i.quantity}× ${i.name}`)
                        .join(', ')}
                    </p>
                    <p className="flex items-center gap-1 text-slate-500">
                      <MapPin className="w-3.5 h-3.5" /> {order.delivery_address}
                    </p>
                  </div>
                  {canCancel && (
                    <button
                      onClick={() => handleCancel(order.order_id)}
                      disabled={cancelling === order.order_id}
                      className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 font-medium cursor-pointer disabled:opacity-50"
                    >
                      {cancelling === order.order_id ? 'Cancelling...' : 'Cancel Order'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
