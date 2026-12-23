import React, { useEffect, useState } from 'react';
import {
  Flame,
  ShieldCheck,
  Sparkles,
  Store,
  User as UserIcon,
  ArrowRight,
  Users,
} from 'lucide-react';
import { api, setStoredToken } from '../api';
import type { Diet, MetaInfo, User, UserRole } from '../types';

const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];

interface AuthScreenProps {
  onAuth: (user: User, token: string) => void;
}

export function AuthScreen({ onAuth }: AuthScreenProps) {
  const [role, setRole] = useState<UserRole>('user');
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('demo@twiggy.in');
  const [password, setPassword] = useState('twiggy123');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [restaurantId, setRestaurantId] = useState('R001');
  const [diet, setDiet] = useState<Diet>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [budget, setBudget] = useState(500);
  const [meta, setMeta] = useState<MetaInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getMeta().then((m) => {
      setMeta(m);
      if (m.cities.length && !m.cities.includes(city)) setCity(m.cities[0]);
      if (m.restaurants.length) setRestaurantId(m.restaurants[0].id);
    }).catch(() => {});
  }, []);

  const switchRole = (next: UserRole) => {
    setRole(next);
    setError('');
    if (mode === 'login') {
      if (next === 'hotel') {
        setEmail('hotel@twiggy.in');
        setPassword('hotel123');
      } else {
        setEmail('demo@twiggy.in');
        setPassword('twiggy123');
      }
    }
  };

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(email, password)
          : await api.signup({
              email,
              password,
              name: name || (role === 'hotel' ? 'Hotel Manager' : 'Foodie'),
              role,
              restaurant_id: role === 'hotel' ? restaurantId : null,
              city,
              diet,
              allergens,
              budget,
            });
      setStoredToken(res.token);
      onAuth(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const quickDemo = async (demoEmail: string, demoPass: string) => {
    setError('');
    setLoading(true);
    try {
      const res = await api.login(demoEmail, demoPass);
      setStoredToken(res.token);
      onAuth(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed');
    } finally {
      setLoading(false);
    }
  };

  const cities = meta?.cities?.length ? meta.cities : ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];

  return (
    <div className="min-h-screen bg-[#FAF8F5] flex flex-col lg:flex-row">
      {/* Left Hero Panel */}
      <div className={`lg:w-1/2 text-white p-8 lg:p-16 flex flex-col justify-between relative overflow-hidden transition-colors duration-500 ${
        role === 'hotel'
          ? 'bg-gradient-to-br from-[#1A1614] via-[#2C241E] to-[#46362B]'
          : 'bg-gradient-to-br from-[#FF5200] via-[#FF6A1A] to-[#FF8A3D]'
      }`}>
        <div className="absolute -right-24 -top-24 w-96 h-96 rounded-full bg-white/10 blur-2xl" />
        <div className="absolute -left-20 bottom-0 w-80 h-80 rounded-full bg-white/5 blur-2xl" />

        <div className="relative z-10">
          <div className="inline-flex items-center gap-2.5 bg-white/15 backdrop-blur-md px-3.5 py-1.5 rounded-full text-sm font-semibold">
            {role === 'hotel' ? <Store className="w-4 h-4" /> : <Flame className="w-4 h-4 fill-white" />}
            Twiggy Genie · {role === 'hotel' ? 'Hotel Partner Portal' : 'AI Food Ordering'}
          </div>

          <h1 className="mt-8 text-4xl lg:text-5xl font-extrabold tracking-tight leading-tight">
            {role === 'hotel'
              ? 'Manage live orders, menu & chat directly with customers.'
              : 'Voice, Hinglish & Group Ordering powered by MCP.'}
          </h1>
          <p className="mt-4 text-white/85 text-lg max-w-lg leading-relaxed">
            {role === 'hotel'
              ? 'Toggle your restaurant open/closed in real time, accept and advance orders live, add new dishes, and reply to customer messages instantly.'
              : 'Order safely with Firestore-backed guardrails, live weather & time-of-day food suggestions, shared group-order links, and direct chat with hotels.'}
          </p>
        </div>

        <div className="relative z-10 grid grid-cols-1 sm:grid-cols-3 gap-4 mt-12">
          <div className="bg-white/15 backdrop-blur-sm rounded-2xl p-4">
            <ShieldCheck className="w-5 h-5 mb-2" />
            <div className="font-bold text-sm">Dual Auth</div>
            <div className="text-xs text-white/80 mt-0.5">Separate Customer & Hotel Partner portals.</div>
          </div>
          <div className="bg-white/15 backdrop-blur-sm rounded-2xl p-4">
            <Users className="w-5 h-5 mb-2" />
            <div className="font-bold text-sm">Group Orders</div>
            <div className="text-xs text-white/80 mt-0.5">Share a link so friends add dishes live.</div>
          </div>
          <div className="bg-white/15 backdrop-blur-sm rounded-2xl p-4">
            <Sparkles className="w-5 h-5 mb-2" />
            <div className="font-bold text-sm">Weather + Voice</div>
            <div className="text-xs text-white/80 mt-0.5">Open-Meteo weather picks & Hinglish speech.</div>
          </div>
        </div>
      </div>

      {/* Right Auth Card */}
      <div className="lg:w-1/2 flex items-center justify-center p-6 lg:p-12">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-xl shadow-black/5 border border-[#EDE6DC] p-8">
          {/* Role Switcher */}
          <div className="grid grid-cols-2 gap-2 mb-5">
            <button
              type="button"
              onClick={() => switchRole('user')}
              className={`flex items-center justify-center gap-2 py-2.5 rounded-2xl text-xs font-extrabold border transition ${
                role === 'user'
                  ? 'bg-[#FFF2EB] border-[#FF5200] text-[#C93B00]'
                  : 'bg-[#FAF8F5] border-[#E6DDD2] text-[#6B6157]'
              }`}
            >
              <UserIcon className="w-4 h-4" /> Customer
            </button>
            <button
              type="button"
              onClick={() => switchRole('hotel')}
              className={`flex items-center justify-center gap-2 py-2.5 rounded-2xl text-xs font-extrabold border transition ${
                role === 'hotel'
                  ? 'bg-[#1A1614] border-[#1A1614] text-white'
                  : 'bg-[#FAF8F5] border-[#E6DDD2] text-[#6B6157]'
              }`}
            >
              <Store className="w-4 h-4" /> Hotel Partner
            </button>
          </div>

          <h2 className="text-2xl font-extrabold text-[#1A1614]">
            {mode === 'login'
              ? role === 'hotel' ? 'Hotel Partner Sign In' : 'Customer Sign In'
              : role === 'hotel' ? 'Register Your Restaurant' : 'Create Customer Profile'}
          </h2>
          <p className="text-xs text-[#7A6F64] mt-1 mb-5">
            {role === 'hotel'
              ? 'Manage kitchen orders, availability & live customer chats.'
              : 'Personalize diet, allergens, city & default budget.'}
          </p>

          <div className="flex bg-[#F3EEE7] p-1 rounded-xl mb-5">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`flex-1 py-2 text-xs font-bold rounded-lg transition ${
                mode === 'login' ? 'bg-white text-[#1A1614] shadow-sm' : 'text-[#7A6F64]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => setMode('signup')}
              className={`flex-1 py-2 text-xs font-bold rounded-lg transition ${
                mode === 'signup' ? 'bg-white text-[#1A1614] shadow-sm' : 'text-[#7A6F64]'
              }`}
            >
              Sign Up
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'signup' && (
              <div>
                <label className="block text-xs font-semibold text-[#5C534B] mb-1">
                  {role === 'hotel' ? 'Manager Name' : 'Full Name'}
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={role === 'hotel' ? 'Rajesh Kumar' : 'Priya Nair'}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E2D9CE] text-sm focus:outline-none focus:ring-2 focus:ring-[#FF5200]/30"
                />
              </div>
            )}

            {mode === 'signup' && role === 'hotel' && (
              <div>
                <label className="block text-xs font-semibold text-[#5C534B] mb-1">Restaurant to Manage</label>
                <select
                  value={restaurantId}
                  onChange={(e) => setRestaurantId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-[#E2D9CE] text-sm bg-white"
                >
                  {(meta?.restaurants || [{ id: 'R001', name: 'Chaat Hub 1', city: 'Bengaluru', cuisine: 'South Indian', is_open: true }]).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.id} — {r.name} ({r.city})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#5C534B] mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E2D9CE] text-sm focus:outline-none focus:ring-2 focus:ring-[#FF5200]/30"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#5C534B] mb-1">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E2D9CE] text-sm focus:outline-none focus:ring-2 focus:ring-[#FF5200]/30"
              />
            </div>

            {mode === 'signup' && role === 'user' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#5C534B] mb-1">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl border border-[#E2D9CE] text-sm bg-white"
                    >
                      {cities.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5C534B] mb-1">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as Diet)}
                      className="w-full px-3 py-2.5 rounded-xl border border-[#E2D9CE] text-sm bg-white"
                    >
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-Veg</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#5C534B] mb-1.5">Allergens (hard-blocked)</label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGENS.map((a) => (
                      <button
                        type="button"
                        key={a}
                        onClick={() => toggleAllergen(a)}
                        className={`px-2.5 py-1 rounded-full text-xs font-semibold transition border ${
                          allergens.includes(a)
                            ? 'bg-[#FFE8DC] text-[#C93B00] border-[#FF5200]'
                            : 'bg-[#FAF8F5] text-[#6B6157] border-[#E2D9CE]'
                        }`}
                      >
                        {a.replace('_', ' ')}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#5C534B] mb-1">Default Budget (₹)</label>
                  <input
                    type="number"
                    min={100}
                    step={50}
                    value={budget}
                    onChange={(e) => setBudget(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E2D9CE] text-sm"
                  />
                </div>
              </>
            )}

            {error && (
              <div className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className={`w-full py-3 rounded-xl text-white font-bold text-sm transition flex items-center justify-center gap-2 disabled:opacity-60 shadow-lg ${
                role === 'hotel'
                  ? 'bg-[#1A1614] hover:bg-[#2F2824] shadow-black/15'
                  : 'bg-[#FF5200] hover:bg-[#E64900] shadow-[#FF5200]/25'
              }`}
            >
              {loading ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-[#EDE6DC] grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => quickDemo('demo@twiggy.in', 'twiggy123')}
              disabled={loading}
              className="w-full py-2 rounded-xl bg-[#FFF2EB] hover:bg-[#FFE4D5] border border-[#FFD1BA] text-[#B03900] font-bold text-xs transition flex items-center justify-center gap-2"
            >
              <UserIcon className="w-3.5 h-3.5" />
              Demo Customer (demo@twiggy.in)
            </button>
            <button
              type="button"
              onClick={() => quickDemo('hotel@twiggy.in', 'hotel123')}
              disabled={loading}
              className="w-full py-2 rounded-xl bg-[#F5F0E9] hover:bg-[#EAE2D7] border border-[#DCD2C5] text-[#2B231E] font-bold text-xs transition flex items-center justify-center gap-2"
            >
              <Store className="w-3.5 h-3.5" />
              Demo Hotel Partner (hotel@twiggy.in · R001)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
