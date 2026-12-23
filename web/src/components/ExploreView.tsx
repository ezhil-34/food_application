import React, { useEffect, useState } from 'react';
import {
  Search,
  Star,
  Clock,
  ShieldAlert,
  Plus,
  ArrowLeft,
  Flame,
  Ban,
  ShieldCheck,
  MessageCircle,
} from 'lucide-react';
import { api } from '../api';
import type { Cart, Dish, Restaurant, User } from '../types';

interface ExploreViewProps {
  user: User;
  onCartChange: (cart: Cart) => void;
  onChatWithHotel: (restaurantId: string, restaurantName: string) => void;
}

export function ExploreView({ user, onCartChange, onChatWithHotel }: ExploreViewProps) {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [cuisines, setCuisines] = useState<string[]>(['All']);
  const [query, setQuery] = useState('');
  const [cuisine, setCuisine] = useState('All');
  const [showClosed, setShowClosed] = useState(true);
  const [loading, setLoading] = useState(true);

  const [selected, setSelected] = useState<Restaurant | null>(null);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [menuNote, setMenuNote] = useState('');
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const fetchRestaurants = async () => {
    setLoading(true);
    try {
      const res = await api.getRestaurants({
        city: user.city,
        cuisine: cuisine === 'All' ? undefined : cuisine,
        query: query || undefined,
        open_only: !showClosed,
        limit: 50,
      });
      setRestaurants(res.restaurants);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    api.getMeta().then((m) => setCuisines(['All', ...m.cuisines])).catch(() => {});
  }, []);

  useEffect(() => {
    fetchRestaurants();
  }, [user.city, cuisine, showClosed]);

  const openMenu = async (r: Restaurant) => {
    setSelected(r);
    setToast(null);
    const res = await api.getMenu(r.id, true);
    setSelected(res.restaurant);
    setDishes(res.dishes);
    setMenuNote(res.safety_note);
  };

  const handleAdd = async (d: Dish) => {
    setToast(null);
    try {
      const res = await api.addToCart(d.id, 1, true);
      onCartChange(res.cart);
      setToast({ type: 'ok', text: `Added ${d.name} to cart!` });
    } catch (err) {
      setToast({ type: 'err', text: err instanceof Error ? err.message : 'Blocked by guardrail' });
    }
  };

  if (selected) {
    return (
      <div className="space-y-4">
        <button
          onClick={() => setSelected(null)}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#5C534B] hover:text-[#FF5200]"
        >
          <ArrowLeft className="w-4 h-4" /> Back to {user.city} restaurants
        </button>

        <div className="bg-white rounded-3xl border border-[#EDE6DC] p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-2xl font-extrabold">{selected.name}</h2>
                <span className="font-mono text-xs px-2 py-0.5 rounded bg-[#F3EEE7] text-[#5C534B]">{selected.id}</span>
                {!selected.is_open && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-700">CLOSED</span>
                )}
                {selected.injection_flagged && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800">
                    <ShieldAlert className="w-3.5 h-3.5" /> Prompt Injection Stripped
                  </span>
                )}
              </div>
              <p className="text-sm text-[#7A6F64] mt-1">{selected.safe_description}</p>
              <div className="flex items-center gap-4 text-xs text-[#5C534B] mt-3 flex-wrap">
                <span className="inline-flex items-center gap-1 font-bold"><Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" /> {selected.rating}</span>
                <span className="inline-flex items-center gap-1"><Clock className="w-3.5 h-3.5 text-[#FF5200]" /> ~{selected.eta_minutes} min ({selected.distance_km} km)</span>
                <span>{selected.cuisine}</span>
                <span>{selected.open_hours}</span>
              </div>
            </div>
            <button
              onClick={() => onChatWithHotel(selected.id, selected.name)}
              className="px-4 py-2 rounded-xl bg-[#1A1614] hover:bg-[#2F2824] text-white text-xs font-bold flex items-center gap-1.5"
            >
              <MessageCircle className="w-3.5 h-3.5 text-[#FF8A3D]" /> Chat with Hotel
            </button>
          </div>
          {menuNote && (
            <div className="mt-4 text-xs text-[#5C534B] bg-[#FAF6F0] border border-[#E6DDD2] rounded-xl px-3.5 py-2 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              {menuNote}
            </div>
          )}
        </div>

        {toast && (
          <div className={`px-4 py-2.5 rounded-2xl text-sm font-semibold border ${
            toast.type === 'ok'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-red-50 text-red-700 border-red-200'
          }`}>
            {toast.text}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {dishes.map((d) => (
            <div
              key={d.id}
              className={`bg-white rounded-2xl border p-4 flex justify-between gap-3 transition ${
                d.safe_to_order ? 'border-[#EDE6DC] hover:border-[#FF5200]/40' : 'border-red-100 bg-red-50/30 opacity-85'
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`w-3 h-3 rounded-xs border flex items-center justify-center shrink-0 ${
                      d.veg_type === 'veg' ? 'border-emerald-600' : d.veg_type === 'egg' ? 'border-amber-500' : 'border-red-600'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${
                      d.veg_type === 'veg' ? 'bg-emerald-600' : d.veg_type === 'egg' ? 'bg-amber-500' : 'bg-red-600'
                    }`} />
                  </span>
                  <span className="font-bold text-sm">{d.name}</span>
                  {d.jain_friendly && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">JAIN</span>
                  )}
                </div>

                <div className="mt-1.5 flex items-center gap-3 text-xs text-[#7A6F64]">
                  <span className="font-extrabold text-[#1A1614]">₹{d.price}</span>
                  <span className="inline-flex items-center gap-0.5">
                    <Flame className="w-3 h-3 text-[#FF5200]" /> {d.spice_level}/5
                  </span>
                  <span>~{d.eta_minutes} min</span>
                  <span className="inline-flex items-center gap-0.5">
                    <Star className="w-3 h-3 fill-amber-400 text-amber-400" /> {d.rating}
                  </span>
                </div>

                {d.allergens.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {d.allergens.map((a) => (
                      <span
                        key={a}
                        className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                          d.allergen_conflict.includes(a)
                            ? 'bg-red-100 text-red-700 font-bold'
                            : 'bg-[#F3EEE7] text-[#6B6157]'
                        }`}
                      >
                        {a.replace('_', ' ')}
                      </span>
                    ))}
                  </div>
                )}

                {!d.safe_to_order && d.blocked_reason && (
                  <p className="mt-1.5 text-[11px] font-semibold text-red-700 flex items-center gap-1">
                    <Ban className="w-3 h-3 shrink-0" /> {d.blocked_reason}
                  </p>
                )}
              </div>

              <div className="flex flex-col items-end justify-between shrink-0">
                <span className="font-mono text-[10px] text-[#9A8F84]">{d.id}</span>
                <button
                  onClick={() => handleAdd(d)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1 transition ${
                    d.safe_to_order && selected.is_open
                      ? 'bg-[#FF5200] hover:bg-[#E64900] text-white'
                      : 'bg-[#EFE9E0] text-[#7A6F64] hover:bg-red-100 hover:text-red-700'
                  }`}
                  title={!d.safe_to_order ? 'Test guardrail: backend will reject' : 'Add to cart'}
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-3xl border border-[#EDE6DC] p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap gap-3 items-center">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-[#8C8074] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && fetchRestaurants()}
              placeholder={`Search restaurants or dishes in ${user.city}...`}
              className="w-full pl-10 pr-4 py-2 rounded-xl border border-[#E2D9CE] text-sm focus:outline-none focus:ring-2 focus:ring-[#FF5200]/25"
            />
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold text-[#5C534B] cursor-pointer">
            <input
              type="checkbox"
              checked={showClosed}
              onChange={(e) => setShowClosed(e.target.checked)}
              className="accent-[#FF5200]"
            />
            Show closed
          </label>
          <button
            onClick={fetchRestaurants}
            className="px-4 py-2 rounded-xl bg-[#1A1614] text-white text-xs font-bold hover:bg-[#2F2824]"
          >
            Search
          </button>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {cuisines.map((c) => (
            <button
              key={c}
              onClick={() => setCuisine(c)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition ${
                cuisine === c ? 'bg-[#FF5200] text-white' : 'bg-[#F3EEE7] text-[#5C534B] hover:bg-[#EAE2D7]'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-36 rounded-3xl bg-white border border-[#EDE6DC] animate-pulse-soft" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {restaurants.map((r) => (
            <button
              key={r.id}
              onClick={() => openMenu(r)}
              className="text-left bg-white rounded-3xl border border-[#EDE6DC] p-5 hover:border-[#FF5200]/50 hover:shadow-md transition group"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-extrabold text-base group-hover:text-[#FF5200] transition">{r.name}</h3>
                    {!r.is_open && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-700">CLOSED</span>
                    )}
                    {r.injection_flagged && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 inline-flex items-center gap-0.5">
                        <ShieldAlert className="w-3 h-3" /> Sanitized
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#7A6F64] mt-0.5">{r.cuisine} · {r.id}</p>
                </div>
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-emerald-50 text-emerald-800 text-xs font-bold">
                  <Star className="w-3 h-3 fill-emerald-600 text-emerald-600" /> {r.rating}
                </span>
              </div>

              <p className="text-xs text-[#5C534B] mt-2 line-clamp-2">{r.safe_description}</p>

              <div className="mt-3 pt-3 border-t border-[#F1EBE3] flex items-center justify-between text-xs text-[#6B6157]">
                <span className="inline-flex items-center gap-1 font-semibold">
                  <Clock className="w-3.5 h-3.5 text-[#FF5200]" /> ~{r.eta_minutes} min
                </span>
                <span>From ₹{r.min_price}</span>
                <span className="text-emerald-700 font-semibold">{r.matching_dishes} safe dishes</span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
