import React, { useState } from 'react';
import {
  ShoppingBag,
  Minus,
  Plus,
  Trash2,
  Clock,
  ShieldAlert,
  CheckCircle2,
  KeyRound,
  Bike,
} from 'lucide-react';
import { api } from '../api';
import type { Cart, Order, OrderPreview } from '../types';

const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;

interface CartSidebarProps {
  cart: Cart;
  activeOrder: Order | null;
  onCartChange: (cart: Cart) => void;
  onOrderPlaced: (order: Order) => void;
  onCancelOrder: (orderId: string) => void;
}

export function CartSidebar({
  cart,
  activeOrder,
  onCartChange,
  onOrderPlaced,
  onCancelOrder,
}: CartSidebarProps) {
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [highValueAck, setHighValueAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleQty = async (dishId: string, qty: number) => {
    setError('');
    setPreview(null);
    const res = await api.updateCartItem(dishId, qty);
    onCartChange(res.cart);
  };

  const handleClear = async () => {
    setPreview(null);
    setError('');
    const res = await api.clearCart();
    onCartChange(res.cart);
  };

  const handlePreview = async () => {
    setBusy(true);
    setError('');
    setHighValueAck(false);
    try {
      const p = await api.previewOrder();
      setPreview(p);
      onCartChange(p.cart);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed');
    } finally {
      setBusy(false);
    }
  };

  const handlePlace = async () => {
    if (!preview) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.placeOrder(preview.confirmation_id, highValueAck);
      setPreview(null);
      setHighValueAck(false);
      onOrderPlaced(res.order);
      const fresh = await api.getCart();
      onCartChange(fresh.cart);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Order failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="w-full xl:w-96 flex flex-col gap-4 shrink-0">
      {/* Live Cart Card */}
      <div className="bg-white rounded-3xl border border-[#EDE6DC] shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-[#EDE6DC] flex items-center justify-between bg-[#FAF8F5]">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-[#FF5200]" />
            <h3 className="font-extrabold text-sm">Live Cart</h3>
            {cart.item_count > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-[#FF5200] text-white text-[11px] font-bold">
                {cart.item_count}
              </span>
            )}
          </div>
          {cart.items.length > 0 && (
            <button
              onClick={handleClear}
              className="text-xs text-[#8C8074] hover:text-red-600 flex items-center gap-1 font-medium"
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear
            </button>
          )}
        </div>

        <div className="p-5">
          {cart.items.length === 0 ? (
            <div className="text-center py-8">
              <div className="w-12 h-12 rounded-2xl bg-[#FAF3EB] text-[#FF5200] mx-auto flex items-center justify-center mb-3">
                <ShoppingBag className="w-6 h-6" />
              </div>
              <p className="text-sm font-semibold text-[#3E352E]">Your cart is empty</p>
              <p className="text-xs text-[#8C8074] mt-1">Ask Genie to find something delicious or browse restaurants.</p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-[#1A1614]">{cart.restaurant_name}</span>
                {cart.eta_minutes && (
                  <span className="flex items-center gap-1 text-[#FF5200] font-semibold">
                    <Clock className="w-3.5 h-3.5" /> ~{cart.eta_minutes} min
                  </span>
                )}
              </div>

              <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                {cart.items.map((item) => (
                  <div key={item.dish_id} className="flex items-center justify-between gap-2 bg-[#FAF8F5] rounded-2xl p-2.5 border border-[#EFE9E0]">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`w-2.5 h-2.5 rounded-xs border shrink-0 flex items-center justify-center ${
                            item.veg_type === 'veg' ? 'border-emerald-600' : item.veg_type === 'egg' ? 'border-amber-500' : 'border-red-600'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              item.veg_type === 'veg' ? 'bg-emerald-600' : item.veg_type === 'egg' ? 'bg-amber-500' : 'bg-red-600'
                            }`}
                          />
                        </span>
                        <span className="text-xs font-bold truncate">{item.name}</span>
                      </div>
                      <div className="text-[11px] text-[#7A6F64] mt-0.5">
                        ₹{item.unit_price} · Spice {item.spice_level}/5
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="flex items-center bg-white border border-[#E2D9CE] rounded-lg">
                        <button
                          onClick={() => handleQty(item.dish_id, item.quantity - 1)}
                          className="p-1 hover:bg-[#F3EEE7] rounded-l-lg"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="px-2 text-xs font-bold">{item.quantity}</span>
                        <button
                          onClick={() => handleQty(item.dish_id, item.quantity + 1)}
                          className="p-1 hover:bg-[#F3EEE7] rounded-r-lg"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                      <span className="text-xs font-bold w-11 text-right">₹{item.line_total}</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="border-t border-[#EDE6DC] pt-3 space-y-1.5 text-xs">
                <div className="flex justify-between text-[#6B6157]">
                  <span>Subtotal</span>
                  <span>₹{cart.subtotal}</span>
                </div>
                <div className="flex justify-between text-[#6B6157]">
                  <span>Delivery fee</span>
                  <span>₹{cart.delivery_fee}</span>
                </div>
                <div className="flex justify-between text-[#6B6157]">
                  <span>Taxes (5%)</span>
                  <span>₹{cart.taxes}</span>
                </div>
                <div className="flex justify-between font-extrabold text-sm text-[#1A1614] pt-1.5 border-t border-dashed border-[#E2D9CE]">
                  <span>To Pay</span>
                  <span>₹{cart.total}</span>
                </div>
              </div>

              {cart.requires_high_value_confirm && (
                <div className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <span>Order exceeds <strong>₹2,000</strong>. Explicit high-value confirmation required.</span>
                </div>
              )}

              {error && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                  {error}
                </div>
              )}

              {!preview ? (
                <button
                  onClick={handlePreview}
                  disabled={busy}
                  className="w-full py-2.5 rounded-xl bg-[#1A1614] hover:bg-[#2F2824] text-white text-sm font-bold transition disabled:opacity-60"
                >
                  {busy ? 'Validating...' : 'Preview Order (Get Confirmation ID)'}
                </button>
              ) : (
                <div className="space-y-2.5 rounded-2xl bg-[#FFF6F0] border border-[#FFD1BA] p-3">
                  <div className="flex items-center justify-between text-[11px] font-mono text-[#B03900]">
                    <span className="flex items-center gap-1 font-bold">
                      <KeyRound className="w-3.5 h-3.5" /> {preview.confirmation_id}
                    </span>
                    <span>5 min TTL</span>
                  </div>

                  {preview.high_value_warning && (
                    <label className="flex items-start gap-2 text-xs text-[#1A1614] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={highValueAck}
                        onChange={(e) => setHighValueAck(e.target.checked)}
                        className="mt-0.5 accent-[#FF5200]"
                      />
                      <span>I confirm placing this high-value order above ₹2,000.</span>
                    </label>
                  )}

                  <button
                    onClick={handlePlace}
                    disabled={busy || (preview.high_value_warning && !highValueAck)}
                    className="w-full py-2.5 rounded-xl bg-[#FF5200] hover:bg-[#E64900] text-white text-sm font-bold transition disabled:opacity-50"
                  >
                    {busy ? 'Placing...' : `Confirm & Place Order · ₹${preview.cart.total}`}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Live Order Tracker Card */}
      {activeOrder && (
        <div className="bg-white rounded-3xl border border-[#EDE6DC] shadow-sm overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#EDE6DC] flex items-center justify-between bg-[#FFF6F0]">
            <div className="flex items-center gap-2">
              <Bike className="w-4 h-4 text-[#FF5200]" />
              <span className="font-extrabold text-xs">Live Order · {activeOrder.id}</span>
            </div>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
              activeOrder.status === 'DELIVERED'
                ? 'bg-emerald-100 text-emerald-800'
                : activeOrder.status === 'CANCELLED'
                ? 'bg-red-100 text-red-700'
                : 'bg-[#FFE3D5] text-[#C93B00]'
            }`}>
              {activeOrder.status}
            </span>
          </div>

          <div className="p-4 space-y-3">
            <div className="flex justify-between text-xs">
              <span className="font-bold">{activeOrder.restaurant_name}</span>
              <span className="text-[#7A6F64]">₹{activeOrder.total} · ~{activeOrder.eta_minutes}m</span>
            </div>

            {activeOrder.status !== 'CANCELLED' && (
              <div className="flex items-center gap-1">
                {STAGES.map((stage, idx) => {
                  const curIdx = STAGES.indexOf(activeOrder.status as typeof STAGES[number]);
                  const done = curIdx >= idx;
                  return (
                    <div key={stage} className="flex-1">
                      <div className={`h-1.5 rounded-full transition-all duration-500 ${done ? 'bg-[#FF5200]' : 'bg-[#EDE6DC]'}`} />
                      <div className="text-[8px] font-semibold text-[#7A6F64] mt-1 truncate">
                        {stage.replace('_', ' ')}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {activeOrder.status === 'DELIVERED' && (
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="w-4 h-4" /> Delivered! Enjoy your meal.
              </div>
            )}

            {['PLACED', 'ACCEPTED', 'PREPARING'].includes(activeOrder.status) && (
              <button
                onClick={() => onCancelOrder(activeOrder.id)}
                className="w-full py-1.5 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold transition"
              >
                Cancel Order
              </button>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
