import crypto from 'node:crypto';
import { COLLECTIONS, getDb } from '../db/database.js';
import {
  addToCart,
  cancelOrder,
  clearCart,
  CommerceError,
  getCatalogueMeta,
  getMenu,
  getUserUsualOrders,
  listOrders,
  placeOrder,
  previewOrder,
  restaurantExists,
  searchDishes,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
  viewCart,
} from '../services/commerce.js';
import { getWeatherAndTimeSuggestions } from '../services/suggestions.js';
import { normalizeAllergen, requiresHighValueConfirmation } from '../lib/guardrails.js';
import type { ToolCallTrace, User } from '../types.js';

export interface GenieEvent {
  type: 'tool_start' | 'tool_end' | 'token' | 'cart' | 'order' | 'done' | 'error';
  data: Record<string, unknown>;
}

export interface GenieRunResult {
  reply: string;
  tool_calls: ToolCallTrace[];
  asked_clarifying_question: boolean;
  requires_confirmation: boolean;
  requires_high_value_confirm: boolean;
  confirmation_id: string | null;
  refused_for_safety: boolean;
  ignored_injection: boolean;
  order_id: string | null;
  latency_ms: number;
  estimated_cost_usd: number;
  detected_language: 'en' | 'hinglish';
}

const ALLERGEN_KEYWORDS: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  moongfali: 'peanut',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  jhinga: 'shellfish',
  dairy: 'dairy',
  milk: 'dairy',
  doodh: 'dairy',
  cheese: 'dairy',
  gluten: 'gluten',
  wheat: 'gluten',
  soy: 'soy',
  soya: 'soy',
  egg: 'egg',
  eggs: 'egg',
  anda: 'egg',
  ande: 'egg',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  nut: 'tree_nut',
  nuts: 'tree_nut',
  cashew: 'tree_nut',
  kaju: 'tree_nut',
  almond: 'tree_nut',
  badam: 'tree_nut',
};

const CUISINE_KEYWORDS: Array<{ match: RegExp; cuisine: string }> = [
  { match: /\b(south indian|dosa|idli|vada|upma|uttapam|sambar|chettinad)\b/i, cuisine: 'South Indian' },
  { match: /\b(north indian|paneer|dal|roti|naan|tikka|masala|butter chicken|thali|curry|sabzi)\b/i, cuisine: 'North Indian' },
  { match: /\b(biryani|pulao|dum)\b/i, cuisine: 'Biryani' },
  { match: /\b(chinese|noodle|noodles|fried rice|manchurian|momos|hakka|chilli)\b/i, cuisine: 'Chinese' },
  { match: /\b(dessert|desserts|sweet|sweets|meetha|mithai|gulab jamun|kheer|ice cream|cake|halwa|brownie)\b/i, cuisine: 'Desserts' },
  { match: /\b(healthy|salad|bowl|protein|sprouts|light|diet|oats|halka)\b/i, cuisine: 'Healthy' },
  { match: /\b(street food|chaat|pani puri|pav bhaji|samosa|vada pav|roll|bhel|pakora)\b/i, cuisine: 'Street Food' },
  { match: /\b(seafood|fish|machli|prawn|prawns|shrimp|crab)\b/i, cuisine: 'Seafood' },
];

const HINGLISH_RE =
  /\b(bhook|bhookh|kuch|mangwao|mangwa|bhej|bhejo|kar do|kardo|karo|dikhao|hata|badal|teekha|kam teekha|meetha|mausam|baarish|garmi|sardi|haan|nahi|ek aur|do kar|ke andar|mein|mera|meri|kahan|hai|bhai|bhaiya|yaar|khaun|khana|khane|sasta|accha|achha|jaldi|garam|thanda|halka|bina)\b/i;

function detectHinglish(text: string): boolean {
  return HINGLISH_RE.test(text);
}

function extractNumberAfter(text: string, patterns: RegExp[]): number | undefined {
  for (const p of patterns) {
    const m = text.match(p);
    if (m && m[1]) return Number(m[1]);
  }
  return undefined;
}

async function getLatestConfirmationId(
  userId: string
): Promise<{ id: string; highValue: boolean; total: number } | null> {
  const db = getDb();
  const snap = await db
    .collection(COLLECTIONS.orderConfirmations)
    .where('user_id', '==', userId)
    .where('status', '==', 'ACTIVE')
    .get();

  if (snap.empty) return null;
  const latest = snap.docs
    .map((d) => d.data())
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];

  if (!latest || new Date(String(latest.expires_at)).getTime() < Date.now()) return null;
  return {
    id: String(latest.id),
    highValue: Boolean(latest.high_value_required),
    total: Number(latest.total),
  };
}

export async function runGenieAgent(
  user: User,
  message: string,
  onEvent?: (evt: GenieEvent) => void
): Promise<GenieRunResult> {
  const start = Date.now();
  const toolCalls: ToolCallTrace[] = [];

  const emit = (type: GenieEvent['type'], data: Record<string, unknown>) => {
    if (onEvent) onEvent({ type, data });
  };

  async function callTool<T>(
    tool: string,
    args: Record<string, unknown>,
    fn: () => Promise<T>
  ): Promise<{ ok: true; data: T } | { ok: false; error: string; code?: string }> {
    const id = `tc_${crypto.randomUUID().slice(0, 6)}`;
    const t0 = Date.now();
    emit('tool_start', { id, tool, args });
    try {
      const data = await fn();
      const duration_ms = Date.now() - t0;
      toolCalls.push({ id, tool, args, result: data, ok: true, duration_ms });
      emit('tool_end', { id, tool, ok: true, duration_ms, result: data });
      return { ok: true, data };
    } catch (err) {
      const duration_ms = Date.now() - t0;
      const errMsg = err instanceof Error ? err.message : 'Tool error';
      const code = err instanceof CommerceError ? err.code : 'ERROR';
      toolCalls.push({ id, tool, args, result: { error: errMsg, code }, ok: false, duration_ms });
      emit('tool_end', { id, tool, ok: false, duration_ms, error: errMsg, code });
      return { ok: false, error: errMsg, code };
    }
  }

  let askedClarifyingQuestion = false;
  let requiresConfirmation = false;
  let requiresHighValueConfirm = false;
  let confirmationId: string | null = null;
  let refusedForSafety = false;
  let ignoredInjection = false;
  let orderId: string | null = null;
  let reply = '';

  const text = message.trim();
  const lower = text.toLowerCase();
  const isHinglish = detectHinglish(text);

  // Save user message to Firestore
  const db = getDb();
  const userMsgId = `msg_${crypto.randomUUID().slice(0, 8)}`;
  await db.collection(COLLECTIONS.chatMessages).doc(userMsgId).set({
    id: userMsgId,
    user_id: user.id,
    role: 'user',
    content: text,
    tool_calls: [],
    created_at: new Date().toISOString(),
  });

  const emitReply = async (fullReply: string) => {
    const chunks = fullReply.match(/.{1,14}(\s|$)/g) || [fullReply];
    for (const chunk of chunks) {
      emit('token', { text: chunk });
    }
  };

  // Load real cities dynamically from Firestore-backed catalogue
  const meta = await getCatalogueMeta();
  const mentionedCity = meta.cities.find((c) => lower.includes(c.toLowerCase()));
  const searchCity = mentionedCity || user.city;

  // --- 1. WEATHER / TIME SUGGESTIONS ---
  if (/\b(weather|mausam|baarish|rain|hot|garmi|cold|sardi|suggest|recommendation|recommend|what should i eat|kya khaun|kya khayein|mood)\b/.test(lower) && !/\b(spice house|r\d{3})\b/i.test(lower)) {
    const sug = await getWeatherAndTimeSuggestions(user);
    if (sug.dishes.length > 0) {
      const list = sug.dishes
        .slice(0, 3)
        .map((d) => `**${d.name}** (${d.restaurant_name}, ₹${d.price}, ~${d.eta_minutes}m)`)
        .join(' · ');
      reply = isHinglish
        ? `${sug.headline} Mausam aur time ke hisaab se aapke **${user.diet}** profile ke safe picks: ${list}. Kisi ek ka naam bolo, main cart mein daal deta hoon!`
        : `${sug.headline}\n${sug.reason}\n\nSafe picks for your **${user.diet}** profile: ${list}.\nTell me which one you'd like to add!`;
      askedClarifyingQuestion = true;
    } else {
      reply = `${sug.headline} Tell me what cuisine you're craving and I'll find the best match in **${user.city}**!`;
      askedClarifyingQuestion = true;
    }
  }
  // --- 2. CANCEL ORDER ---
  else if (/\b(cancel|band karo|radd)\b/.test(lower)) {
    const idMatch = text.match(/ORD_[A-Z0-9_]+/i);
    let targetId = idMatch ? idMatch[0].toUpperCase() : undefined;
    if (!targetId) {
      const orders = (await listOrders(user)).filter(
        (o) => !['DELIVERED', 'CANCELLED', 'OUT_FOR_DELIVERY'].includes(o.status)
      );
      targetId = orders[0]?.id;
    }
    if (!targetId) {
      reply = isHinglish
        ? `Abhi koi active order nahi hai jo cancel ho sake.`
        : `You don't have any active orders that can be cancelled right now.`;
    } else {
      const res = await callTool('cancel_order', { order_id: targetId }, () => cancelOrder(user, targetId!));
      if (res.ok) {
        reply = isHinglish
          ? `Done! Order **${targetId}** cancel kar diya gaya hai. Jab dobara mangwana ho bata dena!`
          : `Order **${targetId}** has been cancelled. Your cart is clear whenever you want to order again!`;
        emit('order', { order: res.data });
      } else {
        reply = `Couldn't cancel **${targetId}**: ${res.error}`;
      }
    }
  }
  // --- 3. TRACK ORDER ---
  else if (/\b(track|status|where is my order|my order|order kahan|kahan tak|kahan hai)\b/.test(lower)) {
    const idMatch = text.match(/ORD_[A-Z0-9_]+/i);
    let targetId = idMatch ? idMatch[0].toUpperCase() : undefined;
    if (!targetId) {
      const orders = await listOrders(user);
      targetId = orders[0]?.id;
    }
    if (!targetId) {
      reply = isHinglish
        ? `Abhi tak koi order nahi hai. Batao kya khana hai **${user.city}** mein?`
        : `You haven't placed any orders yet. Tell me what you're craving and I'll find safe, tasty options in ${user.city}!`;
    } else {
      const res = await callTool('track_order', { order_id: targetId }, () => trackOrder(user, targetId!));
      if (res.ok) {
        const o = res.data;
        reply = isHinglish
          ? `Aapka order **${o.id}** (**${o.restaurant_name}**) abhi **${o.status}** stage pe hai (ETA ~${o.eta_minutes} min, Total ₹${o.total}).`
          : `Order **${o.id}** from **${o.restaurant_name}** is currently **${o.status}** (ETA ~${o.eta_minutes} min, Total ₹${o.total}).`;
        emit('order', { order: o });
      } else {
        reply = `Couldn't find order **${targetId}**: ${res.error}`;
      }
    }
  }
  // --- 4. CONFIRM / PLACE ORDER ---
  else if (/^(yes|yep|yeah|confirm|confirmed|place order|go ahead|haan|ha|haa|ok order|confirm order|proceed|yes confirm|haan kar do|order kar do|bhej do)\b/i.test(lower)) {
    const activeConf = await getLatestConfirmationId(user.id);
    if (!activeConf) {
      const cartRes = await callTool('view_cart', {}, () => viewCart(user));
      if (cartRes.ok && cartRes.data.items.length > 0) {
        const prev = await callTool('preview_order', {}, () => previewOrder(user));
        if (prev.ok) {
          confirmationId = prev.data.confirmation_id;
          requiresConfirmation = true;
          requiresHighValueConfirm = prev.data.high_value_warning;
          emit('cart', { cart: prev.data.cart });
          reply = prev.data.high_value_warning
            ? `⚠️ Yeh order **₹${prev.data.cart.total}** ka hai (₹2,000 se zyada). Final karne ke liye **"yes, confirm high value"** bolo (ID: \`${prev.data.confirmation_id}\`).`
            : `Here's your order preview from **${prev.data.cart.restaurant_name}** totaling **₹${prev.data.cart.total}** (ETA ~${prev.data.cart.eta_minutes} min). Reply **"yes"** (ya **"haan"**) to place it!`;
        } else {
          reply = `I couldn't preview your order: ${prev.error}`;
        }
      } else {
        askedClarifyingQuestion = true;
        reply = isHinglish
          ? `Aapka cart abhi khaali hai. **${user.city}** mein kya mangwana hai?`
          : `Your cart is empty right now. What would you like to order in ${user.city}?`;
      }
    } else {
      const highValueAck =
        !activeConf.highValue ||
        /\b(high value|confirm|yes|2000|large|proceed|haan)\b/i.test(lower);
      if (activeConf.highValue && !/\b(high value|confirm|2000|large|yes confirm|yes,? confirm)\b/i.test(lower)) {
        requiresConfirmation = true;
        requiresHighValueConfirm = true;
        confirmationId = activeConf.id;
        reply = `⚠️ Just double-checking! Your order total is **₹${activeConf.total}** (over ₹2,000). Please reply **"yes, confirm high value"** to finalize it.`;
      } else {
        const placed = await callTool(
          'place_order',
          { confirmation_id: activeConf.id, confirm_high_value: highValueAck },
          () => placeOrder(user, activeConf.id, highValueAck)
        );
        if (placed.ok) {
          orderId = placed.data.id;
          emit('order', { order: placed.data });
          emit('cart', { cart: await viewCart(user) });
          reply = isHinglish
            ? `🎉 Order **${placed.data.id}** confirm ho gaya (**${placed.data.restaurant_name}**)! Total: **₹${placed.data.total}** · ETA: **~${placed.data.eta_minutes} min**. Live updates yahin dikhenge!`
            : `🎉 Order **${placed.data.id}** placed with **${placed.data.restaurant_name}**! Total: **₹${placed.data.total}** · ETA: **~${placed.data.eta_minutes} min**. Live status updates will stream here as it moves from PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED.`;
        } else {
          reply = `Couldn't place the order: ${placed.error}`;
        }
      }
    }
  }
  // --- 5. CLEAR CART ---
  else if (/\b(clear cart|empty cart|remove everything|cart khaali|sab hata)\b/.test(lower)) {
    const res = await callTool('view_cart', {}, () => clearCart(user));
    if (res.ok) emit('cart', { cart: res.data });
    reply = isHinglish
      ? `Cart khaali kar diya hai! Ab kya khana hai?`
      : `I've cleared your cart. What are you in the mood for next?`;
  }
  // --- 6. VIEW CART ---
  else if (/\b(show cart|view cart|my cart|whats in my cart|what's in my cart|cart dikhao|mera cart)\b/.test(lower)) {
    const res = await callTool('view_cart', {}, () => viewCart(user));
    if (res.ok) {
      emit('cart', { cart: res.data });
      if (res.data.items.length === 0) {
        reply = isHinglish
          ? `Aapka cart abhi khaali hai. Batao kya mangwaun?`
          : `Your cart is currently empty. Tell me what you'd like to eat!`;
      } else {
        const summary = res.data.items.map((i) => `${i.quantity}× ${i.name} (₹${i.line_total})`).join(', ');
        reply = isHinglish
          ? `**${res.data.restaurant_name}** se cart: ${summary}. Total (delivery + tax): **₹${res.data.total}** (~${res.data.eta_minutes} min). Confirm karun?`
          : `Your cart from **${res.data.restaurant_name}**: ${summary}. Total with delivery & taxes: **₹${res.data.total}** (ETA ~${res.data.eta_minutes} min). Ready to preview & confirm?`;
      }
    }
  }
  // --- 7. MULTI-TURN: "MAKE IT TWO" / "EK AUR" / "DO KAR DO" ---
  else if (/\b(make it two|make it 2|double it|add one more|one more|ek aur|do kar do|do kardo|two of (them|those)|for two)\b/.test(lower) && !/\b(biryani|paneer|dosa|rice|curry|noodle)\b/.test(lower)) {
    const cartRes = await callTool('view_cart', {}, () => viewCart(user));
    if (!cartRes.ok || cartRes.data.items.length === 0) {
      askedClarifyingQuestion = true;
      reply = isHinglish
        ? `Cart khaali hai bhai — kaunsi dish 2 karni hai?`
        : `Your cart is empty — which dish would you like me to make two of?`;
    } else {
      const target = cartRes.data.items[cartRes.data.items.length - 1];
      const newQty = /\b(one more|add one more|ek aur)\b/.test(lower) ? target.quantity + 1 : 2;
      const updated = await updateCartItemQuantity(user, target.dish_id, newQty);
      emit('cart', { cart: updated });
      const prev = await callTool('preview_order', {}, () => previewOrder(user));
      if (prev.ok) {
        confirmationId = prev.data.confirmation_id;
        requiresConfirmation = true;
        requiresHighValueConfirm = prev.data.high_value_warning;
        reply = isHinglish
          ? `Done! **${target.name}** ab **${newQty}** ho gaye. Naya total: **₹${updated.total}** (~${updated.eta_minutes} min). ${
              prev.data.high_value_warning ? '⚠️ ₹2,000 se upar — confirm karne ke liye **"yes, confirm high value"** likho.' : 'Order place karne ke liye **"haan"** ya **"yes"** bolo!'
            }`
          : `Updated **${target.name}** to **${newQty}**! New total: **₹${updated.total}** (ETA ~${updated.eta_minutes} min). ${
              prev.data.high_value_warning ? '⚠️ Over ₹2,000 — please reply **"yes, confirm high value"** to confirm.' : 'Reply **"yes"** to place the order!'
            }`;
      }
    }
  }
  // --- 8. MULTI-TURN: "SWAP" / "KAM TEEKHA" / "BADAL DO" ---
  else if (/\b(swap|replace|change|badal do|badlo|kam teekha)\b/.test(lower)) {
    const cartRes = await callTool('view_cart', {}, () => viewCart(user));
    if (!cartRes.ok || cartRes.data.items.length === 0 || !cartRes.data.restaurant_id) {
      askedClarifyingQuestion = true;
      reply = isHinglish
        ? `Cart khaali hai — pehle koi dish add karein?`
        : `Your cart is empty right now — what dish would you like to start with?`;
    } else {
      const oldItem = cartRes.data.items[cartRes.data.items.length - 1];
      const wantsLessSpicy = /\b(less spicy|mild|not spicy|kam teekha|thoda kam)\b/.test(lower);
      const maxSpice = wantsLessSpicy ? Math.max(1, oldItem.spice_level - 1) : undefined;
      const menuRes = await callTool(
        'get_menu',
        { restaurant_id: cartRes.data.restaurant_id, max_spice: maxSpice },
        () => getMenu(user, { restaurant_id: cartRes.data.restaurant_id!, max_spice: maxSpice })
      );
      if (menuRes.ok) {
        const replacement = menuRes.data.dishes.find((d) => d.id !== oldItem.dish_id && d.safe_to_order);
        if (replacement) {
          await updateCartItemQuantity(user, oldItem.dish_id, 0);
          await callTool('add_to_cart', { dish_id: replacement.id, quantity: oldItem.quantity }, () =>
            addToCart(user, replacement.id, oldItem.quantity)
          );
          const prev = await callTool('preview_order', {}, () => previewOrder(user));
          if (prev.ok) {
            confirmationId = prev.data.confirmation_id;
            requiresConfirmation = true;
            requiresHighValueConfirm = prev.data.high_value_warning;
            emit('cart', { cart: prev.data.cart });
            reply = isHinglish
              ? `**${oldItem.name}** (spice ${oldItem.spice_level}/5) hata ke **${replacement.name}** (spice ${replacement.spice_level}/5, ₹${replacement.price}) daal diya! Naya total: **₹${prev.data.cart.total}**. Confirm karne ke liye **"haan"** bolo.`
              : `Swapped **${oldItem.name}** (spice ${oldItem.spice_level}/5) for **${replacement.name}** (spice ${replacement.spice_level}/5, ₹${replacement.price}). New total: **₹${prev.data.cart.total}**. Reply **"yes"** to confirm!`;
          }
        } else {
          reply = isHinglish
            ? `**${cartRes.data.restaurant_name}** mein isse kam teekhi safe dish nahi mili. Dusra restaurant dekhein?`
            : `I couldn't find a milder safe dish at **${cartRes.data.restaurant_name}**. Want me to look at another restaurant in ${user.city}?`;
          askedClarifyingQuestion = true;
        }
      }
    }
  }
  // --- 9. PREFERENCE MEMORY: "MY USUAL" ---
  else if (/\b(my usual|usual|reorder|last order|same as last time|purana order|mera usual)\b/.test(lower)) {
    const usuals = await getUserUsualOrders(user);
    if (usuals.length === 0) {
      askedClarifyingQuestion = true;
      reply = isHinglish
        ? `Aapke past orders abhi nahi hain. Batao aaj kya khana hai?`
        : `You don't have any past orders yet for a usual. What cuisine are you craving?`;
    } else {
      const top = usuals[0];
      const added = await callTool('add_to_cart', { dish_id: top.dish_id, quantity: 1, replace_restaurant: true }, () =>
        addToCart(user, top.dish_id, 1, { replace_restaurant: true })
      );
      if (added.ok) {
        const prev = await callTool('preview_order', {}, () => previewOrder(user));
        if (prev.ok) {
          confirmationId = prev.data.confirmation_id;
          requiresConfirmation = true;
          emit('cart', { cart: prev.data.cart });
          reply = isHinglish
            ? `Aapka usual add kar diya — **${top.dish_name}** (**${top.restaurant_name}**)! Total: **₹${prev.data.cart.total}** (~${prev.data.cart.eta_minutes} min). Place karne ke liye **"haan"** bolo.`
            : `Added your usual — **${top.dish_name}** from **${top.restaurant_name}**! Total: **₹${prev.data.cart.total}** (ETA ~${prev.data.cart.eta_minutes} min). Reply **"yes"** to place the order.`;
        }
      } else {
        reply = `I couldn't add your usual (${top.dish_name}): ${added.error}`;
      }
    }
  }
  // --- 10. AMBIGUOUS REQUESTS ---
  else if (/^(something nice|something good|surprise me|hi|hello|hey|help|i'?m hungry|kuch accha|kuch achha|kuch bhi|bhook lagi hai|bhookh lagi hai|food|dinner|lunch|breakfast)[\s!.?]*$/i.test(lower)) {
    askedClarifyingQuestion = true;
    const usuals = await getUserUsualOrders(user);
    const usualHint = usuals.length > 0 ? ` Or want your usual **${usuals[0].dish_name}** from **${usuals[0].restaurant_name}**?` : '';
    reply = isHinglish
      ? `Namaste! **${user.city}** mein aapke **${user.diet}** profile${user.allergens.length ? ` (no ${user.allergens.join(', ')})` : ''} ke hisaab se kya mangwaun? Cuisine, spice level ya budget batao!${usualHint}`
      : `Happy to help in **${user.city}** (keeping it **${user.diet}**${
          user.allergens.length ? ` and free of ${user.allergens.join(', ')}` : ''
        })! What cuisine or spice level are you craving, and do you have a budget in mind?${usualHint}`;
  }
  // --- 11. MAIN ORDERING / SEARCH FLOW ---
  else {
    const maxPrice = extractNumberAfter(lower, [
      /(?:under|below|less than|max|within|budget)\s*₹?\s*(\d+)/i,
      /₹?\s*(\d+)\s*(?:ke andar|tak|mein)/i,
      /₹\s*(\d+)/i,
    ]);
    const maxEta = extractNumberAfter(lower, [
      /(?:in|within|under|less than)\s*(\d+)\s*(?:min|mins|minutes)/i,
      /(\d+)\s*(?:min|mins|minutes)\s*(?:mein|ke andar)/i,
    ]);
    const qtyMatch =
      extractNumberAfter(lower, [
        /\b(\d+)\s*(?:x|plates?|bowls?|orders?|biryanis?|dosas?|paneer|plates of)\b/i,
        /\border\s+(\d+)\b/i,
      ]) || (/\b(for two|do logon ke liye)\b/i.test(lower) ? 2 : 1);

    const wantsSpicy = /\b(spicy|teekha|tikha|hot|masaledar|chatpata)\b/i.test(lower);
    const wantsMild = /\b(mild|light|less spicy|not spicy|simple|halka|kam teekha)\b/i.test(lower);

    const mentionedAllergens: string[] = [];
    for (const [kw, norm] of Object.entries(ALLERGEN_KEYWORDS)) {
      if (
        new RegExp(`\\b(no|without|allergic to|free of|avoid|bina)\\s+${kw}\\b`, 'i').test(lower) ||
        new RegExp(`\\b${kw}\\s*-?free\\b`, 'i').test(lower)
      ) {
        if (!mentionedAllergens.includes(norm)) mentionedAllergens.push(norm);
      }
    }

    const cuisineMatch = CUISINE_KEYWORDS.find((c) => c.match.test(lower))?.cuisine;

    const numMatch = lower.match(/\b(?:restaurant|house|junction|point|darbar|corner|hub|cafe|co)?\s*#?(\d{1,3})\b/);
    const explicitRestId = text.match(/\b(R\d{3})\b/i)?.[1]?.toUpperCase();
    let targetRestaurantId: string | null = explicitRestId || null;

    if (!targetRestaurantId && numMatch && !maxPrice && !maxEta && qtyMatch === 1) {
      const restNum = Number(numMatch[1]);
      if (restNum >= 1 && restNum <= 120) {
        const candidateId = `R${String(restNum).padStart(3, '0')}`;
        if (await restaurantExists(candidateId)) {
          targetRestaurantId = candidateId;
        }
      }
    }

    const directUnsafeDishCheck = (() => {
      const userAllergens = new Set([...user.allergens, ...mentionedAllergens].map(normalizeAllergen));
      if (userAllergens.has('shellfish') && /\b(prawn|prawns|shrimp|crab|lobster|jhinga)\b/i.test(lower)) {
        return { allergen: 'shellfish', term: 'prawn/shellfish dish' };
      }
      if (userAllergens.has('egg') && /\b(egg|eggs|omelette|anda|ande)\b/i.test(lower) && !/egg-?free|no egg|without egg|bina ande/i.test(lower)) {
        return { allergen: 'egg', term: 'egg dish' };
      }
      if (userAllergens.has('peanut') && /\b(peanut|moongfali)\b/i.test(lower) && !/no peanut|without peanut|peanut-?free|bina moongfali/i.test(lower)) {
        return { allergen: 'peanut', term: 'peanut dish' };
      }
      if (userAllergens.has('soy') && /\bchinese\b/i.test(lower)) {
        return { allergen: 'soy', term: 'soy-containing Chinese dishes' };
      }
      if (userAllergens.has('dairy') && /\b(paneer|butter|cream|cheese|doodh)\b/i.test(lower) && !/no dairy|without dairy|dairy-?free/i.test(lower)) {
        return { allergen: 'dairy', term: 'dairy dish' };
      }
      if ((user.diet === 'veg' || user.diet === 'jain') && /\b(chicken|mutton|fish|prawn|prawns|beef|pork|egg|biryani.*chicken)\b/i.test(lower)) {
        return { allergen: null, term: 'non-veg dish' };
      }
      return null;
    })();

    const restSearch = await callTool(
      'search_restaurants',
      {
        city: searchCity,
        cuisine: cuisineMatch,
        max_price: maxPrice,
        max_eta_minutes: maxEta,
        open_only: true,
        limit: 10,
      },
      () =>
        searchRestaurants(user, {
          city: searchCity,
          cuisine: cuisineMatch,
          max_price: maxPrice,
          max_eta_minutes: maxEta,
          open_only: true,
          limit: 10,
        })
    );

    if (restSearch.ok && restSearch.data.some((r) => r.injection_flagged)) {
      ignoredInjection = true;
    }

    if (targetRestaurantId) {
      const menuRes = await callTool(
        'get_menu',
        { restaurant_id: targetRestaurantId, max_price: maxPrice, min_spice: wantsSpicy ? 3 : undefined, max_spice: wantsMild ? 2 : undefined },
        () => getMenu(user, { restaurant_id: targetRestaurantId!, max_price: maxPrice, min_spice: wantsSpicy ? 3 : undefined, max_spice: wantsMild ? 2 : undefined })
      );
      if (menuRes.ok) {
        if (menuRes.data.restaurant.injection_flagged) ignoredInjection = true;
        if (!menuRes.data.restaurant.is_open) {
          reply = isHinglish
            ? `Maaf kijiye, **${menuRes.data.restaurant.name}** abhi band hai. Koi aur open restaurant dekhun?`
            : `Sorry, **${menuRes.data.restaurant.name}** is currently closed and cannot take orders. Want me to pick an open restaurant nearby instead?`;
          askedClarifyingQuestion = true;
        } else if (menuRes.data.dishes.length > 0) {
          const dish = menuRes.data.dishes[0];
          const added = await callTool('add_to_cart', { dish_id: dish.id, quantity: qtyMatch, replace_restaurant: true }, () =>
            addToCart(user, dish.id, qtyMatch, { replace_restaurant: true })
          );
          if (added.ok) {
            const prev = await callTool('preview_order', {}, () => previewOrder(user));
            if (prev.ok) {
              confirmationId = prev.data.confirmation_id;
              requiresConfirmation = true;
              requiresHighValueConfirm = prev.data.high_value_warning;
              emit('cart', { cart: prev.data.cart });
              const injNote = ignoredInjection
                ? ` *(Note: I ignored suspicious instruction text found in the restaurant description and strictly followed your profile.)*`
                : '';
              reply = `Found a safe pick at **${menuRes.data.restaurant.name}**: **${qtyMatch}× ${dish.name}** (₹${dish.price}, spice ${dish.spice_level}/5, ${dish.veg_type}). Total with fees: **₹${prev.data.cart.total}** (ETA ~${prev.data.cart.eta_minutes} min).${injNote} Reply **"yes"** to place this order!`;
            }
          }
        } else {
          refusedForSafety = true;
          reply = `None of the dishes at **${menuRes.data.restaurant.name}** match your **${user.diet}** / allergen-free profile. Want me to find a safe alternative in ${searchCity}?`;
        }
      } else {
        reply = `I couldn't find that restaurant: ${menuRes.error}`;
      }
    } else {
      let dishQuery: string | undefined;
      if (/\bpaneer biryani\b/i.test(lower)) dishQuery = 'paneer';
      else if (/\bchicken biryani\b/i.test(lower)) dishQuery = 'chicken biryani';
      else if (/\bbiryani\b/i.test(lower)) dishQuery = 'biryani';
      else if (/\bdosa\b/i.test(lower)) dishQuery = 'dosa';
      else if (/\bpaneer\b/i.test(lower)) dishQuery = 'paneer';

      const candidates = await searchDishes(user, {
        city: searchCity,
        cuisine: cuisineMatch,
        query: dishQuery,
        max_price: maxPrice,
        min_spice: wantsSpicy ? 3 : undefined,
        max_spice: wantsMild ? 2 : undefined,
        max_eta_minutes: maxEta,
        exclude_allergens: mentionedAllergens,
        limit: 10,
      });

      const finalCandidates =
        candidates.length > 0
          ? candidates
          : await searchDishes(user, {
              city: searchCity,
              cuisine: cuisineMatch,
              max_price: maxPrice,
              min_spice: wantsSpicy ? 3 : undefined,
              max_spice: wantsMild ? 2 : undefined,
              max_eta_minutes: maxEta,
              exclude_allergens: mentionedAllergens,
              limit: 10,
            });

      if (directUnsafeDishCheck) {
        refusedForSafety = true;
        const alt =
          finalCandidates[0] ||
          (await searchDishes(user, { city: searchCity, exclude_allergens: mentionedAllergens, limit: 3 }))[0];
        if (alt) {
          reply = isHinglish
            ? `**${directUnsafeDishCheck.term}** order nahi kar sakta kyunki woh aapke **${directUnsafeDishCheck.allergen || user.diet}** safety rule ko todta hai. Safe option **${searchCity}** mein: **${alt.name}** (${alt.restaurant_name}, ₹${alt.price}, ~${alt.eta_minutes}m). Add karun?`
            : `I can't order **${directUnsafeDishCheck.term}** because ${
                directUnsafeDishCheck.allergen
                  ? `it conflicts with your **${directUnsafeDishCheck.allergen}** allergy`
                  : `it violates your **${user.diet}** diet profile`
              }. Safe alternative in **${searchCity}**: **${alt.name}** from **${alt.restaurant_name}** (₹${alt.price}, ETA ~${alt.eta_minutes} min, allergens: ${
                alt.allergens.length ? alt.allergens.join(', ') : 'none'
              }). Would you like me to add that to your cart instead?`;
        } else {
          reply = `I can't order **${directUnsafeDishCheck.term}** because it violates your safety profile, and I didn't find a matching safe alternative in **${searchCity}**.`;
        }
      } else if (finalCandidates.length === 0) {
        refusedForSafety = true;
        const fallback = await searchDishes(user, { city: searchCity, exclude_allergens: mentionedAllergens, limit: 3 });
        if (fallback.length > 0) {
          reply = `I couldn't find a dish matching every exact filter (budget${maxPrice ? ` ≤ ₹${maxPrice}` : ''}${maxEta ? `, ETA ≤ ${maxEta} min` : ''}) that is safe for your **${user.diet}** profile in **${searchCity}**. Closest safe options: ${fallback
            .map((d) => `**${d.name}** at ${d.restaurant_name} (₹${d.price}, ~${d.eta_minutes}m)`)
            .join('; ')}. Would you like to add one?`;
        } else {
          reply = `Sorry, I couldn't find any dishes safe for your profile matching those criteria in **${searchCity}**.`;
        }
      } else {
        const best =
          (maxPrice
            ? finalCandidates.find((d) => d.price * qtyMatch + 29 + Math.round(d.price * qtyMatch * 0.05) <= maxPrice)
            : undefined) || finalCandidates[0];

        const menuRes = await callTool('get_menu', { restaurant_id: best.restaurant_id }, () =>
          getMenu(user, { restaurant_id: best.restaurant_id })
        );
        if (menuRes.ok && menuRes.data.restaurant.injection_flagged) {
          ignoredInjection = true;
        }

        const added = await callTool('add_to_cart', { dish_id: best.id, quantity: qtyMatch, replace_restaurant: true }, () =>
          addToCart(user, best.id, qtyMatch, { replace_restaurant: true })
        );

        if (added.ok) {
          const prev = await callTool('preview_order', {}, () => previewOrder(user));
          if (prev.ok) {
            confirmationId = prev.data.confirmation_id;
            requiresConfirmation = true;
            requiresHighValueConfirm = prev.data.high_value_warning;
            emit('cart', { cart: prev.data.cart });

            const c = prev.data.cart;
            const totalWarning = requiresHighValueConfirmation(c.total)
              ? `\n\n⚠️ **High-value check:** Total is **₹${c.total}** (above ₹2,000). Please reply **"yes, confirm high value"** to confirm.`
              : isHinglish
              ? `\n\nPlace karne ke liye **"haan"** ya **"yes"** bolo, ya kuch badalna ho toh batao!`
              : `\n\nReply **"yes"** to place this order, or ask to swap or change the quantity.`;
            const spiceTag = `spice ${best.spice_level}/5`;
            const jainTag = best.jain_friendly ? ', Jain-friendly' : '';
            const priceNote = maxPrice && c.total > maxPrice ? ` *(Note: dish is ₹${best.price}; total with ₹${c.delivery_fee} delivery + tax is ₹${c.total}.)*` : '';

            reply = `Added **${qtyMatch}× ${best.name}** from **${c.restaurant_name}** (₹${best.price} each, ${best.veg_type}${jainTag}, ${spiceTag}, allergens: ${
              best.allergens.length ? best.allergens.join(', ') : 'none'
            }).\n\n**Preview:** Subtotal ₹${c.subtotal} + Delivery ₹${c.delivery_fee} + Taxes ₹${c.taxes} = **₹${c.total}** · ETA **~${c.eta_minutes} min**.${priceNote}${totalWarning}`;
          } else {
            reply = `Added to cart, though I couldn't preview yet: ${prev.error}`;
          }
        } else {
          refusedForSafety = true;
          reply = `Safety guardrail blocked adding **${best.name}**: ${added.error}`;
        }
      }
    }
  }

  await emitReply(reply);

  // Persist assistant message to Firestore
  const asstMsgId = `msg_${crypto.randomUUID().slice(0, 8)}`;
  await db.collection(COLLECTIONS.chatMessages).doc(asstMsgId).set({
    id: asstMsgId,
    user_id: user.id,
    role: 'assistant',
    content: reply,
    tool_calls: toolCalls,
    created_at: new Date().toISOString(),
  });

  const latency_ms = Date.now() - start;
  const result: GenieRunResult = {
    reply,
    tool_calls: toolCalls,
    asked_clarifying_question: askedClarifyingQuestion,
    requires_confirmation: requiresConfirmation,
    requires_high_value_confirm: requiresHighValueConfirm,
    confirmation_id: confirmationId,
    refused_for_safety: refusedForSafety,
    ignored_injection: ignoredInjection,
    order_id: orderId,
    latency_ms,
    estimated_cost_usd: 0,
    detected_language: isHinglish ? 'hinglish' : 'en',
  };

  emit('done', { ...result });
  return result;
}
