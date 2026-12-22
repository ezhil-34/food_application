import React, { useState } from 'react';
import { Flame, ShieldCheck, Sparkles, Terminal, ArrowRight } from 'lucide-react';
import { api, setStoredToken } from '../api';
import type { Diet, User } from '../types';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];
const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];

interface AuthScreenProps {
  onAuth: (user: User, token: string) => void;
}

export function AuthScreen({ onAuth }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('demo@twiggy.in');
  const [password, setPassword] = useState('twiggy123');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [diet, setDiet] = useState<Diet>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [budget, setBudget] = useState(500);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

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
          : await api.signup({ email, password, name: name || 'Foodie', city, diet, allergens, budget });
      setStoredToken(res.token);
      onAuth(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await api.login('demo@twiggy.in', 'twiggy123');
      setStoredToken(res.token);
      onAuth(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F5] flex flex-col lg:flex-row">
      {/* Left Hero Panel */}
      <div className="lg:w-1/2 bg-gradient-to-br from-[#FF5200] via-[#FF6A1A] to-[#FF8A3D] text-white p-8 lg:p-16 flex flex-col justify-between relative overflow-hidden">
        <div className="absolute -right-24 -top-24 w-96 h-96 rounded-full bg-white/10 blur-2xl" />
        <div className="absolute -left-20 bottom-0 w-80 h-80 rounded-full bg-[#FFB347]/20 blur-2xl" />

        <div className="relative z-10">
          <div className="inline-flex items-center gap-2.5 bg-white/15 backdrop-blur-md px-3.5 py-1.5 rounded-full text-sm font-semibold">
            <Flame className="w-4 h-4 fill-white" />
            Twiggy Genie · MCP Native
          </div>

          <h1 className="mt-8 text-4xl lg:text-5xl font-extrabold tracking-tight leading-tight">
            Order safe, delicious food from any AI assistant.
          </h1>
          <p className="mt-4 text-white/90 text-lg max-w-lg leading-relaxed">
            120 restaurants, 3,000 dishes across 6 Indian cities — exposed over a secure Streamable HTTP MCP server with code-level allergen, diet, budget, and confirmation guardrails.
          </p>
        </div>

        <div className="relative z-10 grid grid-cols-1 sm:grid-cols-3 gap-4 mt-12">
          <div className="bg-white/15 backdrop-blur-sm rounded-2xl p-4">
            <ShieldCheck className="w-5 h-5 mb-2" />
            <div className="font-bold text-sm">Code Guardrails</div>
            <div className="text-xs text-white/80 mt-0.5">Allergens, diet & ₹2,000 checks enforced server-side.</div>
          </div>
          <div className="bg-white/15 backdrop-blur-sm rounded-2xl p-4">
            <Terminal className="w-5 h-5 mb-2" />
            <div className="font-bold text-sm">Real MCP Server</div>
            <div className="text-xs text-white/80 mt-0.5">8 typed tools over /mcp with per-user Bearer auth.</div>
          </div>
          <div className="bg-white/15 backdrop-blur-sm rounded-2xl p-4">
            <Sparkles className="w-5 h-5 mb-2" />
            <div className="font-bold text-sm">Live Tracking</div>
            <div className="text-xs text-white/80 mt-0.5">Streaming tool traces & real-time SSE order updates.</div>
          </div>
        </div>
      </div>

      {/* Right Auth Card */}
      <div className="lg:w-1/2 flex items-center justify-center p-6 lg:p-12">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-xl shadow-black/5 border border-[#EDE6DC] p-8">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-2xl font-extrabold text-[#1A1614]">
                {mode === 'login' ? 'Welcome back' : 'Create your profile'}
              </h2>
              <p className="text-sm text-[#7A6F64] mt-1">
                {mode === 'login'
                  ? 'Sign in to order with Twiggy Genie'
                  : 'Personalize diet, allergens & default city'}
              </p>
            </div>
          </div>

          <div className="flex bg-[#F3EEE7] p-1 rounded-xl mb-6">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`flex-1 py-2 text-sm font-semibold rounded-lg transition ${
                mode === 'login' ? 'bg-white text-[#1A1614] shadow-sm' : 'text-[#7A6F64]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => setMode('signup')}
              className={`flex-1 py-2 text-sm font-semibold rounded-lg transition ${
                mode === 'signup' ? 'bg-white text-[#1A1614] shadow-sm' : 'text-[#7A6F64]'
              }`}
            >
              Sign Up
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <div>
                <label className="block text-xs font-semibold text-[#5C534B] mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Priya Nair"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E2D9CE] text-sm focus:outline-none focus:ring-2 focus:ring-[#FF5200]/30 focus:border-[#FF5200]"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#5C534B] mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E2D9CE] text-sm focus:outline-none focus:ring-2 focus:ring-[#FF5200]/30 focus:border-[#FF5200]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#5C534B] mb-1">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E2D9CE] text-sm focus:outline-none focus:ring-2 focus:ring-[#FF5200]/30 focus:border-[#FF5200]"
              />
            </div>

            {mode === 'signup' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#5C534B] mb-1">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl border border-[#E2D9CE] text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#FF5200]/30"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5C534B] mb-1">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as Diet)}
                      className="w-full px-3 py-2.5 rounded-xl border border-[#E2D9CE] text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#FF5200]/30"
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
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E2D9CE] text-sm focus:outline-none focus:ring-2 focus:ring-[#FF5200]/30"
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
              className="w-full py-3 rounded-xl bg-[#FF5200] hover:bg-[#E64900] text-white font-bold text-sm transition flex items-center justify-center gap-2 disabled:opacity-60 shadow-lg shadow-[#FF5200]/25"
            >
              {loading ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="mt-5 pt-5 border-t border-[#EDE6DC]">
            <button
              type="button"
              onClick={handleDemoLogin}
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-[#FAF4ED] hover:bg-[#F3E9DC] border border-[#E5D7C5] text-[#3B3028] font-semibold text-sm transition flex items-center justify-center gap-2"
            >
              <Sparkles className="w-4 h-4 text-[#FF5200]" />
              Try Demo Account (Aarav · Veg · No Peanut)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
