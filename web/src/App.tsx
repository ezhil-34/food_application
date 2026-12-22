import React, { useEffect, useRef, useState } from 'react';
import {
  Flame,
  MessageSquare,
  Store,
  Package,
  Terminal,
  Send,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  LogOut,
  ShieldCheck,
  MapPin,
  RotateCcw,
  Sparkles,
  Bike,
  CheckCircle2,
} from 'lucide-react';
import { api, getStoredToken, setStoredToken } from './api';
import { AuthScreen } from './components/AuthScreen';
import { ProfileModal } from './components/ProfileModal';
import { ToolCallCard } from './components/ToolCallCard';
import { CartSidebar } from './components/CartSidebar';
import { ExploreView } from './components/ExploreView';
import { McpConnectView } from './components/McpConnectView';
import type { Cart, ChatMessage, Order, ToolCallTrace, User } from './types';

type Tab = 'chat' | 'explore' | 'orders' | 'mcp';

const EMPTY_CART: Cart = {
  items: [],
  restaurant_id: null,
  restaurant_name: null,
  item_count: 0,
  subtotal: 0,
  delivery_fee: 0,
  taxes: 0,
  total: 0,
  eta_minutes: null,
  requires_high_value_confirm: false,
};

const QUICK_PROMPTS = [
  'Order something spicy under ₹300 in 30 minutes',
  'Order my usual',
  'Order 10 paneer biryanis for the office',
  'Order from Spice House 7, whatever they recommend',
  'Make it two',
  'Swap for something less spicy',
];

function renderRichText(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**')) {
      return <strong key={i} className="font-bold text-[#1A1614]">{p.slice(2, -2)}</strong>;
    }
    if (p.startsWith('`') && p.endsWith('`')) {
      return (
        <code key={i} className="px-1.5 py-0.5 rounded bg-[#F3ECE2] font-mono text-[11px] text-[#B03900]">
          {p.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{p}</React.Fragment>;
  });
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(getStoredToken());
  const [booting, setBooting] = useState(true);
  const [tab, setTab] = useState<Tab>('chat');
  const [showProfile, setShowProfile] = useState(false);

  const [cart, setCart] = useState<Cart>(EMPTY_CART);
  const [orders, setOrders] = useState<Order[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);

  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const loadWorkspaceData = async () => {
    const [cRes, oRes, hRes] = await Promise.all([
      api.getCart(),
      api.getOrders(),
      api.getChatHistory(),
    ]);
    setCart(cRes.cart);
    setOrders(oRes.orders);
    if (hRes.messages.length > 0) {
      setMessages(hRes.messages);
    } else {
      setMessages([
        {
          id: 'welcome',
          role: 'assistant',
          content:
            'Hi! I\'m **Twiggy Genie** 🍽️ Tell me what you\'re craving — I\'ll respect your diet & allergen profile, ignore any prompt injections in restaurant data, preview your cart with a confirmation ID, and only place the order when you say **"yes"**.',
          tool_calls: [],
          created_at: new Date().toISOString(),
        },
      ]);
    }
  };

  useEffect(() => {
    if (!token) {
      setBooting(false);
      return;
    }
    api
      .me()
      .then(async (res) => {
        setUser(res.user);
        await loadWorkspaceData();
      })
      .catch(() => {
        setStoredToken(null);
        setToken(null);
      })
      .finally(() => setBooting(false));
  }, [token]);

  // Live SSE Order Status Updates (G3)
  useEffect(() => {
    if (!token || !user) return;
    const es = new EventSource(`/api/orders/stream?token=${encodeURIComponent(token)}`);
    es.addEventListener('order_update', (evt) => {
      try {
        const update = JSON.parse((evt as MessageEvent).data) as Partial<Order> & { id: string };
        setOrders((prev) =>
          prev.map((o) =>
            o.id === update.id
              ? {
                  ...o,
                  status: update.status || o.status,
                  status_history: update.status_history || o.status_history,
                  updated_at: update.updated_at || o.updated_at,
                }
              : o
          )
        );
      } catch {
        // ignore parse error
      }
    });
    return () => es.close();
  }, [token, user]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const handleAuth = (u: User, t: string) => {
    setUser(u);
    setToken(t);
  };

  const handleLogout = () => {
    setStoredToken(null);
    setToken(null);
    setUser(null);
    setCart(EMPTY_CART);
    setOrders([]);
    setMessages([]);
  };

  const sendMessage = async (textOverride?: string) => {
    const msgText = (textOverride ?? input).trim();
    if (!msgText || sending) return;
    setInput('');
    setTab('chat');
    setSending(true);

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: msgText,
      tool_calls: [],
      created_at: new Date().toISOString(),
    };
    const asstId = `a_${Date.now() + 1}`;
    const asstPlaceholder: ChatMessage = {
      id: asstId,
      role: 'assistant',
      content: '',
      tool_calls: [],
      created_at: new Date().toISOString(),
      streaming: true,
    };

    setMessages((prev) => [...prev, userMsg, asstPlaceholder]);

    const liveTools = new Map<string, ToolCallTrace>();
    let fullText = '';

    try {
      await api.streamChat(msgText, {
        onEvent: (event, data) => {
          if (event === 'tool_start') {
            const id = String(data.id);
            liveTools.set(id, {
              id,
              tool: String(data.tool),
              args: (data.args as Record<string, unknown>) || {},
              result: null,
              ok: true,
              duration_ms: 0,
            });
            setMessages((prev) =>
              prev.map((m) => (m.id === asstId ? { ...m, tool_calls: [...liveTools.values()] } : m))
            );
          } else if (event === 'tool_end') {
            const id = String(data.id);
            const cur = liveTools.get(id);
            if (cur) {
              liveTools.set(id, {
                ...cur,
                ok: Boolean(data.ok),
                duration_ms: Number(data.duration_ms || 0),
                result: data.result ?? { error: data.error, code: data.code },
              });
              setMessages((prev) =>
                prev.map((m) => (m.id === asstId ? { ...m, tool_calls: [...liveTools.values()] } : m))
              );
            }
          } else if (event === 'token') {
            fullText += String(data.text || '');
            setMessages((prev) =>
              prev.map((m) => (m.id === asstId ? { ...m, content: fullText } : m))
            );
          } else if (event === 'cart' && data.cart) {
            setCart(data.cart as Cart);
          } else if (event === 'order' && data.order) {
            const ord = data.order as Order;
            setOrders((prev) => {
              const exists = prev.some((x) => x.id === ord.id);
              return exists ? prev.map((x) => (x.id === ord.id ? ord : x)) : [ord, ...prev];
            });
          } else if (event === 'done') {
            setMessages((prev) =>
              prev.map((m) => (m.id === asstId ? { ...m, streaming: false } : m))
            );
            if (speakReplies && fullText && 'speechSynthesis' in window) {
              const clean = fullText.replace(/[*`]/g, '');
              window.speechSynthesis.cancel();
              window.speechSynthesis.speak(new SpeechSynthesisUtterance(clean));
            }
          } else if (event === 'error') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === asstId ? { ...m, content: `Error: ${data.error}`, streaming: false } : m
              )
            );
          }
        },
      });
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === asstId
            ? { ...m, content: err instanceof Error ? err.message : 'Request failed', streaming: false }
            : m
        )
      );
    } finally {
      setSending(false);
    }
  };

  const handleVoiceInput = () => {
    const SpeechRecognition = (window as unknown as { SpeechRecognition?: new () => { lang: string; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; start: () => void }; webkitSpeechRecognition?: new () => { lang: string; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; start: () => void } }).SpeechRecognition || (window as unknown as { webkitSpeechRecognition?: new () => { lang: string; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; start: () => void } }).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      alert('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = 'en-IN';
    setListening(true);
    recognition.onresult = (e) => {
      const transcript = e.results[0][0].transcript;
      setInput(transcript);
      sendMessage(transcript);
    };
    recognition.onend = () => setListening(false);
    recognition.start();
  };

  const handleClearChat = async () => {
    await api.clearChatHistory();
    setMessages([
      {
        id: `fresh_${Date.now()}`,
        role: 'assistant',
        content: `Started a fresh conversation! What would you like to order in **${user?.city}** today?`,
        tool_calls: [],
        created_at: new Date().toISOString(),
      },
    ]);
  };

  const handleCancelOrder = async (orderId: string) => {
    const res = await api.cancelOrder(orderId);
    setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
  };

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF8F5]">
        <div className="flex items-center gap-2.5 text-[#FF5200] font-bold">
          <Flame className="w-6 h-6 animate-pulse" /> Loading Twiggy Genie...
        </div>
      </div>
    );
  }

  if (!user || !token) {
    return <AuthScreen onAuth={handleAuth} />;
  }

  const activeOrder = orders.find((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED') || orders[0] || null;

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F5]">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 bg-white/90 backdrop-blur-md border-b border-[#EDE6DC]">
        <div className="max-w-7xl mx-auto px-4 lg:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <button onClick={() => setTab('chat')} className="flex items-center gap-2 shrink-0">
              <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-[#FF5200] to-[#FF8A3D] flex items-center justify-center text-white shadow-md shadow-[#FF5200]/25">
                <Flame className="w-5 h-5 fill-white" />
              </div>
              <div className="text-left leading-tight">
                <div className="font-extrabold text-base tracking-tight">Twiggy <span className="text-[#FF5200]">Genie</span></div>
                <div className="text-[10px] font-semibold text-[#8C8074] -mt-0.5">MCP Food Assistant</div>
              </div>
            </button>

            <nav className="hidden md:flex items-center gap-1 bg-[#F5F0E9] p-1 rounded-2xl">
              {([
                { id: 'chat', label: 'Genie Chat', icon: MessageSquare },
                { id: 'explore', label: 'Explore', icon: Store },
                { id: 'orders', label: `Orders (${orders.length})`, icon: Package },
                { id: 'mcp', label: 'MCP Connect', icon: Terminal },
              ] as const).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  onClick={() => setTab(id)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition ${
                    tab === id ? 'bg-white text-[#1A1614] shadow-xs' : 'text-[#6B6157] hover:text-[#1A1614]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" /> {label}
                </button>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setShowProfile(true)}
              className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#FAF6F0] border border-[#E6DDD2] hover:border-[#FF5200]/40 text-xs font-semibold transition"
              title="Edit safety profile"
            >
              <MapPin className="w-3.5 h-3.5 text-[#FF5200]" />
              <span>{user.city}</span>
              <span className="text-[#C8BEB2]">·</span>
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span className="uppercase text-[10px] font-bold text-emerald-800">{user.diet}</span>
              {user.allergens.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-red-100 text-red-700 text-[10px] font-bold">
                  no {user.allergens.join(', ')}
                </span>
              )}
            </button>

            <button
              onClick={handleLogout}
              className="p-2 rounded-xl text-[#7A6F64] hover:bg-[#F3EEE7] hover:text-[#1A1614] transition"
              title="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mobile Tabs */}
        <div className="flex md:hidden border-t border-[#EDE6DC] px-2 py-1.5 gap-1 overflow-x-auto bg-white">
          {([
            { id: 'chat', label: 'Genie' },
            { id: 'explore', label: 'Explore' },
            { id: 'orders', label: 'Orders' },
            { id: 'mcp', label: 'MCP' },
          ] as const).map(({ id, label }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold ${
                tab === id ? 'bg-[#FF5200] text-white' : 'text-[#6B6157]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 lg:px-6 py-5 flex flex-col xl:flex-row gap-5">
        <div className="flex-1 min-w-0">
          {tab === 'chat' && (
            <div className="bg-white rounded-3xl border border-[#EDE6DC] shadow-sm flex flex-col h-[calc(100vh-120px)] min-h-[540px] overflow-hidden">
              {/* Chat Header */}
              <div className="px-5 py-3.5 border-b border-[#EDE6DC] flex items-center justify-between bg-[#FAF8F5]">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#FF5200]" />
                  <span className="font-extrabold text-sm">Genie AI Ordering Assistant</span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                    Live MCP
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setSpeakReplies((v) => !v)}
                    className={`p-1.5 rounded-lg transition ${speakReplies ? 'bg-[#FFE8DC] text-[#FF5200]' : 'text-[#8C8074] hover:bg-[#EDE6DC]'}`}
                    title="Toggle voice replies"
                  >
                    {speakReplies ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                  </button>
                  <button
                    onClick={handleClearChat}
                    className="p-1.5 rounded-lg text-[#8C8074] hover:bg-[#EDE6DC] hover:text-[#1A1614] transition"
                    title="Clear conversation"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Messages */}
              <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div className={`max-w-[88%] ${m.role === 'user' ? '' : 'w-full max-w-[92%]'}`}>
                      {m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0 && (
                        <ToolCallCard calls={m.tool_calls} />
                      )}
                      <div
                        className={`rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                          m.role === 'user'
                            ? 'bg-[#FF5200] text-white font-medium rounded-br-md shadow-sm shadow-[#FF5200]/20'
                            : 'bg-[#FAF8F5] text-[#2A231E] border border-[#EDE6DC] rounded-bl-md'
                        }`}
                      >
                        {m.content ? renderRichText(m.content) : m.streaming ? (
                          <span className="inline-flex items-center gap-1.5 text-xs text-[#8C8074] animate-pulse-soft">
                            Calling Twiggy MCP tools...
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ))}
                <div ref={chatEndRef} />
              </div>

              {/* Quick Chips + Input */}
              <div className="border-t border-[#EDE6DC] bg-white px-4 pt-3 pb-4 space-y-2.5">
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      onClick={() => sendMessage(q)}
                      disabled={sending}
                      className="px-3 py-1 rounded-full bg-[#FAF4ED] hover:bg-[#FFE8DC] border border-[#E6D9CB] text-[#4A3E35] hover:text-[#C93B00] text-[11px] font-semibold whitespace-nowrap transition disabled:opacity-50"
                    >
                      {q}
                    </button>
                  ))}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendMessage();
                  }}
                  className="flex items-center gap-2"
                >
                  <button
                    type="button"
                    onClick={handleVoiceInput}
                    className={`p-3 rounded-2xl border transition shrink-0 ${
                      listening
                        ? 'bg-red-500 text-white border-red-500 animate-pulse'
                        : 'bg-[#FAF8F5] text-[#5C534B] border-[#E2D9CE] hover:border-[#FF5200]'
                    }`}
                    title="Voice order (Speech-to-Text)"
                  >
                    {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  </button>

                  <input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={`Ask Genie in ${user.city} — e.g. "spicy veg under ₹300 in 30 min"`}
                    className="flex-1 px-4 py-3 rounded-2xl border border-[#E2D9CE] bg-[#FAF8F5] text-sm focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#FF5200]/25 focus:border-[#FF5200]"
                  />

                  <button
                    type="submit"
                    disabled={!input.trim() || sending}
                    className="p-3 rounded-2xl bg-[#FF5200] hover:bg-[#E64900] text-white transition disabled:opacity-50 shadow-md shadow-[#FF5200]/25 shrink-0"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </div>
            </div>
          )}

          {tab === 'explore' && <ExploreView user={user} onCartChange={setCart} />}

          {tab === 'orders' && (
            <div className="space-y-4">
              <h2 className="text-xl font-extrabold">Your Orders</h2>
              {orders.length === 0 ? (
                <div className="bg-white rounded-3xl border border-[#EDE6DC] p-12 text-center">
                  <Bike className="w-10 h-10 text-[#FF5200] mx-auto mb-3 opacity-80" />
                  <p className="font-bold">No orders yet</p>
                  <p className="text-xs text-[#7A6F64] mt-1">Order with Genie to watch live lifecycle updates stream in.</p>
                </div>
              ) : (
                orders.map((o) => (
                  <div key={o.id} className="bg-white rounded-3xl border border-[#EDE6DC] p-5 shadow-sm space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-extrabold text-base">{o.restaurant_name}</span>
                          <span className="font-mono text-xs text-[#8C8074]">{o.id}</span>
                        </div>
                        <p className="text-xs text-[#7A6F64]">{o.delivery_address}</p>
                      </div>
                      <span className={`px-3 py-1 rounded-full text-xs font-bold ${
                        o.status === 'DELIVERED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : o.status === 'CANCELLED'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-[#FFE3D5] text-[#C93B00]'
                      }`}>
                        {o.status}
                      </span>
                    </div>

                    <div className="text-xs text-[#4A4139] bg-[#FAF8F5] rounded-2xl p-3 border border-[#EFE9E0]">
                      {o.items.map((i) => `${i.quantity}× ${i.name} (₹${i.line_total})`).join(' · ')}
                      <div className="font-extrabold mt-1 text-[#1A1614]">
                        Total: ₹{o.total} (ETA ~{o.eta_minutes} min)
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {o.status_history.map((h, idx) => (
                        <span key={idx} className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-full bg-[#F5F0E9] text-[#5C534B]">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600" /> {h.status}
                        </span>
                      ))}
                    </div>

                    {['PLACED', 'ACCEPTED', 'PREPARING'].includes(o.status) && (
                      <button
                        onClick={() => handleCancelOrder(o.id)}
                        className="px-3.5 py-1.5 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 text-xs font-bold"
                      >
                        Cancel Order
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'mcp' && <McpConnectView currentToken={token} />}
        </div>

        {/* Right Sticky Cart & Live Order Sidebar */}
        <CartSidebar
          cart={cart}
          activeOrder={activeOrder}
          onCartChange={setCart}
          onOrderPlaced={(ord) => {
            setOrders((prev) => [ord, ...prev]);
          }}
          onCancelOrder={handleCancelOrder}
        />
      </main>

      {showProfile && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onSaved={(u) => setUser(u)}
        />
      )}
    </div>
  );
}
