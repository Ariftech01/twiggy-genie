import { Link } from 'react-router-dom';
import {
  Sparkles,
  ShieldCheck,
  Terminal,
  Clock,
  ArrowRight,
  CheckCircle2,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

export function LandingPage() {
  const { user } = useAppStore();

  return (
    <div className="bg-white flex-1">
      {/* Hero */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-16 pb-20 lg:pt-24 lg:pb-24">
        <div className="max-w-3xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50 border border-blue-200 text-xs font-semibold text-blue-700 mb-6">
            <Terminal className="w-3.5 h-3.5" />
            Built on the Model Context Protocol (MCP)
          </div>
          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight text-slate-900 leading-[1.1]">
            Order food naturally with{' '}
            <span className="text-blue-600">Twiggy Genie</span>
          </h1>
          <p className="mt-6 text-lg text-slate-600 leading-relaxed max-w-2xl">
            Ask for <em>“something spicy under ₹300 arriving in 30 minutes, no peanuts”</em>.
            Genie understands your preferences, enforces strict dietary and allergen
            guardrails on the backend, and never places an order without your explicit
            confirmation.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              to={user ? '/genie' : '/register'}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm shadow-sm transition-colors"
            >
              {user ? 'Open Genie Chat' : 'Start Ordering'}
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              to={user ? '/restaurants' : '/login'}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 font-semibold text-sm transition-colors"
            >
              {user ? 'Browse Restaurants' : 'Sign in'}
            </Link>
          </div>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-500 font-medium">
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" /> 120 Restaurants
            </span>
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" /> 3,000 Dishes
            </span>
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" /> 8 MCP Tools at /mcp
            </span>
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" /> Live Order Tracking
            </span>
          </div>
        </div>
      </section>

      {/* Feature Grid */}
      <section className="border-t border-slate-200 bg-slate-50 py-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="grid md:grid-cols-3 gap-6">
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
              <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center mb-4">
                <Sparkles className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-slate-900">
                Natural-Language Genie Agent
              </h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Handles multi-turn conversations, clarifies ambiguous requests, updates
                cart quantities, and streams live tool-call traces transparently.
              </p>
            </div>

            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center mb-4">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-slate-900">
                Backend-Enforced Guardrails
              </h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Strict diet (Veg, Jain, Eggetarian, Non-Veg), allergen exclusion, budget
                warnings, high-value re-confirmation (&gt; ₹2,000), and prompt-injection
                immunity — all verified in deterministic server logic.
              </p>
            </div>

            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
              <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-800 flex items-center justify-center mb-4">
                <Clock className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-slate-900">
                Shared MCP Server & Live Orders
              </h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                External assistants (Claude Desktop, Cursor, MCP Inspector) and Genie
                share the exact same Streamable HTTP MCP tools with single-use order
                confirmation IDs and SSE-driven order tracking.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
