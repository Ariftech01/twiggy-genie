import { useState, useRef, useEffect, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Send,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ShoppingBag,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { useAppStore } from '../store/useAppStore';
import { CartPanel } from '../components/CartPanel';
import { SimpleMarkdown } from '../components/Badges';
import type { ChatMessage, OrderPreview, ToolTrace } from '../types';

const SUGGESTIONS = [
  'Order something spicy under ₹300 that arrives in 30 minutes, no peanuts',
  'Show me a light Jain lunch',
  'Order a dessert under ₹150',
  'What is in my cart?',
];

export function GeniePage() {
  const { user, cart, token, setCart, refreshCart } = useAppStore();
  const navigate = useNavigate();

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content: `Hi **${user?.name?.split(' ')[0] ?? 'there'}**! I'm **Genie**, your AI food ordering assistant for **${user?.profile.city}**.\n\nI automatically respect your **${user?.profile.diet}** diet${user?.profile.allergens.length ? ` and exclude **${user.profile.allergens.join(', ')}**` : ''}. Tell me what you're craving!`,
    },
  ]);
  const [input, setInput] = useState('');
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [streaming, setStreaming] = useState(false);
  const [liveTraces, setLiveTraces] = useState<ToolTrace[]>([]);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [cartBusy, setCartBusy] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);

  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    refreshCart().catch(() => {});
  }, [refreshCart]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, liveTraces, streaming]);

  const sendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || streaming) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
    };
    const assistantId = `a-${Date.now()}`;

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setStreaming(true);
    setLiveTraces([]);

    let streamedText = '';
    const traces: ToolTrace[] = [];

    try {
      const resp = await fetch(`${api.baseUrl}/api/agent/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          message: trimmed,
          conversationId,
          stream: true,
        }),
      });

      if (!resp.ok || !resp.body) {
        throw new Error(`Chat request failed (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      setMessages((prev) => [
        ...prev,
        { id: assistantId, role: 'assistant', content: '' },
      ]);

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';

        for (const raw of events) {
          const eventMatch = raw.match(/^event:\s*(.+)$/m);
          const dataMatch = raw.match(/^data:\s*(.+)$/m);
          if (!eventMatch || !dataMatch) continue;
          const evType = eventMatch[1].trim();
          const data = JSON.parse(dataMatch[1]);

          if (evType === 'tool_end') {
            traces.push(data as ToolTrace);
            setLiveTraces([...traces]);
          } else if (evType === 'delta') {
            streamedText += data.text;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, content: streamedText, toolTraces: [...traces] }
                  : m
              )
            );
          } else if (evType === 'preview') {
            setPreview(data as OrderPreview);
          } else if (evType === 'cart') {
            setCart(data);
          } else if (evType === 'done') {
            setConversationId(data.conversationId);
            if (data.cart) setCart(data.cart);
            if (data.preview) setPreview(data.preview);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: data.reply,
                      toolTraces: data.toolTraces ?? traces,
                      preview: data.preview ?? null,
                      provider: data.provider,
                    }
                  : m
              )
            );
            refreshCart().catch(() => {});
          } else if (evType === 'error') {
            throw new Error(data.message);
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Something went wrong';
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== assistantId),
        { id: assistantId, role: 'assistant', content: `Sorry, I ran into an issue: ${msg}` },
      ]);
    } finally {
      setStreaming(false);
      setLiveTraces([]);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    sendMessage(input);
  };

  const handleUpdateQty = async (dishId: string, qty: number) => {
    setCartBusy(true);
    try {
      const updated = await api.updateCartQty(dishId, qty);
      setCart(updated);
      setPreview(null);
    } finally {
      setCartBusy(false);
    }
  };

  const handleClear = async () => {
    setCartBusy(true);
    try {
      const updated = await api.clearCart();
      setCart(updated);
      setPreview(null);
    } finally {
      setCartBusy(false);
    }
  };

  const handlePreview = async () => {
    setCartBusy(true);
    try {
      const p = await api.previewOrder();
      setPreview(p);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not preview order');
    } finally {
      setCartBusy(false);
    }
  };

  const handleConfirmOrder = async (confirmationId: string, confirmHighValue: boolean) => {
    setCartBusy(true);
    try {
      const order = await api.placeOrder(confirmationId, confirmHighValue);
      setPreview(null);
      await refreshCart();
      setMessages((prev) => [
        ...prev,
        {
          id: `ord-${Date.now()}`,
          role: 'assistant',
          content: `Order **${order.order_number}** placed successfully for **₹${order.total}**! Redirecting you to live tracking...`,
        },
      ]);
      setTimeout(() => navigate('/orders'), 900);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not place order');
    } finally {
      setCartBusy(false);
    }
  };

  return (
    <div className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-4 grid lg:grid-cols-12 gap-5 h-[calc(100vh-4rem)]">
      {/* Chat Column */}
      <div className="lg:col-span-8 flex flex-col bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-sm font-semibold text-slate-900">Twiggy Genie</h1>
              <p className="text-[11px] text-slate-500">
                Connected to MCP tools • Guardrails enforced on backend
              </p>
            </div>
          </div>
          <button
            onClick={() => setMobileCartOpen(true)}
            className="lg:hidden flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 text-xs font-medium text-slate-800"
          >
            <ShoppingBag className="w-3.5 h-3.5 text-blue-600" />
            Cart ({cart?.items.reduce((s, i) => s + i.quantity, 0) ?? 0})
          </button>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[85%] space-y-2 ${
                  m.role === 'user'
                    ? 'bg-slate-900 text-white px-4 py-3 rounded-2xl rounded-tr-sm text-sm'
                    : 'bg-slate-50 border border-slate-200 text-slate-800 px-4 py-3.5 rounded-2xl rounded-tl-sm'
                }`}
              >
                {m.role === 'assistant' && m.toolTraces && m.toolTraces.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pb-2 border-b border-slate-200/80">
                    {m.toolTraces.map((t, idx) => (
                      <span
                        key={idx}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium ${
                          t.status === 'ok'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {t.status === 'ok' ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <AlertCircle className="w-3 h-3" />
                        )}
                        <span className="font-mono">{t.tool}</span>
                      </span>
                    ))}
                  </div>
                )}

                {m.role === 'user' ? (
                  <p>{m.content}</p>
                ) : (
                  <SimpleMarkdown content={m.content} />
                )}
              </div>
            </div>
          ))}

          {streaming && (
            <div className="flex items-center gap-2 text-xs text-slate-500 pl-1">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
              <span>
                {liveTraces.length > 0
                  ? liveTraces[liveTraces.length - 1].summary
                  : 'Genie is thinking...'}
              </span>
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {/* Suggestions */}
        {messages.length <= 1 && (
          <div className="px-5 pb-2 flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                onClick={() => sendMessage(s)}
                className="text-xs px-3 py-1.5 rounded-full bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-600 transition-colors cursor-pointer"
              >
                {s}
              </button>
            ))}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={handleSubmit}
          className="p-4 border-t border-slate-100 bg-white flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask Genie to find dishes, modify cart, or place an order..."
            disabled={streaming}
            className="flex-1 px-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-50"
          />
          <button
            type="submit"
            disabled={streaming || !input.trim()}
            className="p-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white transition-colors disabled:opacity-40 cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>

      {/* Desktop Cart Column */}
      <div className="hidden lg:block lg:col-span-4 h-full">
        <CartPanel
          cart={cart}
          preview={preview}
          busy={cartBusy}
          onUpdateQty={handleUpdateQty}
          onClear={handleClear}
          onPreview={handlePreview}
          onConfirmOrder={handleConfirmOrder}
        />
      </div>

      {/* Mobile Cart Drawer */}
      {mobileCartOpen && (
        <div className="fixed inset-0 z-50 lg:hidden bg-slate-900/40 flex justify-end">
          <div className="w-full max-w-sm bg-white h-full flex flex-col p-3">
            <div className="flex justify-end mb-2">
              <button
                onClick={() => setMobileCartOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 min-h-0">
              <CartPanel
                cart={cart}
                preview={preview}
                busy={cartBusy}
                onUpdateQty={handleUpdateQty}
                onClear={handleClear}
                onPreview={handlePreview}
                onConfirmOrder={handleConfirmOrder}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
