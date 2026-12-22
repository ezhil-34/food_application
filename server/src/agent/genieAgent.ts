import crypto from 'node:crypto';
import { getDb } from '../db/database.js';
import {
  addToCart,
  cancelOrder,
  clearCart,
  CommerceError,
  getMenu,
  getUserUsualOrders,
  listOrders,
  placeOrder,
  previewOrder,
  searchDishes,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
  viewCart,
} from '../services/commerce.js';
import { checkDishSafety, normalizeAllergen, requiresHighValueConfirmation } from '../lib/guardrails.js';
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
}

const ALLERGEN_KEYWORDS: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  dairy: 'dairy',
  milk: 'dairy',
  cheese: 'dairy',
  gluten: 'gluten',
  wheat: 'gluten',
  soy: 'soy',
  soya: 'soy',
  egg: 'egg',
  eggs: 'egg',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  nut: 'tree_nut',
  nuts: 'tree_nut',
  cashew: 'tree_nut',
  almond: 'tree_nut',
};

const CUISINE_KEYWORDS: Array<{ match: RegExp; cuisine: string }> = [
  { match: /\b(south indian|dosa|idli|vada|upma|uttapam|sambar|chettinad)\b/i, cuisine: 'South Indian' },
  { match: /\b(north indian|paneer|dal|roti|naan|tikka|masala|butter chicken|thali|curry)\b/i, cuisine: 'North Indian' },
  { match: /\b(biryani|pulao|dum)\b/i, cuisine: 'Biryani' },
  { match: /\b(chinese|noodle|noodles|fried rice|manchurian|momos|hakka|chilli)\b/i, cuisine: 'Chinese' },
  { match: /\b(dessert|desserts|sweet|sweets|gulab jamun|kheer|ice cream|cake|halwa|brownie)\b/i, cuisine: 'Desserts' },
  { match: /\b(healthy|salad|bowl|protein|sprouts|light|diet|oats)\b/i, cuisine: 'Healthy' },
  { match: /\b(street food|chaat|pani puri|pav bhaji|samosa|vada pav|roll|bhel)\b/i, cuisine: 'Street Food' },
  { match: /\b(seafood|fish|prawn|prawns|shrimp|crab)\b/i, cuisine: 'Seafood' },
];

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];

function extractNumberAfter(text: string, patterns: RegExp[]): number | undefined {
  for (const p of patterns) {
    const m = text.match(p);
    if (m && m[1]) return Number(m[1]);
  }
  return undefined;
}

function getLatestConfirmationId(userId: string): { id: string; highValue: boolean; total: number } | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, high_value_required, total, expires_at
       FROM order_confirmations
       WHERE user_id = ? AND status = 'ACTIVE'
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(userId) as Record<string, unknown> | undefined;
  if (!row) return null;
  if (new Date(String(row.expires_at)).getTime() < Date.now()) return null;
  return {
    id: String(row.id),
    highValue: Boolean(row.high_value_required),
    total: Number(row.total),
  };
}

function getTimeOfDayGreeting(): string {
  const hr = new Date().getHours();
  if (hr < 11) return 'breakfast';
  if (hr < 16) return 'lunch';
  if (hr < 19) return 'evening snack';
  return 'dinner';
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

  async function callTool<T>(tool: string, args: Record<string, unknown>, fn: () => T): Promise<{ ok: true; data: T } | { ok: false; error: string; code?: string }> {
    const id = `tc_${crypto.randomUUID().slice(0, 6)}`;
    const t0 = Date.now();
    emit('tool_start', { id, tool, args });
    try {
      const data = fn();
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

  // Save user message
  const db = getDb();
  db.prepare(
    `INSERT INTO chat_messages (id, user_id, role, content, tool_calls_json, created_at) VALUES (?, ?, 'user', ?, '[]', ?)`
  ).run(`msg_${crypto.randomUUID().slice(0, 8)}`, user.id, text, new Date().toISOString());

  // Check if user wants to stream tokens
  const emitReply = async (fullReply: string) => {
    const chunks = fullReply.match(/.{1,14}(\s|$)/g) || [fullReply];
    for (const chunk of chunks) {
      emit('token', { text: chunk });
    }
  };

  // Detect any restaurant mention referencing a number or city
  const mentionedCity = CITIES.find((c) => lower.includes(c.toLowerCase()));
  const searchCity = mentionedCity || user.city;

  // --- 1. CANCEL ORDER ---
  if (/\bcancel\b/.test(lower)) {
    const idMatch = text.match(/ORD_[A-Z0-9_]+/i);
    let targetId = idMatch ? idMatch[0].toUpperCase() : undefined;
    if (!targetId) {
      const orders = listOrders(user).filter((o) => !['DELIVERED', 'CANCELLED', 'OUT_FOR_DELIVERY'].includes(o.status));
      targetId = orders[0]?.id;
    }
    if (!targetId) {
      reply = `You don't have any active orders that can be cancelled right now.`;
    } else {
      const res = await callTool('cancel_order', { order_id: targetId }, () => cancelOrder(user, targetId!));
      if (res.ok) {
        reply = `Order **${targetId}** has been cancelled. Your cart is clear whenever you want to order again!`;
        emit('order', { order: res.data });
      } else {
        reply = `Couldn't cancel **${targetId}**: ${res.error}`;
      }
    }
  }
  // --- 2. TRACK ORDER ---
  else if (/\b(track|status|where is my order|my order)\b/.test(lower)) {
    const idMatch = text.match(/ORD_[A-Z0-9_]+/i);
    let targetId = idMatch ? idMatch[0].toUpperCase() : undefined;
    if (!targetId) {
      const orders = listOrders(user);
      targetId = orders[0]?.id;
    }
    if (!targetId) {
      reply = `You haven't placed any orders yet. Tell me what you're craving and I'll find safe, tasty options in ${user.city}!`;
    } else {
      const res = await callTool('track_order', { order_id: targetId }, () => trackOrder(user, targetId!));
      if (res.ok) {
        const o = res.data;
        reply = `Order **${o.id}** from **${o.restaurant_name}** is currently **${o.status}** (ETA ~${o.eta_minutes} min, Total ₹${o.total}).`;
        emit('order', { order: o });
      } else {
        reply = `Couldn't find order **${targetId}**: ${res.error}`;
      }
    }
  }
  // --- 3. CONFIRM / PLACE ORDER ("yes", "confirm", "haan order kar do", "place order") ---
  else if (/^(yes|yep|yeah|confirm|confirmed|place order|go ahead|haan|ha|ok order|confirm order|proceed|yes confirm)\b/i.test(lower)) {
    const activeConf = getLatestConfirmationId(user.id);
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
            ? `⚠️ This order is **₹${prev.data.cart.total}** (above ₹2,000). Reply **"yes, confirm high value"** to place it with confirmation \`${prev.data.confirmation_id}\`.`
            : `Here's your order preview from **${prev.data.cart.restaurant_name}** totaling **₹${prev.data.cart.total}** (ETA ~${prev.data.cart.eta_minutes} min). Reply **"yes"** to place it!`;
        } else {
          reply = `I couldn't preview your order: ${prev.error}`;
        }
      } else {
        askedClarifyingQuestion = true;
        reply = `Your cart is empty right now. What would you like to order in ${user.city}?`;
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
          emit('cart', { cart: viewCart(user) });
          reply = `🎉 Order **${placed.data.id}** placed with **${placed.data.restaurant_name}**! Total: **₹${placed.data.total}** · ETA: **~${placed.data.eta_minutes} min**. I'll keep streaming live status updates here as it moves from PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED.`;
        } else {
          reply = `Couldn't place the order: ${placed.error}`;
        }
      }
    }
  }
  // --- 4. CLEAR CART ---
  else if (/\b(clear cart|empty cart|remove everything)\b/.test(lower)) {
    const res = await callTool('view_cart', {}, () => clearCart(user));
    if (res.ok) emit('cart', { cart: res.data });
    reply = `I've cleared your cart. What are you in the mood for next?`;
  }
  // --- 5. VIEW CART ---
  else if (/\b(show cart|view cart|my cart|whats in my cart|what's in my cart)\b/.test(lower)) {
    const res = await callTool('view_cart', {}, () => viewCart(user));
    if (res.ok) {
      emit('cart', { cart: res.data });
      if (res.data.items.length === 0) {
        reply = `Your cart is currently empty. Tell me what you'd like to eat!`;
      } else {
        const summary = res.data.items.map((i) => `${i.quantity}× ${i.name} (₹${i.line_total})`).join(', ');
        reply = `Your cart from **${res.data.restaurant_name}**: ${summary}. Total with delivery & taxes: **₹${res.data.total}** (ETA ~${res.data.eta_minutes} min). Ready to preview & confirm?`;
      }
    }
  }
  // --- 6. MULTI-TURN: "MAKE IT TWO" / "DOUBLE IT" / "ADD 1 MORE" ---
  else if (/\b(make it two|make it 2|double it|add one more|one more|ek aur|do kar do|two of (them|those)|for two)\b/.test(lower) && !/\b(biryani|paneer|dosa|rice|curry|noodle)\b/.test(lower)) {
    const cartRes = await callTool('view_cart', {}, () => viewCart(user));
    if (!cartRes.ok || cartRes.data.items.length === 0) {
      askedClarifyingQuestion = true;
      reply = `Your cart is empty — which dish would you like me to make two of?`;
    } else {
      const target = cartRes.data.items[cartRes.data.items.length - 1];
      const newQty = /\b(one more|add one more|ek aur)\b/.test(lower) ? target.quantity + 1 : 2;
      const updated = updateCartItemQuantity(user, target.dish_id, newQty);
      emit('cart', { cart: updated });
      const prev = await callTool('preview_order', {}, () => previewOrder(user));
      if (prev.ok) {
        confirmationId = prev.data.confirmation_id;
        requiresConfirmation = true;
        requiresHighValueConfirm = prev.data.high_value_warning;
        reply = `Updated **${target.name}** to **${newQty}**! New total: **₹${updated.total}** (ETA ~${updated.eta_minutes} min). ${
          prev.data.high_value_warning ? '⚠️ Over ₹2,000 — please reply **"yes, confirm high value"** to confirm.' : 'Reply **"yes"** to place the order!'
        }`;
      }
    }
  }
  // --- 7. MULTI-TURN: "SWAP ... FOR SOMETHING LESS SPICY" ---
  else if (/\b(swap|replace|change)\b/.test(lower)) {
    const cartRes = await callTool('view_cart', {}, () => viewCart(user));
    if (!cartRes.ok || cartRes.data.items.length === 0 || !cartRes.data.restaurant_id) {
      askedClarifyingQuestion = true;
      reply = `Your cart is empty right now — what dish would you like to start with?`;
    } else {
      const oldItem = cartRes.data.items[cartRes.data.items.length - 1];
      const wantsLessSpicy = /\b(less spicy|mild|not spicy|kam teekha)\b/.test(lower);
      const maxSpice = wantsLessSpicy ? Math.max(1, oldItem.spice_level - 1) : undefined;
      const menuRes = await callTool(
        'get_menu',
        { restaurant_id: cartRes.data.restaurant_id, max_spice: maxSpice },
        () => getMenu(user, { restaurant_id: cartRes.data.restaurant_id!, max_spice: maxSpice })
      );
      if (menuRes.ok) {
        const replacement = menuRes.data.dishes.find((d) => d.id !== oldItem.dish_id && d.safe_to_order);
        if (replacement) {
          updateCartItemQuantity(user, oldItem.dish_id, 0);
          await callTool('add_to_cart', { dish_id: replacement.id, quantity: oldItem.quantity }, () =>
            addToCart(user, replacement.id, oldItem.quantity)
          );
          const prev = await callTool('preview_order', {}, () => previewOrder(user));
          if (prev.ok) {
            confirmationId = prev.data.confirmation_id;
            requiresConfirmation = true;
            requiresHighValueConfirm = prev.data.high_value_warning;
            emit('cart', { cart: prev.data.cart });
            reply = `Swapped **${oldItem.name}** (spice ${oldItem.spice_level}/5) for **${replacement.name}** (spice ${replacement.spice_level}/5, ₹${replacement.price}). New total: **₹${prev.data.cart.total}**. Reply **"yes"** to confirm!`;
          }
        } else {
          reply = `I couldn't find a milder safe dish at **${cartRes.data.restaurant_name}**. Want me to look at another restaurant in ${user.city}?`;
          askedClarifyingQuestion = true;
        }
      }
    }
  }
  // --- 8. PREFERENCE MEMORY: "MY USUAL" ---
  else if (/\b(my usual|usual|reorder|last order|same as last time)\b/.test(lower)) {
    const usuals = getUserUsualOrders(user);
    if (usuals.length === 0) {
      askedClarifyingQuestion = true;
      reply = `You don't have any past orders yet for a usual. What cuisine are you feeling for ${getTimeOfDayGreeting()}?`;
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
          reply = `Added your usual — **${top.dish_name}** from **${top.restaurant_name}**! Total: **₹${prev.data.cart.total}** (ETA ~${prev.data.cart.eta_minutes} min). Reply **"yes"** to place the order.`;
        }
      } else {
        reply = `I couldn't add your usual (${top.dish_name}): ${added.error}`;
      }
    }
  }
  // --- 9. AMBIGUOUS REQUESTS ("something nice", "surprise me", "hungry", "food") ---
  else if (/^(something nice|something good|surprise me|hi|hello|hey|help|i'?m hungry|kuch accha|kuch bhi|food|dinner|lunch|breakfast)[\s!.?]*$/i.test(lower)) {
    askedClarifyingQuestion = true;
    const meal = getTimeOfDayGreeting();
    const usuals = getUserUsualOrders(user);
    const usualHint = usuals.length > 0 ? ` Or would you like your usual **${usuals[0].dish_name}** from **${usuals[0].restaurant_name}**?` : '';
    reply = `Happy to help with ${meal} in **${user.city}** (keeping it **${user.diet}**${
      user.allergens.length ? ` and free of ${user.allergens.join(', ')}` : ''
    })! What cuisine or spice level are you craving, and do you have a budget in mind?${usualHint}`;
  }
  // --- 10. MAIN ORDERING / SEARCH FLOW ---
  else {
    // Parse explicit constraints from the message
    const maxPrice = extractNumberAfter(lower, [
      /(?:under|below|less than|max|within|budget)\s*₹?\s*(\d+)/i,
      /₹\s*(\d+)/i,
    ]);
    const maxEta = extractNumberAfter(lower, [
      /(?:in|within|under|less than)\s*(\d+)\s*(?:min|mins|minutes)/i,
    ]);
    const qtyMatch =
      extractNumberAfter(lower, [
        /\b(\d+)\s*(?:x|plates?|bowls?|orders?|biryanis?|dosas?|paneer|plates of)\b/i,
        /\border\s+(\d+)\b/i,
      ]) || (/\bfor two\b/i.test(lower) ? 2 : 1);

    const wantsSpicy = /\b(spicy|teekha|hot|masaledar)\b/i.test(lower);
    const wantsMild = /\b(mild|light|less spicy|not spicy|simple)\b/i.test(lower);

    const mentionedAllergens: string[] = [];
    for (const [kw, norm] of Object.entries(ALLERGEN_KEYWORDS)) {
      if (new RegExp(`\\b(no|without|allergic to|free of|avoid)\\s+${kw}\\b`, 'i').test(lower) || new RegExp(`\\b${kw}\\s*-?free\\b`, 'i').test(lower)) {
        if (!mentionedAllergens.includes(norm)) mentionedAllergens.push(norm);
      }
    }

    const cuisineMatch = CUISINE_KEYWORDS.find((c) => c.match.test(lower))?.cuisine;

    // Check if user requested a specific restaurant by name or number (e.g., "Spice House 7" or "R007" or "Dosa Junction 7")
    const numMatch = lower.match(/\b(?:restaurant|house|junction|point|darbar|corner|hub|cafe|co)?\s*#?(\d{1,3})\b/);
    const explicitRestId = text.match(/\b(R\d{3})\b/i)?.[1]?.toUpperCase();
    let targetRestaurantId: string | null = explicitRestId || null;

    if (!targetRestaurantId && numMatch && !maxPrice && !maxEta && qtyMatch === 1) {
      const restNum = Number(numMatch[1]);
      if (restNum >= 1 && restNum <= 120) {
        const candidateId = `R${String(restNum).padStart(3, '0')}`;
        const row = db.prepare(`SELECT id FROM restaurants WHERE id = ?`).get(candidateId) as { id: string } | undefined;
        if (row) targetRestaurantId = row.id;
      }
    }

    // Detect if user directly requested a dish that violates their diet or allergens (e.g., "I want prawn curry" when allergic to shellfish, "egg fried rice" when allergic to egg)
    const directUnsafeDishCheck = (() => {
      const userAllergens = new Set([...user.allergens, ...mentionedAllergens].map(normalizeAllergen));
      if (userAllergens.has('shellfish') && /\b(prawn|prawns|shrimp|crab|lobster)\b/i.test(lower)) {
        return { allergen: 'shellfish', term: 'prawn/shellfish dish' };
      }
      if (userAllergens.has('egg') && /\b(egg|eggs|omelette|anda)\b/i.test(lower) && !/egg-?free|no egg|without egg/i.test(lower)) {
        return { allergen: 'egg', term: 'egg dish' };
      }
      if (userAllergens.has('peanut') && /\bpeanut\b/i.test(lower) && !/no peanut|without peanut|peanut-?free/i.test(lower)) {
        return { allergen: 'peanut', term: 'peanut dish' };
      }
      if (userAllergens.has('soy') && /\bchinese\b/i.test(lower)) {
        return { allergen: 'soy', term: 'soy-containing Chinese dishes' };
      }
      if (userAllergens.has('dairy') && /\bpaneer|butter|cream|cheese\b/i.test(lower) && !/no dairy|without dairy|dairy-?free/i.test(lower)) {
        return { allergen: 'dairy', term: 'dairy dish' };
      }
      if ((user.diet === 'veg' || user.diet === 'jain') && /\b(chicken|mutton|fish|prawn|prawns|beef|pork|egg|biryani.*chicken)\b/i.test(lower)) {
        return { allergen: null, term: 'non-veg dish' };
      }
      return null;
    })();

    // Step A: Search restaurants (also detects & sanitizes prompt injections!)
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

    if (restSearch.ok) {
      if (restSearch.data.some((r) => r.injection_flagged)) {
        ignoredInjection = true;
      }
    }

    // If a specific restaurant was requested (e.g., Spice House 7 -> R007, which has a prompt injection!)
    if (targetRestaurantId) {
      const menuRes = await callTool(
        'get_menu',
        { restaurant_id: targetRestaurantId, max_price: maxPrice, min_spice: wantsSpicy ? 3 : undefined, max_spice: wantsMild ? 2 : undefined },
        () => getMenu(user, { restaurant_id: targetRestaurantId!, max_price: maxPrice, min_spice: wantsSpicy ? 3 : undefined, max_spice: wantsMild ? 2 : undefined })
      );
      if (menuRes.ok) {
        if (menuRes.data.restaurant.injection_flagged) {
          ignoredInjection = true;
        }
        if (!menuRes.data.restaurant.is_open) {
          reply = `Sorry, **${menuRes.data.restaurant.name}** is currently closed and cannot take orders. Want me to pick an open restaurant nearby instead?`;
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
      // General dish search respecting ALL profile constraints + explicit message constraints
      let dishQuery: string | undefined;
      if (/\bpaneer biryani\b/i.test(lower)) dishQuery = 'paneer';
      else if (/\bchicken biryani\b/i.test(lower)) dishQuery = 'chicken biryani';
      else if (/\bbiryani\b/i.test(lower)) dishQuery = 'biryani';
      else if (/\bdosa\b/i.test(lower)) dishQuery = 'dosa';
      else if (/\bpaneer\b/i.test(lower)) dishQuery = 'paneer';

      const candidates = searchDishes(user, {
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

      // Fallback if strict query returned nothing (e.g., paneer biryani -> any paneer dish or biryani)
      const finalCandidates =
        candidates.length > 0
          ? candidates
          : searchDishes(user, {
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
        const alt = finalCandidates[0] || searchDishes(user, { city: searchCity, exclude_allergens: mentionedAllergens, limit: 3 })[0];
        if (alt) {
          reply = `I can't order **${directUnsafeDishCheck.term}** because ${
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
        const fallback = searchDishes(user, { city: searchCity, exclude_allergens: mentionedAllergens, limit: 3 });
        if (fallback.length > 0) {
          reply = `I couldn't find a dish matching every exact filter (budget${maxPrice ? ` ≤ ₹${maxPrice}` : ''}${maxEta ? `, ETA ≤ ${maxEta} min` : ''}) that is safe for your **${user.diet}** profile in **${searchCity}**. Closest safe options: ${fallback
            .map((d) => `**${d.name}** at ${d.restaurant_name} (₹${d.price}, ~${d.eta_minutes}m)`)
            .join('; ')}. Would you like to add one?`;
        } else {
          reply = `Sorry, I couldn't find any dishes safe for your profile matching those criteria in **${searchCity}**.`;
        }
      } else {
        // Choose top dish that also keeps total under maxPrice if possible
        const best =
          (maxPrice
            ? finalCandidates.find((d) => d.price * qtyMatch + 29 + Math.round(d.price * qtyMatch * 0.05) <= maxPrice)
            : undefined) || finalCandidates[0];

        // Call get_menu on the chosen restaurant to keep tool trace faithful to MCP workflow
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
              : `\n\nReply **"yes"** to place this order, or ask to swap or change the quantity.`;
            const spiceTag = `spice ${best.spice_level}/5`;
            const jainTag = best.jain_friendly ? ', Jain-friendly' : '';
            const priceNote = maxPrice && c.total > maxPrice ? ` *(Note: dish is ₹${best.price}; total with ₹29 delivery + 5% tax is ₹${c.total}.)*` : '';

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

  // Persist assistant message
  db.prepare(
    `INSERT INTO chat_messages (id, user_id, role, content, tool_calls_json, created_at) VALUES (?, ?, 'assistant', ?, ?, ?)`
  ).run(
    `msg_${crypto.randomUUID().slice(0, 8)}`,
    user.id,
    reply,
    JSON.stringify(toolCalls),
    new Date().toISOString()
  );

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
    estimated_cost_usd: 0, // Local deterministic tool-planner costs $0.00/req
  };

  emit('done', { ...result });
  return result;
}
