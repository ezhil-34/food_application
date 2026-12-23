import React, { useEffect, useState } from 'react';
import { Users, Copy, Check, Plus, Minus, ShoppingBag, Sparkles, ArrowLeft } from 'lucide-react';
import { api } from '../api';
import type { Cart, Dish, GroupOrder, Restaurant } from '../types';

interface GroupOrderHostViewProps {
  city: string;
  onCartChange: (cart: Cart) => void;
  onGoToChat?: (msg: string) => void;
}

export function GroupOrderHostView({ city, onCartChange }: GroupOrderHostViewProps) {
  const [groups, setGroups] = useState<GroupOrder[]>([]);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selectedRestId, setSelectedRestId] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const load = async () => {
    const [gRes, rRes] = await Promise.all([
      api.getGroups(),
      api.getRestaurants({ city, open_only: true, limit: 30 }),
    ]);
    setGroups(gRes.groups);
    setRestaurants(rRes.restaurants);
    if (!selectedRestId && rRes.restaurants.length > 0) {
      setSelectedRestId(rRes.restaurants[0].id);
    }
  };

  useEffect(() => {
    load();
  }, [city]);

  const handleCreate = async () => {
    if (!selectedRestId) return;
    setBusy(true);
    setStatusMsg('');
    try {
      const res = await api.createGroup(selectedRestId);
      setGroups((prev) => [res.group, ...prev]);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to create group');
    } finally {
      setBusy(false);
    }
  };

  const copyLink = (groupId: string) => {
    const link = `${window.location.origin}/?group=${groupId}`;
    navigator.clipboard.writeText(link);
    setCopiedId(groupId);
    setTimeout(() => setCopiedId(''), 1800);
  };

  const handleCheckout = async (groupId: string) => {
    setBusy(true);
    setStatusMsg('');
    try {
      const res = await api.checkoutGroup(groupId);
      onCartChange(res.preview.cart);
      const skippedNote = res.skipped.length
        ? ` (Skipped ${res.skipped.length} item(s) due to your diet/allergen profile.)`
        : '';
      setStatusMsg(`✅ Merged into your Live Cart with confirmation ${res.preview.confirmation_id}!${skippedNote}`);
      load();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Checkout failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-3xl border border-[#EDE6DC] p-6 shadow-sm space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-[#FFF0E8] text-[#FF5200]">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-extrabold">Group Orders</h2>
            <p className="text-xs text-[#7A6F64]">Share a link with friends — they add dishes live without signing in, and you check out once!</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <select
            value={selectedRestId}
            onChange={(e) => setSelectedRestId(e.target.value)}
            className="flex-1 min-w-[200px] px-3.5 py-2.5 rounded-xl border border-[#E2D9CE] text-sm bg-white"
          >
            {restaurants.map((r) => (
              <option key={r.id} value={r.id}>{r.name} ({r.cuisine} · ~{r.eta_minutes}m)</option>
            ))}
          </select>
          <button
            onClick={handleCreate}
            disabled={busy || !selectedRestId}
            className="px-5 py-2.5 rounded-xl bg-[#FF5200] hover:bg-[#E64900] text-white text-xs font-extrabold transition"
          >
            + Create Group Link
          </button>
        </div>

        {statusMsg && (
          <div className="text-xs font-semibold bg-[#FFF6F0] border border-[#FFD1BA] text-[#B03900] px-4 py-2.5 rounded-xl">
            {statusMsg}
          </div>
        )}
      </div>

      {groups.length === 0 ? (
        <div className="bg-white rounded-3xl border border-[#EDE6DC] p-10 text-center text-xs text-[#8C8074]">
          No group orders yet. Create one above and share the link with your friends!
        </div>
      ) : (
        groups.map((g) => {
          const link = `${window.location.origin}/?group=${g.id}`;
          return (
            <div key={g.id} className="bg-white rounded-3xl border border-[#EDE6DC] p-5 shadow-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-base">{g.restaurant_name}</span>
                    <span className="font-mono text-xs px-2 py-0.5 rounded bg-[#F3EEE7]">{g.id}</span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      g.status === 'OPEN' ? 'bg-emerald-100 text-emerald-800' : 'bg-[#EDE6DC] text-[#5C534B]'
                    }`}>{g.status}</span>
                  </div>
                  <p className="text-xs text-[#7A6F64] mt-0.5">
                    {g.participants.length} participant(s): {g.participants.map((p) => p.name).join(', ')}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => copyLink(g.id)}
                    className="px-3 py-1.5 rounded-xl border border-[#E2D9CE] text-xs font-bold flex items-center gap-1 hover:bg-[#FAF6F0]"
                  >
                    {copiedId === g.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-[#FF5200]" />}
                    {copiedId === g.id ? 'Copied!' : 'Copy Share Link'}
                  </button>
                  <a
                    href={link}
                    className="px-3 py-1.5 rounded-xl bg-[#FAF4ED] text-[#3E352E] text-xs font-bold hover:bg-[#FFE8DC]"
                  >
                    Open View
                  </a>
                </div>
              </div>

              {g.items.length > 0 && (
                <div className="bg-[#FAF8F5] rounded-2xl p-3 border border-[#EFE9E0] space-y-1.5">
                  {g.items.map((item) => (
                    <div key={item.id} className="flex justify-between text-xs">
                      <span><strong>{item.added_by}</strong>: {item.quantity}× {item.name}</span>
                      <span className="font-bold">₹{item.unit_price * item.quantity}</span>
                    </div>
                  ))}
                  <div className="border-t border-dashed border-[#DFD6CA] pt-1.5 flex justify-between font-extrabold text-xs">
                    <span>Group Subtotal</span>
                    <span>₹{g.subtotal}</span>
                  </div>
                </div>
              )}

              {g.status === 'OPEN' && g.items.length > 0 && (
                <button
                  onClick={() => handleCheckout(g.id)}
                  disabled={busy}
                  className="w-full py-2.5 rounded-xl bg-[#1A1614] hover:bg-[#2F2824] text-white text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <ShoppingBag className="w-3.5 h-3.5" /> Merge Into My Cart & Preview Order (₹{g.subtotal}+)
                </button>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}

// Public view opened when a friend visits /?group=GRP_XXXXXX
export function GroupOrderGuestView({ groupId }: { groupId: string }) {
  const [group, setGroup] = useState<GroupOrder | null>(null);
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [friendName, setFriendName] = useState(() => localStorage.getItem('twiggy_friend_name') || '');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.getGroupPublic(groupId)
      .then((res) => {
        setGroup(res.group);
        setRestaurant(res.restaurant);
        setDishes(res.dishes);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Group not found'))
      .finally(() => setLoading(false));

    const es = new EventSource(`/api/groups/${encodeURIComponent(groupId)}/stream`);
    es.addEventListener('group_update', (evt) => {
      try {
        setGroup(JSON.parse((evt as MessageEvent).data) as GroupOrder);
      } catch {
        // ignore
      }
    });
    return () => es.close();
  }, [groupId]);

  const addItem = async (dish: Dish) => {
    const name = friendName.trim() || 'Friend';
    localStorage.setItem('twiggy_friend_name', name);
    const res = await api.addGroupItem(groupId, dish.id, 1, name);
    setGroup(res.group);
  };

  const updateQty = async (itemId: string, qty: number) => {
    const res = await api.updateGroupItemQty(groupId, itemId, qty);
    setGroup(res.group);
  };

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center bg-[#FAF8F5] text-sm font-bold">Loading shared group order...</div>;
  }

  if (error || !group || !restaurant) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#FAF8F5] p-6 text-center">
        <p className="font-extrabold text-lg text-red-700">{error || 'Group order not found'}</p>
        <a href="/" className="mt-4 px-4 py-2 rounded-xl bg-[#FF5200] text-white text-sm font-bold">Go to Twiggy Genie</a>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF8F5] pb-12">
      <header className="bg-[#FF5200] text-white px-4 py-4 shadow-md">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5" />
            <div>
              <div className="font-extrabold text-base">{group.host_name}'s Group Order · {restaurant.name}</div>
              <div className="text-xs text-white/85">Group ID: {group.id} · {group.city} · Live Sync</div>
            </div>
          </div>
          <a href="/" className="text-xs font-bold bg-white/20 hover:bg-white/30 px-3 py-1.5 rounded-xl flex items-center gap-1">
            <ArrowLeft className="w-3.5 h-3.5" /> App
          </a>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-6 grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 space-y-4">
          <div className="bg-white rounded-3xl border border-[#EDE6DC] p-4 flex flex-wrap items-center gap-3">
            <Sparkles className="w-4 h-4 text-[#FF5200]" />
            <span className="text-xs font-bold">Your name:</span>
            <input
              value={friendName}
              onChange={(e) => setFriendName(e.target.value)}
              placeholder="Enter your name (e.g. Rohan)"
              className="flex-1 min-w-[160px] px-3 py-2 rounded-xl border border-[#E2D9CE] text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {dishes.map((d) => (
              <div key={d.id} className="bg-white rounded-2xl border border-[#EDE6DC] p-4 flex justify-between gap-3">
                <div>
                  <div className="font-bold text-sm">{d.name}</div>
                  <div className="text-xs text-[#7A6F64] mt-0.5">
                    ₹{d.price} · {d.veg_type} · Spice {d.spice_level}/5
                  </div>
                </div>
                <button
                  onClick={() => addItem(d)}
                  disabled={group.status !== 'OPEN'}
                  className="px-3 py-1.5 h-fit rounded-xl bg-[#FF5200] hover:bg-[#E64900] text-white text-xs font-bold disabled:opacity-40"
                >
                  + Add
                </button>
              </div>
            ))}
          </div>
        </div>

        <aside className="bg-white rounded-3xl border border-[#EDE6DC] p-5 h-fit sticky top-6 shadow-sm space-y-3">
          <div className="font-extrabold text-sm flex items-center justify-between">
            <span>Shared Cart</span>
            <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">{group.status}</span>
          </div>
          {group.items.length === 0 ? (
            <p className="text-xs text-[#8C8074] py-4">No items added yet. Pick something from the menu!</p>
          ) : (
            <div className="space-y-2">
              {group.items.map((item) => (
                <div key={item.id} className="bg-[#FAF8F5] rounded-xl p-2.5 text-xs flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold">{item.name}</div>
                    <div className="text-[10px] text-[#7A6F64]">Added by {item.added_by}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button onClick={() => updateQty(item.id, item.quantity - 1)} className="p-1 bg-white border rounded"><Minus className="w-3 h-3" /></button>
                    <span className="font-bold">{item.quantity}</span>
                    <button onClick={() => updateQty(item.id, item.quantity + 1)} className="p-1 bg-white border rounded"><Plus className="w-3 h-3" /></button>
                  </div>
                </div>
              ))}
              <div className="border-t border-dashed border-[#DFD6CA] pt-2 flex justify-between font-extrabold text-sm">
                <span>Subtotal</span>
                <span>₹{group.subtotal}</span>
              </div>
            </div>
          )}
        </aside>
      </main>
    </div>
  );
}
