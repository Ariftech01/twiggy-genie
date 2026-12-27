import { useState, useEffect, type FormEvent } from 'react';
import { Save, Terminal, Copy, Check, Loader2 } from 'lucide-react';
import { api } from '../services/api';
import { useAppStore } from '../store/useAppStore';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGENS = ['peanut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish', 'tree_nut'];

export function ProfilePage() {
  const { user, setUser, token } = useAppStore();

  const [name, setName] = useState(user?.name || '');
  const [address, setAddress] = useState(user?.profile.address || '');
  const [city, setCity] = useState(user?.profile.city || 'Bengaluru');
  const [diet, setDiet] = useState(user?.profile.diet || 'veg');
  const [allergens, setAllergens] = useState<string[]>(user?.profile.allergens || []);
  const [defaultBudget, setDefaultBudget] = useState(user?.profile.defaultBudget || 500);
  const [prefs, setPrefs] = useState<{ key: string; value: string; count: number }[]>([]);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api
      .getProfile()
      .then((res) => {
        setUser(res.user);
        setName(res.user.name);
        setAddress(res.user.profile.address);
        setCity(res.user.profile.city);
        setDiet(res.user.profile.diet);
        setAllergens(res.user.profile.allergens);
        setDefaultBudget(res.user.profile.defaultBudget);
        setPrefs(res.preferences);
      })
      .catch(() => {});
  }, [setUser]);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]
    );
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg('');
    try {
      const res = await api.updateProfile({
        name,
        address,
        city,
        diet: diet as 'veg' | 'jain' | 'eggetarian' | 'nonveg',
        allergens,
        defaultBudget: Number(defaultBudget),
      });
      setUser(res.user);
      setSavedMsg('Profile saved successfully.');
    } catch (err) {
      setSavedMsg(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const mcpBase = (api.baseUrl || window.location.origin.replace(':5173', ':4000')).replace(/\/$/, '');
  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          url: `${mcpBase}/mcp`,
          headers: {
            Authorization: `Bearer ${token ?? 'YOUR_TOKEN'}`,
          },
        },
      },
    },
    null,
    2
  );

  const copySnippet = () => {
    navigator.clipboard.writeText(mcpSnippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="max-w-4xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Profile &amp; Preferences</h1>
        <p className="text-sm text-slate-500 mt-1">
          These dietary and allergen rules are enforced strictly by the backend on every order.
        </p>
      </div>

      <form
        onSubmit={handleSave}
        className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4"
      >
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Full name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
            <input
              type="email"
              disabled
              value={user?.email || ''}
              className="w-full px-3.5 py-2 rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-500"
            />
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Diet</label>
            <select
              value={diet}
              onChange={(e) => setDiet(e.target.value as typeof diet)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
            >
              <option value="veg">Vegetarian</option>
              <option value="jain">Jain</option>
              <option value="eggetarian">Eggetarian</option>
              <option value="nonveg">Non-Veg</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Default budget (₹)
            </label>
            <input
              type="number"
              min={50}
              value={defaultBudget}
              onChange={(e) => setDefaultBudget(Number(e.target.value))}
              className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Delivery address
          </label>
          <input
            type="text"
            required
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1.5">
            Restricted allergens
          </label>
          <div className="flex flex-wrap gap-2">
            {ALLERGENS.map((a) => {
              const active = allergens.includes(a);
              return (
                <button
                  type="button"
                  key={a}
                  onClick={() => toggleAllergen(a)}
                  className={`px-3 py-1 rounded-full text-xs font-medium border cursor-pointer capitalize ${
                    active
                      ? 'bg-rose-50 text-rose-700 border-rose-300'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {a.replace('_', ' ')}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between pt-2">
          <span className="text-xs text-emerald-700 font-medium">{savedMsg}</span>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save Profile
          </button>
        </div>
      </form>

      {prefs.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900 mb-3">
            Preference Memory (from past orders)
          </h2>
          <div className="flex flex-wrap gap-2">
            {prefs.map((p, i) => (
              <span
                key={i}
                className="px-3 py-1 rounded-full bg-blue-50 text-blue-800 border border-blue-200 text-xs font-medium"
              >
                {p.value} ({p.count}×)
              </span>
            ))}
          </div>
        </div>
      )}

      {/* MCP Connection Config */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-5 h-5 text-blue-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Connect External MCP Client
            </h2>
          </div>
          <button
            onClick={copySnippet}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy JSON'}
          </button>
        </div>
        <p className="text-xs text-slate-500 mb-3">
          Use this configuration in Claude Desktop, Cursor, or MCP Inspector to order with your account.
        </p>
        <pre className="bg-slate-900 text-slate-100 p-4 rounded-xl text-xs overflow-x-auto font-mono">
          {mcpSnippet}
        </pre>
      </div>
    </div>
  );
}
