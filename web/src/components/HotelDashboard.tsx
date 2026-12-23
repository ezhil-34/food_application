import React, { useEffect, useRef, useState } from 'react';
import {
  Store,
  LogOut,
  Power,
  Package,
  MessageCircle,
  UtensilsCrossed,
  Send,
  Plus,
  Star,
  IndianRupee,
  Clock,
  CheckCircle2,
} from 'lucide-react';
import { api } from '../api';
import type {
  Dish,
  HotelChatMessage,
  HotelChatThread,
  Order,
  OrderStatus,
  Restaurant,
  User,
  VegType,
} from '../types';

interface HotelDashboardProps {
  user: User;
  token: string;
  onLogout: () => void;
}

const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: 'ACCEPTED',
  ACCEPTED: 'PREPARING',
  PREPARING: 'OUT_FOR_DELIVERY',
  OUT_FOR_DELIVERY: 'DELIVERED',
};

export function HotelDashboard({ user, token, onLogout }: HotelDashboardProps) {
  const [tab, setTab] = useState<'orders' | 'chats' | 'menu'>('orders');
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [threads, setThreads] = useState<HotelChatThread[]>([]);
  const [stats, setStats] = useState({ total_orders: 0, active_orders: 0, revenue: 0, rating: 4.5 });
  const [loading, setLoading] = useState(true);

  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [selectedUserName, setSelectedUserName] = useState('Customer');
  const [chatMessages, setChatMessages] = useState<HotelChatMessage[]>([]);
  const [replyText, setReplyText] = useState('');
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Add Dish Form
  const [dishName, setDishName] = useState('');
  const [dishPrice, setDishPrice] = useState(220);
  const [dishVeg, setDishVeg] = useState<VegType>('veg');
  const [dishJain, setDishJain] = useState(false);
  const [dishSpice, setDishSpice] = useState(2);
  const [dishPrep, setDishPrep] = useState(15);
  const [dishAllergens, setDishAllergens] = useState('');
  const [addingDish, setAddingDish] = useState(false);

  const loadDashboard = async () => {
    setLoading(true);
    try {
      const data = await api.getHotelDashboard();
      setRestaurant(data.restaurant);
      setDishes(data.dishes);
      setOrders(data.orders);
      setThreads(data.chats);
      setStats(data.stats);
      if (!selectedUserId && data.chats.length > 0 && data.chats[0].user_id) {
        setSelectedUserId(data.chats[0].user_id);
        setSelectedUserName(data.chats[0].user_name || 'Customer');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, []);

  useEffect(() => {
    if (!restaurant || !selectedUserId) return;
    api.getHotelChatMessages(restaurant.id, selectedUserId).then((res) => {
      setChatMessages(res.messages);
    });
  }, [restaurant?.id, selectedUserId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages]);

  // Real-time SSE for incoming orders & customer chats
  useEffect(() => {
    const orderEs = new EventSource(`/api/orders/stream?token=${encodeURIComponent(token)}`);
    orderEs.addEventListener('order_update', (evt) => {
      try {
        const updated = JSON.parse((evt as MessageEvent).data) as Order;
        setOrders((prev) => {
          const exists = prev.some((o) => o.id === updated.id);
          return exists ? prev.map((o) => (o.id === updated.id ? { ...o, ...updated } : o)) : [updated, ...prev];
        });
      } catch {
        // ignore
      }
    });

    const chatEs = new EventSource(`/api/hotel-chat/stream?token=${encodeURIComponent(token)}`);
    chatEs.addEventListener('hotel_message', (evt) => {
      try {
        const msg = JSON.parse((evt as MessageEvent).data) as HotelChatMessage;
        setThreads((prev) => {
          const existing = prev.find((t) => t.user_id === msg.user_id);
          if (existing) {
            return [
              { ...existing, last_message: msg.text, last_sender_role: msg.sender_role, updated_at: msg.created_at, message_count: existing.message_count + 1 },
              ...prev.filter((t) => t.user_id !== msg.user_id),
            ];
          }
          return [
            { user_id: msg.user_id, user_name: msg.user_name, restaurant_id: msg.restaurant_id, last_message: msg.text, last_sender_role: msg.sender_role, updated_at: msg.created_at, message_count: 1 },
            ...prev,
          ];
        });
        if (msg.user_id === selectedUserId) {
          setChatMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
        }
      } catch {
        // ignore
      }
    });

    return () => {
      orderEs.close();
      chatEs.close();
    };
  }, [token, selectedUserId]);

  const toggleOpen = async () => {
    if (!restaurant) return;
    const res = await api.setHotelStatus(!restaurant.is_open);
    setRestaurant((prev) => (prev ? { ...prev, is_open: res.restaurant.is_open } : prev));
  };

  const advanceOrder = async (orderId: string, nextStatus: OrderStatus) => {
    const res = await api.updateHotelOrderStatus(orderId, nextStatus);
    setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
  };

  const sendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurant || !selectedUserId || !replyText.trim()) return;
    const text = replyText.trim();
    setReplyText('');
    await api.sendHotelChatMessage(restaurant.id, text, selectedUserId, selectedUserName);
  };

  const handleAddDish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dishName.trim()) return;
    setAddingDish(true);
    try {
      const res = await api.addHotelDish({
        name: dishName,
        price: Number(dishPrice),
        veg_type: dishVeg,
        jain_friendly: dishJain,
        spice_level: Number(dishSpice),
        prep_minutes: Number(dishPrep),
        allergens: dishAllergens.split(',').map((s) => s.trim()).filter(Boolean),
      });
      setDishes((prev) => [{ ...res.dish, diet_allowed: true, allergen_conflict: [], safe_to_order: true, blocked_reason: null }, ...prev]);
      setDishName('');
      setDishAllergens('');
    } finally {
      setAddingDish(false);
    }
  };

  if (loading || !restaurant) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF8F5] text-sm font-bold text-[#5C534B]">
        Loading Hotel Partner Dashboard...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF8F5] flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-[#1A1614] text-white border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 lg:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-2xl bg-[#FF5200] flex items-center justify-center">
              <Store className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="font-extrabold text-sm leading-tight">
                {restaurant.name} <span className="text-[#FFB28A] font-mono text-xs ml-1">{restaurant.id}</span>
              </div>
              <div className="text-[11px] text-white/65">{restaurant.city} · {user.name}</div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={toggleOpen}
              className={`px-3.5 py-1.5 rounded-full text-xs font-extrabold flex items-center gap-1.5 transition ${
                restaurant.is_open
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'bg-red-500/20 text-red-300 border border-red-500/40'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              {restaurant.is_open ? 'OPEN · Taking Orders' : 'CLOSED'}
            </button>
            <button
              onClick={onLogout}
              className="p-2 rounded-xl hover:bg-white/10 text-white/80 hover:text-white transition"
              title="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-4 lg:px-6 py-6 space-y-6 flex-1">
        {/* KPI Row */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-3xl border border-[#EDE6DC] p-5">
            <div className="text-xs font-semibold text-[#7A6F64] flex items-center gap-1.5"><Package className="w-3.5 h-3.5 text-[#FF5200]" /> Total Orders</div>
            <div className="text-2xl font-extrabold mt-1">{orders.length}</div>
          </div>
          <div className="bg-white rounded-3xl border border-[#EDE6DC] p-5">
            <div className="text-xs font-semibold text-[#7A6F64] flex items-center gap-1.5"><Clock className="w-3.5 h-3.5 text-amber-500" /> Active Orders</div>
            <div className="text-2xl font-extrabold mt-1">{orders.filter((o) => !['DELIVERED', 'CANCELLED'].includes(o.status)).length}</div>
          </div>
          <div className="bg-white rounded-3xl border border-[#EDE6DC] p-5">
            <div className="text-xs font-semibold text-[#7A6F64] flex items-center gap-1.5"><IndianRupee className="w-3.5 h-3.5 text-emerald-600" /> Revenue</div>
            <div className="text-2xl font-extrabold mt-1">₹{stats.revenue}</div>
          </div>
          <div className="bg-white rounded-3xl border border-[#EDE6DC] p-5">
            <div className="text-xs font-semibold text-[#7A6F64] flex items-center gap-1.5"><Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" /> Rating</div>
            <div className="text-2xl font-extrabold mt-1">{restaurant.rating}</div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex gap-2">
          {([
            { id: 'orders', label: `Live Orders (${orders.length})`, icon: Package },
            { id: 'chats', label: `Customer Chats (${threads.length})`, icon: MessageCircle },
            { id: 'menu', label: `Menu (${dishes.length})`, icon: UtensilsCrossed },
          ] as const).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-4 py-2 rounded-2xl text-xs font-extrabold flex items-center gap-1.5 transition border ${
                tab === id
                  ? 'bg-[#1A1614] text-white border-[#1A1614]'
                  : 'bg-white text-[#5C534B] border-[#EDE6DC] hover:border-[#FF5200]/40'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>

        {/* Orders Queue */}
        {tab === 'orders' && (
          <div className="space-y-3">
            {orders.length === 0 ? (
              <div className="bg-white rounded-3xl border border-[#EDE6DC] p-12 text-center text-sm text-[#7A6F64]">
                No orders yet for {restaurant.name}. Orders placed by customers will appear here live!
              </div>
            ) : (
              orders.map((o) => {
                const next = NEXT_STATUS[o.status];
                return (
                  <div key={o.id} className="bg-white rounded-3xl border border-[#EDE6DC] p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-extrabold text-sm">{o.id}</span>
                        <span className="text-xs font-semibold text-[#6B6157]">· {o.user_name || 'Customer'}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          o.status === 'DELIVERED' ? 'bg-emerald-100 text-emerald-800'
                            : o.status === 'CANCELLED' ? 'bg-red-100 text-red-700'
                            : 'bg-[#FFE3D5] text-[#C93B00]'
                        }`}>{o.status}</span>
                      </div>
                      <p className="text-xs text-[#4A4139]">
                        {o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                      </p>
                      <p className="text-xs font-bold">₹{o.total} · {o.delivery_address}</p>
                    </div>

                    <div className="flex items-center gap-2">
                      {o.user_id && (
                        <button
                          onClick={() => {
                            setSelectedUserId(o.user_id!);
                            setSelectedUserName(o.user_name || 'Customer');
                            setTab('chats');
                          }}
                          className="px-3 py-2 rounded-xl border border-[#E2D9CE] text-xs font-bold hover:bg-[#FAF6F0] flex items-center gap-1"
                        >
                          <MessageCircle className="w-3.5 h-3.5 text-[#FF5200]" /> Chat
                        </button>
                      )}
                      {next && (
                        <button
                          onClick={() => advanceOrder(o.id, next)}
                          className="px-4 py-2 rounded-xl bg-[#FF5200] hover:bg-[#E64900] text-white text-xs font-bold flex items-center gap-1 transition"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Mark {next.replace('_', ' ')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Customer Chats */}
        {tab === 'chats' && (
          <div className="bg-white rounded-3xl border border-[#EDE6DC] overflow-hidden grid grid-cols-1 md:grid-cols-3 h-[540px]">
            <div className="border-r border-[#EDE6DC] overflow-y-auto bg-[#FAF8F5]">
              <div className="px-4 py-3 border-b border-[#EDE6DC] font-extrabold text-xs text-[#5C534B]">
                Customer Threads
              </div>
              {threads.length === 0 ? (
                <div className="p-6 text-xs text-[#8C8074]">No customer messages yet.</div>
              ) : (
                threads.map((t) => (
                  <button
                    key={t.user_id}
                    onClick={() => {
                      setSelectedUserId(t.user_id || null);
                      setSelectedUserName(t.user_name || 'Customer');
                    }}
                    className={`w-full text-left px-4 py-3 border-b border-[#EFE9E0] transition ${
                      selectedUserId === t.user_id ? 'bg-white border-l-4 border-l-[#FF5200]' : 'hover:bg-white/60'
                    }`}
                  >
                    <div className="font-bold text-xs">{t.user_name || 'Customer'}</div>
                    <div className="text-[11px] text-[#7A6F64] truncate mt-0.5">{t.last_message}</div>
                  </button>
                ))
              )}
            </div>

            <div className="md:col-span-2 flex flex-col">
              <div className="px-5 py-3 border-b border-[#EDE6DC] font-bold text-sm flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-[#FF5200]" />
                {selectedUserId ? `Chat with ${selectedUserName}` : 'Select a customer thread'}
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-[#FAF8F5]">
                {chatMessages.map((m) => (
                  <div key={m.id} className={`flex ${m.sender_role === 'hotel' ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[78%] rounded-2xl px-3.5 py-2 text-xs ${
                      m.sender_role === 'hotel'
                        ? 'bg-[#1A1614] text-white rounded-br-sm'
                        : 'bg-white border border-[#EDE6DC] text-[#1A1614] rounded-bl-sm'
                    }`}>
                      <div>{m.text}</div>
                      <div className="text-[9px] opacity-60 mt-1">
                        {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    </div>
                  </div>
                ))}
                <div ref={chatEndRef} />
              </div>
              <form onSubmit={sendReply} className="p-3 border-t border-[#EDE6DC] flex gap-2 bg-white">
                <input
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  disabled={!selectedUserId}
                  placeholder="Reply to customer..."
                  className="flex-1 px-3.5 py-2 rounded-xl border border-[#E2D9CE] text-sm focus:outline-none focus:ring-2 focus:ring-[#FF5200]/25"
                />
                <button
                  type="submit"
                  disabled={!selectedUserId || !replyText.trim()}
                  className="px-4 py-2 rounded-xl bg-[#FF5200] text-white font-bold text-xs disabled:opacity-50 flex items-center gap-1"
                >
                  <Send className="w-3.5 h-3.5" /> Send
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Menu Manager */}
        {tab === 'menu' && (
          <div className="space-y-5">
            <form onSubmit={handleAddDish} className="bg-white rounded-3xl border border-[#EDE6DC] p-5 space-y-3">
              <div className="font-extrabold text-sm flex items-center gap-2"><Plus className="w-4 h-4 text-[#FF5200]" /> Add New Dish</div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <input required value={dishName} onChange={(e) => setDishName(e.target.value)} placeholder="Dish name" className="px-3 py-2 rounded-xl border border-[#E2D9CE] text-sm" />
                <input required type="number" value={dishPrice} onChange={(e) => setDishPrice(Number(e.target.value))} placeholder="Price ₹" className="px-3 py-2 rounded-xl border border-[#E2D9CE] text-sm" />
                <select value={dishVeg} onChange={(e) => setDishVeg(e.target.value as VegType)} className="px-3 py-2 rounded-xl border border-[#E2D9CE] text-sm bg-white">
                  <option value="veg">Veg</option>
                  <option value="egg">Egg</option>
                  <option value="nonveg">Non-Veg</option>
                </select>
                <input value={dishAllergens} onChange={(e) => setDishAllergens(e.target.value)} placeholder="Allergens (e.g. dairy, peanut)" className="px-3 py-2 rounded-xl border border-[#E2D9CE] text-sm" />
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <label className="flex items-center gap-1.5 font-semibold"><input type="checkbox" checked={dishJain} onChange={(e) => setDishJain(e.target.checked)} /> Jain-friendly</label>
                <label className="flex items-center gap-1.5 font-semibold">Spice: <input type="number" min={1} max={5} value={dishSpice} onChange={(e) => setDishSpice(Number(e.target.value))} className="w-12 px-2 py-1 border rounded-lg" /></label>
                <label className="flex items-center gap-1.5 font-semibold">Prep (min): <input type="number" min={5} max={90} value={dishPrep} onChange={(e) => setDishPrep(Number(e.target.value))} className="w-14 px-2 py-1 border rounded-lg" /></label>
                <button type="submit" disabled={addingDish} className="ml-auto px-4 py-2 rounded-xl bg-[#1A1614] text-white font-bold text-xs">
                  {addingDish ? 'Adding...' : 'Add Dish to Menu'}
                </button>
              </div>
            </form>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {dishes.map((d) => (
                <div key={d.id} className="bg-white rounded-2xl border border-[#EDE6DC] p-4">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm">{d.name}</span>
                    <span className="font-extrabold text-sm text-[#FF5200]">₹{d.price}</span>
                  </div>
                  <div className="text-xs text-[#7A6F64] mt-1">
                    {d.veg_type} {d.jain_friendly ? '· Jain' : ''} · Spice {d.spice_level}/5 · {d.prep_minutes}m
                  </div>
                  {d.allergens.length > 0 && (
                    <div className="text-[10px] text-amber-800 mt-1">Allergens: {d.allergens.join(', ')}</div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
