import React, { useEffect, useRef, useState } from 'react';
import { X, Send, Store } from 'lucide-react';
import { api } from '../api';
import type { HotelChatMessage } from '../types';

interface HotelChatModalProps {
  restaurantId: string;
  restaurantName: string;
  token: string;
  onClose: () => void;
}

export function HotelChatModal({
  restaurantId,
  restaurantName,
  token,
  onClose,
}: HotelChatModalProps) {
  const [messages, setMessages] = useState<HotelChatMessage[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.getHotelChatMessages(restaurantId).then((res) => setMessages(res.messages));

    const es = new EventSource(`/api/hotel-chat/stream?token=${encodeURIComponent(token)}`);
    es.addEventListener('hotel_message', (evt) => {
      try {
        const msg = JSON.parse((evt as MessageEvent).data) as HotelChatMessage;
        if (msg.restaurant_id === restaurantId) {
          setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
        }
      } catch {
        // ignore
      }
    });
    return () => es.close();
  }, [restaurantId, token]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || sending) return;
    const msg = text.trim();
    setText('');
    setSending(true);
    try {
      await api.sendHotelChatMessage(restaurantId, msg);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl w-full max-w-md h-[520px] flex flex-col shadow-2xl border border-[#EDE6DC] overflow-hidden">
        <div className="px-5 py-3.5 bg-[#1A1614] text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#FF5200] flex items-center justify-center">
              <Store className="w-4 h-4 text-white" />
            </div>
            <div>
              <div className="font-extrabold text-sm leading-tight">{restaurantName}</div>
              <div className="text-[10px] text-emerald-300">Live Chat with Hotel</div>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-[#FAF8F5]">
          {messages.length === 0 && (
            <div className="text-center text-xs text-[#8C8074] py-10">
              Ask {restaurantName} about spice levels, Jain customization, or delivery timing!
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={`flex ${m.sender_role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-xs ${
                m.sender_role === 'user'
                  ? 'bg-[#FF5200] text-white rounded-br-sm'
                  : 'bg-white border border-[#EDE6DC] text-[#1A1614] rounded-bl-sm'
              }`}>
                <div className="font-semibold text-[9px] opacity-75 mb-0.5">
                  {m.sender_role === 'hotel' ? restaurantName : 'You'}
                </div>
                <div>{m.text}</div>
              </div>
            </div>
          ))}
          <div ref={endRef} />
        </div>

        <form onSubmit={handleSend} className="p-3 border-t border-[#EDE6DC] flex gap-2 bg-white">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Message hotel kitchen..."
            className="flex-1 px-3.5 py-2 rounded-xl border border-[#E2D9CE] text-sm focus:outline-none focus:ring-2 focus:ring-[#FF5200]/25"
          />
          <button
            type="submit"
            disabled={!text.trim() || sending}
            className="px-4 py-2 rounded-xl bg-[#FF5200] text-white font-bold text-xs disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
