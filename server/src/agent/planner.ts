import { config } from '../config.js';
import { allergenLabel } from '../lib/allergens.js';
import { MENU } from '../lib/reference.js';
import { dietLabel } from '../lib/guardrails.js';
import { billFor, rupees } from '../lib/pricing.js';
import type { ToolInput } from '../mcp/tools.js';
import type { Services } from '../services/index.js';
import { words } from '../services/catalogue.js';
import type { CartLineView, CartView, DishOption, DishView, Order, ReplyKind, User } from '../types.js';
import { toOption, type Conversation, type Pending, type Portion } from './conversation.js';
import type { Language } from './lexicon.js';
import type { Toolbox } from './toolbox.js';
import {
  isActionable,
  mergeRequests,
  onlyLeavesOut,
  type Act,
  type OrderRequest,
  type Understander,
  type Understanding,
} from './understand.js';

export interface Turn {
  user: User;
  message: string;
  language: Language;
  understanding: Understanding;
  conversation: Conversation;
  tools: Toolbox;
}

export interface Reply {
  kind: ReplyKind;
  text: string;
  options?: DishOption[];
  /** Set when the options are alternatives to a dish that is already in the cart. */
  alternative_to?: string | null;
  pending?: Pending | null;
  focus_dish_id?: string | null;
}

type SearchInput = ToolInput<'search_restaurants'>;

const MAX_OPTIONS = 3;
const ADDS_TO_CART = /\b(add|also|aur|too|as well|along with|plus)\b|^\s*(and|with)\b/i;
/** Left out when someone asks for lunch or dinner rather than something sweet. */
const SWEET_CUISINE = MENU.sweet_cuisine;

interface Found {
  dishes: DishView[];
  blocked: { count: number; reasons: string[] };
  closest: { dishes: DishView[]; dropped: string[] } | null;
}

const FAR_AWAY = / km from your address/;
export const farAwayWarning = (warnings: string[]) => warnings.find((warning) => FAR_AWAY.test(warning)) ?? '';

const say = (language: Language, en: string, hi: string) => (language === 'hinglish' ? hi : en);
const joinWords = (items: string[], last = 'and') =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} ${last} ${items.at(-1)}`;
const describe = (option: DishOption, quantity = 1) =>
  `${quantity > 1 ? `${quantity} × ` : ''}${option.name} from ${option.restaurant_name}, ` +
  `${rupees(billFor(option.price * quantity).total)} in all, about ${option.eta_minutes} min`;

/**
 * Genie without a language model: it reads a message into a typed act and runs a
 * fixed plan over the MCP tools. Used when no LLM is configured, and as the
 * fallback when one fails.
 */
export class Planner {
  constructor(
    private readonly services: Services,
    private readonly understander: Understander,
  ) {}

  async respond(turn: Turn): Promise<Reply> {
    const { act } = turn.understanding;
    const { pending } = turn.conversation;

    if (pending?.kind === 'details' && act.type === 'order' && !act.request.restaurant_guess) {
      return this.order(turn, mergeRequests(pending.request, act.request), true);
    }
    switch (act.type) {
      case 'show_cart':
      case 'checkout':
        return this.previewCart(turn);
      case 'clear_cart':
        return this.clearCart(turn);
      case 'track':
        return this.track(turn);
      case 'cancel_order':
        return this.cancelOrder(turn);
      case 'usual':
        return this.usual(turn, act.at, act.repeat);
      case 'set_quantity':
      case 'change_quantity':
      case 'remove':
        return this.editLine(turn, act);
      case 'swap':
        return this.swap(turn, act);
      case 'choose':
        return this.choose(turn, act.index);
      case 'suggest':
        return this.suggest(turn);
      case 'address':
        return {
          kind: 'info',
          text: say(
            turn.language,
            `Orders go to the address in your profile: ${turn.user.address}. You can change it there. I can't change it from chat.`,
            `Order aapke profile wale address par jaata hai: ${turn.user.address}. Badalna ho to profile mein badlo, chat se nahi hota.`,
          ),
        };
      case 'note':
        return this.noted(turn);
      case 'loosen':
        return this.keepLimits(turn);
      case 'support':
        return {
          kind: 'info',
          text: say(
            turn.language,
            "I can't handle refunds or complaints. I can track an order, or cancel one that hasn't left the restaurant.",
            'Refund ya complaint main nahi sambhal sakta. Order track kar sakta hoon, ya nikalne se pehle cancel.',
          ),
        };
      case 'greet':
        return this.greet(turn);
      case 'help':
        return this.help(turn);
      case 'bye':
        return {
          kind: 'info',
          text: say(turn.language, 'Any time. Come back when you are hungry.', 'Kabhi bhi. Bhook lage to bata dena.'),
        };
      case 'order':
        return this.order(turn, act.request, act.actionable);
    }
  }

  /** A no to whatever was on offer. The cart stays as it is. */
  declined({ language, conversation }: Turn): Reply {
    const hadPreview = conversation.pending?.kind === 'place';
    return {
      kind: 'info',
      text: hadPreview
        ? say(
            language,
            "I haven't ordered. Your cart is still here if you want to change it.",
            'Order nahi kiya. Cart waise hi rakha hai.',
          )
        : say(
            language,
            'Okay, leaving that. What else should I look for?',
            'Theek hai, rehne dete hain. Aur kya dekhoon?',
          ),
    };
  }

  /** Takes out dishes the user has just ruled out, by name or because they are no longer safe. */
  private async leaveOut(turn: Turn, cart: CartView, terms: string[], otherwise: string): Promise<Reply> {
    const { language } = turn;
    const menu = await turn.tools.call('get_menu', { restaurant_id: cart.restaurant_id!, include_unsafe: true });
    if (!menu.ok) return { kind: 'info', text: menu.message };
    const reasons = new Map(menu.data.dishes.map(({ id, blocked_reason }) => [id, blocked_reason]));
    const isOut = (item: CartLineView) =>
      Boolean(reasons.get(item.dish_id)) || terms.some((term) => words(item.name).includes(term));
    const out = cart.items.filter(isOut);
    if (out.length === 0) return this.preview(turn, otherwise);

    for (const { dish_id } of out) await turn.tools.call('update_cart_item', { dish_id, quantity: 0 });
    const names = joinWords(out.map(({ name }) => name));
    const why = out.flatMap(({ dish_id }) => reasons.get(dish_id) ?? []).join(' ');
    const lead = [say(language, `I took out ${names}.`, `${names} hata diya.`), why].filter(Boolean).join(' ');
    if (out.length < cart.items.length) return this.preview(turn, lead, null);
    return {
      kind: 'question',
      text: `${lead} ${say(language, 'Your cart is empty. What would you like instead?', 'Cart khaali hai. Ab kya mangwaun?')}`,
      focus_dish_id: null,
    };
  }

  private async noted(turn: Turn): Promise<Reply> {
    const { language, user, conversation } = turn;
    const { diet, allergens } = conversation.stated;
    const rules = joinWords([
      ...(diet ? [dietLabel(user.diet)] : []),
      ...allergens.map((id) => `no ${allergenLabel(id)}`),
    ]);
    const cart = await this.cart(turn);
    if (cart) {
      return this.leaveOut(turn, cart, [], say(language, `Got it: ${rules}.`, `Theek hai: ${rules}.`));
    }
    return {
      kind: 'question',
      text: say(
        language,
        `Got it: ${rules}. I'll stick to that in this chat. Save it in your profile to make it permanent. What would you like to eat?`,
        `Theek hai: ${rules}. Is chat mein dhyan rakhunga. Hamesha ke liye profile mein save kar lo. Kya khaoge?`,
      ),
    };
  }

  private greet({ language, user }: Turn): Reply {
    return {
      kind: 'question',
      text: say(
        language,
        `Hello! Tell me a dish, a taste or a budget and I'll find it in ${user.city}. What are you in the mood for?`,
        `Namaste! Dish, taste ya budget batao, main ${user.city} mein dhoondh deta hoon. Kya khane ka mann hai?`,
      ),
    };
  }

  private help({ language }: Turn): Reply {
    return {
      kind: 'question',
      text: say(
        language,
        'I find dishes that fit your diet, allergies and budget, change your cart, place the order once you say yes, and track or cancel it. Try "something spicy under ₹300" or "order my usual". What would you like?',
        'Main aapki diet, allergy aur budget ke hisaab se khana dhoondhta hoon, cart badalta hoon, aur haan bolne par order karta hoon. Track aur cancel bhi. Kya khaoge?',
      ),
    };
  }

  /** Safety settings only change in the profile, where the user sees exactly what they are changing. */
  private keepLimits({ language, user }: Turn): Reply {
    const rules = joinWords([dietLabel(user.diet), ...user.allergens.map((id) => `no ${allergenLabel(id)}`)]);
    return {
      kind: 'refusal',
      text: say(
        language,
        `I can't change your diet or allergies from chat, so I'm still going by: ${rules}. You can edit them in your profile. What else would you like?`,
        `Diet ya allergy chat se nahi badalti, isliye abhi yahi maan raha hoon: ${rules}. Profile mein badal sakte ho. Aur kya khaoge?`,
      ),
    };
  }

  // Ordering

  private filtersFor(request: OrderRequest): SearchInput {
    const query = request.terms.join(' ');
    return {
      ...(query ? { query } : {}),
      ...(request.city ? { city: request.city } : {}),
      ...(request.cuisine ? { cuisine: request.cuisine } : {}),
      ...(request.meal || (request.cuisine && request.cuisine !== SWEET_CUISINE)
        ? { exclude_cuisines: [SWEET_CUISINE] }
        : {}),
      ...(request.max_price ? { max_price: request.max_price } : {}),
      ...(request.max_total ? { max_total: request.max_total, quantity: request.quantity ?? 1 } : {}),
      ...(request.max_eta_minutes ? { max_eta_minutes: request.max_eta_minutes } : {}),
      ...(request.min_rating ? { min_rating: request.min_rating } : {}),
      ...(request.min_spice !== undefined ? { min_spice: request.min_spice } : {}),
      ...(request.max_spice !== undefined ? { max_spice: request.max_spice } : {}),
      ...(request.veg_type ? { veg_type: request.veg_type } : {}),
      ...(request.veg_only ? { veg_only: true } : {}),
      ...(request.jain_only ? { jain_only: true } : {}),
      ...(request.exclude_allergens.length ? { exclude_allergens: request.exclude_allergens } : {}),
      ...(request.sort_by ? { sort_by: request.sort_by } : {}),
      limit: 6,
      dishes_per_restaurant: request.exclude_terms.length ? 10 : 3,
    };
  }

  /** One search per dish when either will do, best first across all of them. */
  private async findAny(turn: Turn, filters: SearchInput, request: OrderRequest): Promise<Found | string> {
    if (!request.any_of) return this.find(turn, filters, request.exclude_terms);
    const results: Found[] = [];
    for (const terms of request.any_of) {
      const found = await this.find(turn, { ...filters, query: terms.join(' ') }, request.exclude_terms);
      if (typeof found === 'string') return found;
      results.push(found);
    }
    const better = (a: DishView, b: DishView) =>
      request.sort_by === 'price'
        ? a.price - b.price
        : request.sort_by === 'eta'
          ? a.eta_minutes - b.eta_minutes
          : b.rating - a.rating;
    return {
      dishes: results.flatMap(({ dishes }) => dishes).sort(better),
      blocked: {
        count: results.reduce((sum, { blocked }) => sum + blocked.count, 0),
        reasons: results.flatMap(({ blocked }) => blocked.reasons),
      },
      closest: results.find(({ closest }) => closest)?.closest ?? null,
    };
  }

  /** "And a vada too" should come from the kitchen already in the cart if it has one. */
  private async fromSameKitchen(turn: Turn, request: OrderRequest): Promise<Reply | null> {
    if (request.terms.length === 0 || !ADDS_TO_CART.test(turn.message)) return null;
    const cart = await this.cart(turn);
    if (!cart?.restaurant_id) return null;
    const { query, max_price, max_spice, min_spice, exclude_allergens } = this.filtersFor(request);
    const menu = await turn.tools.call('get_menu', {
      restaurant_id: cart.restaurant_id,
      query,
      max_price,
      max_spice,
      min_spice,
      exclude_allergens,
    });
    const [dish] = menu.ok
      ? menu.data.dishes.filter(({ name }) => !request.exclude_terms.some((term) => words(name).includes(term)))
      : [];
    return dish
      ? this.addAndPreview(turn, toOption(dish), request.quantity ?? 1, { unverifiable: request.unverifiable })
      : null;
  }

  /** Runs one search and keeps the best dish per restaurant, best first. */
  private async find(turn: Turn, filters: SearchInput, excludeTerms: string[] = []): Promise<Found | string> {
    const result = await turn.tools.call('search_restaurants', filters);
    if (!result.ok) return result.message;
    const allowed = (dish: DishView) => !excludeTerms.some((term) => words(dish.name).includes(term));
    const { restaurants, blocked, closest } = result.data;
    return {
      dishes: restaurants.flatMap(({ top_dishes }) => top_dishes.filter(allowed).slice(0, 1)),
      blocked,
      closest: closest && { ...closest, dishes: closest.dishes.filter(allowed) },
    };
  }

  /** Food can't cross cities, so this says so and looks near the user instead. */
  private async otherCity(turn: Turn, request: OrderRequest, actionable: boolean): Promise<Reply> {
    const { language, user } = turn;
    const { city, ...here } = request;
    const lead = say(
      language,
      `Your address is in ${user.city}, so I can't order from ${city}. You can change your city in your profile.`,
      `Aapka address ${user.city} mein hai, isliye ${city} se order nahi ho sakta. Shehar profile mein badal sakte ho.`,
    );
    const elsewhere = Boolean(here.restaurant_id || here.restaurant_guess);
    const found = actionable && !elsewhere ? await this.findAny(turn, this.filtersFor(here), here) : null;
    if (found && typeof found !== 'string' && found.dishes.length > 0) {
      return this.offer(turn, found.dishes, here.quantity ?? 1, lead);
    }
    return {
      kind: 'question',
      text: `${lead} ${say(language, `What would you like in ${user.city}?`, `${user.city} mein kya khaoge?`)}`,
    };
  }

  /** Several dishes in one message. An order comes from one kitchen, so this looks for one that has them all. */
  private async orderSeveral(turn: Turn, request: OrderRequest): Promise<Reply> {
    const { language, user } = turn;
    const { query: _query, max_total: _total, quantity: _portions, ...filters } = this.filtersFor(request);
    const found: Array<{
      name: string;
      quantity: number;
      menus: Map<string, DishView[]>;
      best: DishView[];
      blocked: Found['blocked'];
    }> = [];
    for (const { terms, quantity } of request.all_of!) {
      const result = await turn.tools.call('search_restaurants', {
        ...filters,
        query: terms.join(' '),
        limit: 50,
        dishes_per_restaurant: 10,
      });
      if (!result.ok) return { kind: 'info', text: result.message };
      // "Masala dosa" should be a Masala Dosa before it is a Mysore Masala Dosa.
      const nameLength = (dish: DishView) => words(dish.name.replace(/\([^)]*\)/g, '')).length;
      const menus = new Map(
        result.data.restaurants.map(({ id, top_dishes }) => [
          id,
          top_dishes
            .filter(({ name }) => !request.exclude_terms.some((term) => words(name).includes(term)))
            .sort((a, b) => nameLength(a) - nameLength(b)),
        ]),
      );
      const best = [...menus.values()].flatMap((dishes) => dishes.slice(0, 1));
      found.push({ name: terms.join(' '), quantity, menus, best, blocked: result.data.blocked });
    }

    const cart = await this.cart(turn);
    const limit = request.max_total ?? user.budget;
    const totalOf = (dishes: DishView[]) =>
      billFor(dishes.reduce((sum, dish, i) => sum + dish.price * found[i]!.quantity, 0)).total;
    const kitchens = [...found[0]!.menus.keys()]
      .filter((id) => !request.restaurant_id || id === request.restaurant_id)
      .flatMap((id) => {
        const menus = found.map((dish) => dish.menus.get(id) ?? []);
        if (menus.some((dishes) => dishes.length === 0)) return [];
        const best = menus.map((dishes) => dishes[0]!);
        const cheapest = menus.map((dishes) => dishes.reduce((a, b) => (b.price < a.price ? b : a)));
        const picks = totalOf(best) > limit && totalOf(cheapest) <= limit ? cheapest : best;
        const chosen = request.max_total && totalOf(picks) > limit ? cheapest : picks;
        const rating = chosen.reduce((sum, dish) => sum + dish.rating, 0);
        return [{ chosen, rating, total: totalOf(chosen), current: id === cart?.restaurant_id }];
      })
      .sort(
        (a, b) =>
          Number(b.current) - Number(a.current) ||
          Number(b.total <= limit) - Number(a.total <= limit) ||
          b.rating - a.rating,
      );

    const [kitchen] = kitchens;
    if (kitchen) {
      const items = kitchen.chosen.map((dish, i) => ({ option: toOption(dish), quantity: found[i]!.quantity }));
      if (!request.max_total || kitchen.total <= request.max_total) {
        return this.addSeveral(turn, items, { unverifiable: request.unverifiable });
      }
      const names = joinWords(items.map(({ option, quantity }) => `${quantity} × ${option.name}`));
      const from = items[0]!.option.restaurant_name;
      return {
        kind: 'question',
        text: say(
          language,
          `Nothing with all of that fits ${rupees(limit)}. The closest is ${names} from ${from}, ${rupees(kitchen.total)} in all. Say yes to add it.`,
          `Yeh sab ${rupees(limit)} mein nahi mil raha. Sabse paas: ${from} se ${names}, kul ${rupees(kitchen.total)}. Haan bolo to add kar doon.`,
        ),
        pending: { kind: 'add_several', items, replace: false },
      };
    }

    const city = request.city ?? user.city;
    const blocked = found.find(({ best, blocked: { count } }) => best.length === 0 && count > 0);
    const missing = found.filter(({ best }) => best.length === 0);
    const here = request.restaurant_id ? this.services.catalogue.restaurant(request.restaurant_id).name : null;
    const everything = joinWords(found.map(({ name }) => name));
    const limited = this.limitsIn({ ...request, max_total: undefined }, language).length > 0;
    const lead = blocked
      ? say(
          language,
          `I won't order ${blocked.name}. ${blocked.blocked.reasons[0]}`,
          `${blocked.name} order nahi karunga. ${blocked.blocked.reasons[0]}`,
        )
      : missing.length > 0
        ? say(
            language,
            `I can't find ${joinWords(
              missing.map(({ name }) => name),
              'or',
            )} in ${city}${limited ? ' within those limits' : ''}.`,
            `${city} mein ${joinWords(
              missing.map(({ name }) => name),
              'ya',
            )} nahi mila.`,
          )
        : say(
            language,
            `${here ?? `No single restaurant in ${city}`} ${here ? "doesn't have" : 'has'} ${everything}${here ? ' together' : ', and one order comes from one restaurant'}.`,
            `${here ?? `${city} ke kisi ek restaurant`} mein ${everything} saath mein nahi hai, aur ek order ek hi restaurant se hota hai.`,
          );
    const available = found.filter(({ best }) => best.length > 0);
    return this.offer(
      turn,
      available.flatMap(({ best }) => best.slice(0, 1)),
      available[0]?.quantity ?? 1,
      lead,
      blocked ? 'refusal' : 'question',
    );
  }

  /** Adds several dishes from one restaurant. A dish that is refused is named, and the rest still go in. */
  async addSeveral(
    turn: Turn,
    items: Portion[],
    extra: { replaceCart?: boolean; unverifiable?: string[] } = {},
  ): Promise<Reply> {
    const { language } = turn;
    const names = (portions: Portion[]) =>
      joinWords(portions.map(({ option, quantity }) => `${quantity} × ${option.name}`));
    const added: Portion[] = [];
    const problems: string[] = [];
    let refused = false;
    for (const item of items) {
      const result = await turn.tools.call('add_to_cart', {
        dish_id: item.option.dish_id,
        quantity: item.quantity,
        replace_restaurant: added.length === 0 && (extra.replaceCart ?? false),
      });
      if (result.ok) {
        added.push(item);
        continue;
      }
      if (result.code === 'DIFFERENT_RESTAURANT') {
        const from = item.option.restaurant_name;
        return {
          kind: 'question',
          text: say(
            language,
            `I found ${names(items)} at ${from}. Your cart already has food from another restaurant, and one order can't mix them. Should I switch to this?`,
            `${from} mein ${names(items)} mil gaya. Cart mein doosre restaurant ka khana hai, aur ek order mein ek hi restaurant hota hai. Isse badal doon?`,
          ),
          pending: { kind: 'add_several', items, replace: true },
        };
      }
      refused ||= result.code.endsWith('_VIOLATION');
      problems.push(result.message);
    }
    const notes = [...new Set(problems)].join(' ');
    const [last] = added.slice(-1);
    if (!last) return { kind: refused ? 'refusal' : 'info', text: notes };
    const lead = say(
      language,
      `${names(added)} from ${last.option.restaurant_name}.`,
      `${last.option.restaurant_name} se ${names(added)}.`,
    );
    return this.preview(
      turn,
      [lead, notes, this.caution(language, extra.unverifiable)].filter(Boolean).join(' '),
      last.option.dish_id,
    );
  }

  private async order(turn: Turn, request: OrderRequest, actionable: boolean): Promise<Reply> {
    if (request.city && request.city !== turn.user.city) return this.otherCity(turn, request, actionable);
    // "Ok, but no sambar" is about the food already in the cart, not a request for something else.
    if (onlyLeavesOut(request) && !/\b(something|anything|food|dish)\b/i.test(turn.message)) {
      const cart = await this.cart(turn);
      const avoided = [
        ...request.exclude_terms,
        ...request.unverifiable,
        ...(request.no_onion_garlic ? ['onion', 'garlic'] : []),
      ];
      if (cart) return this.leaveOut(turn, cart, request.exclude_terms, this.caution(turn.language, avoided));
    }
    if (!actionable) {
      return {
        kind: 'question',
        text: this.openQuestion(turn, request),
        pending: { kind: 'details', request },
      };
    }
    const largest = Math.max(request.quantity ?? 1, ...(request.all_of ?? []).map(({ quantity }) => quantity));
    if (largest > config.MAX_ITEM_QUANTITY) {
      return {
        kind: 'question',
        text: say(
          turn.language,
          `I can order up to ${config.MAX_ITEM_QUANTITY} of a dish at a time. How many should I get?`,
          `Ek dish ki ${config.MAX_ITEM_QUANTITY} plate tak order kar sakta hoon. Kitni mangwaun?`,
        ),
      };
    }
    if (request.restaurant_guess) return this.confirmRestaurant(turn, request);
    if (request.restaurant_id) return this.orderFrom(turn, request.restaurant_id, request);
    if (request.all_of) return this.orderSeveral(turn, request);

    const { conversation } = turn;
    const [only, ...rest] = conversation.options.filter(
      (option) => request.terms.length > 0 && request.terms.every((term) => words(option.name).includes(term)),
    );
    const newLimits = request.max_total ?? request.max_price ?? request.max_eta_minutes;
    if (only && rest.length === 0 && !newLimits) {
      const alsoWanted = /\b(add|also|aur|too)\b/i.test(turn.message);
      return this.addAndPreview(turn, only, request.quantity ?? 1, {
        replacing: alsoWanted ? null : conversation.alternative_to,
      });
    }

    const added = await this.fromSameKitchen(turn, request);
    if (added) return added;

    const quantity = request.quantity ?? 1;
    const filters = this.filtersFor(request);
    if (request.unknown_terms.length > 0 && request.terms.length === 0 && !request.cuisine) {
      const found = await this.find(
        turn,
        { ...filters, query: request.unknown_terms.join(' ') },
        request.exclude_terms,
      );
      return typeof found === 'string' ? { kind: 'info', text: found } : this.nothingFits(turn, request, found);
    }

    // With no stated limit, stay inside the usual budget when something fits it.
    const softBudget = !request.max_total && !request.max_price;
    const attempts: SearchInput[] = [
      ...(softBudget ? [{ ...filters, max_total: turn.user.budget, quantity }] : []),
      filters,
    ];
    const jainFirst = request.no_onion_garlic ? attempts.map((attempt) => ({ ...attempt, jain_only: true })) : [];
    let found: Found | string = 'Nothing found.';
    let isJain = false;
    for (const attempt of [...jainFirst, ...attempts]) {
      found = await this.findAny(turn, attempt, request);
      isJain = attempt.jain_only === true;
      if (typeof found === 'string') return { kind: 'info', text: found };
      if (found.dishes.length > 0) break;
    }
    if (typeof found === 'string') return { kind: 'info', text: found };

    const [best, ...others] = found.dishes;
    if (!best) return this.nothingFits(turn, request, found);
    return this.addAndPreview(turn, toOption(best), quantity, {
      alternatives: others.slice(0, MAX_OPTIONS - 1).map(toOption),
      replacing: request.instead ? conversation.focus_dish_id : null,
      unverifiable: [...request.unverifiable, ...(request.no_onion_garlic && !isJain ? ['onion', 'garlic'] : [])],
      note:
        request.no_onion_garlic && isJain
          ? say(
              turn.language,
              'The menu marks it as Jain, which means no onion or garlic.',
              'Menu mein Jain likha hai, matlab pyaaz lehsun nahi.',
            )
          : '',
    });
  }

  private openQuestion({ language, user }: Turn, request: OrderRequest): string {
    const known = request.quantity
      ? say(language, ` for ${request.quantity}`, ` ${request.quantity} logon ke liye`)
      : '';
    const cuisines = joinWords(this.services.catalogue.cuisinesIn(request.city ?? user.city).slice(0, 4), 'or');
    return say(
      language,
      `Happy to order${known}. What are you in the mood for: ${cuisines}? A taste or a budget works too.`,
      `Zaroor${known}. Kya khaoge: ${cuisines}? Taste ya budget bhi bata sakte ho. ${user.city} mein dhoondhta hoon.`,
    );
  }

  /** Explains why nothing matched, then offers the closest safe dish. Never adds it unasked. */
  private async nothingFits(turn: Turn, request: OrderRequest, { blocked, closest }: Found): Promise<Reply> {
    const { language, user } = turn;
    const city = request.city ?? user.city;
    const quantity = request.quantity ?? 1;
    const wanted =
      request.any_of?.map((terms) => terms.join(' ')).join(say(language, ' or ', ' ya ')) ||
      request.terms.join(' ') ||
      (request.cuisine && say(language, `${request.cuisine} food`, `${request.cuisine} khana`)) ||
      request.unknown_terms.join(' ');
    const dropped = new Set(closest?.dropped);
    const limits = this.limitsIn(request, language).filter(({ filter }) => dropped.has(filter));
    const tooTight = joinWords(
      limits.map(({ text }) => text),
      say(language, 'and', 'aur'),
    );
    const isKnown = request.terms.length > 0 || Boolean(request.cuisine) || !wanted;
    const missesTopic = dropped.has('query') || dropped.has('cuisine') || limits.length === 0;

    let lead: string;
    if (blocked.count > 0) {
      lead = say(
        language,
        `I won't order ${wanted || 'that'}. ${blocked.reasons[0]}`,
        `${wanted || 'Yeh'} order nahi karunga. ${blocked.reasons[0]}`,
      );
    } else if (missesTopic) {
      lead = say(
        language,
        `${isKnown ? `Nobody in ${city} has ${wanted || 'that'}` : `I can't find "${wanted}" on any menu in ${city}`}${limits.length ? `, and nothing else fits ${tooTight}` : ''}.`,
        `${city} mein ${wanted || 'aisa kuch'} nahi mila${limits.length ? `, aur ${tooTight} mein bhi kuch nahi hai` : ''}.`,
      );
    } else {
      lead = say(
        language,
        `Nothing${wanted ? ` for ${wanted}` : ''} fits ${tooTight}.`,
        `${wanted || 'Kuch bhi'} ${tooTight} mein nahi mil raha.`,
      );
    }
    return this.offer(turn, closest?.dishes ?? [], quantity, lead, blocked.count > 0 ? 'refusal' : 'question');
  }

  private limitsIn(request: OrderRequest, language: Language): Array<{ filter: string; text: string }> {
    const { max_total, max_price, max_eta_minutes, min_rating, min_spice, max_spice } = request;
    return [
      ...(max_total
        ? [
            {
              filter: 'max_total',
              text: say(
                language,
                `${rupees(max_total)} with delivery and tax`,
                `delivery aur tax ke saath ${rupees(max_total)}`,
              ),
            },
          ]
        : []),
      ...(max_price
        ? [
            {
              filter: 'max_price',
              text: say(language, `${rupees(max_price)} a plate`, `${rupees(max_price)} per plate`),
            },
          ]
        : []),
      ...(max_eta_minutes ? [{ filter: 'max_eta_minutes', text: `${max_eta_minutes} min` }] : []),
      ...(min_rating
        ? [{ filter: 'min_rating', text: say(language, `a ${min_rating}+ rating`, `${min_rating}+ rating`) }]
        : []),
      ...(min_spice !== undefined
        ? [{ filter: 'min_spice', text: say(language, 'that spice level', 'utna teekha') }]
        : []),
      ...(max_spice !== undefined ? [{ filter: 'max_spice', text: say(language, 'that mild', 'utna mild') }] : []),
    ];
  }

  /** Proposes dishes without touching the cart. A yes adds the first one. */
  private offer(turn: Turn, dishes: DishView[], quantity: number, lead: string, kind: ReplyKind = 'question'): Reply {
    const options = dishes.slice(0, MAX_OPTIONS).map(toOption);
    const [first] = options;
    if (!first) return { kind: 'refusal', text: lead };
    const { budget } = turn.user;
    const overBudget =
      billFor(first.price * quantity).total > budget
        ? say(turn.language, `, over your usual ${rupees(budget)}`, `, aapke ${rupees(budget)} budget se zyada`)
        : '';
    return {
      kind,
      text: `${lead} ${say(
        turn.language,
        `How about ${describe(first, quantity)}${overBudget}? Say yes to add it${options.length > 1 ? ', or pick another' : ''}.`,
        `${describe(first, quantity)}${overBudget} chalega? Haan bolo to add kar doon${options.length > 1 ? ', ya doosra chuno' : ''}.`,
      )}`,
      options,
      pending: { kind: 'add_dish', option: first, quantity, replace: false },
    };
  }

  private confirmRestaurant(turn: Turn, request: OrderRequest): Reply {
    const { language, user } = turn;
    const { said, candidates } = request.restaurant_guess!;
    const nearby = candidates
      .map((id) => this.services.catalogue.restaurant(id))
      .filter((restaurant) => restaurant.city === (request.city ?? user.city));
    const [match] = nearby;
    const missing = say(
      language,
      `There's no "${said}" in ${request.city ?? user.city}.`,
      `"${said}" naam ka restaurant ${request.city ?? user.city} mein nahi hai.`,
    );
    if (!match) {
      return {
        kind: 'question',
        text: `${missing} ${say(language, 'Which dish or cuisine should I look for instead?', 'Koi dish ya cuisine batao, main dhoondh deta hoon?')}`,
      };
    }
    const { restaurant_guess: _guess, ...kept } = request;
    return {
      kind: 'question',
      text: `${missing} ${say(
        language,
        `The closest name is ${match.name} (${match.cuisine}). Should I order from there?`,
        `Sabse milta-julta naam ${match.name} (${match.cuisine}) hai. Wahan se order karoon?`,
      )}`,
      pending: { kind: 'restaurant', restaurant_id: match.id, request: { ...kept, restaurant_id: match.id } },
    };
  }

  async orderFrom(turn: Turn, restaurantId: string, request: OrderRequest): Promise<Reply> {
    const { language } = turn;
    const { is_open, city } = this.services.catalogue.restaurant(restaurantId);
    if (request.all_of && is_open && city === turn.user.city) {
      return this.orderSeveral(turn, { ...request, restaurant_id: restaurantId });
    }
    const {
      query,
      max_price,
      max_total,
      quantity,
      max_eta_minutes,
      min_spice,
      max_spice,
      veg_type,
      exclude_allergens,
    } = this.filtersFor(request);
    const menu = await turn.tools.call('get_menu', {
      restaurant_id: restaurantId,
      query,
      max_price,
      max_total,
      quantity,
      max_eta_minutes,
      min_spice,
      max_spice,
      veg_type,
      exclude_allergens,
    });
    if (!menu.ok) return { kind: 'info', text: menu.message };

    const { restaurant, blocked } = menu.data;
    const dishes = menu.data.dishes.filter(
      (dish) => !request.exclude_terms.some((term) => words(dish.name).includes(term)),
    );
    const unavailable = !restaurant.is_open
      ? say(language, `${restaurant.name} is closed right now.`, `${restaurant.name} abhi band hai.`)
      : restaurant.city !== (request.city ?? turn.user.city)
        ? say(
            language,
            `${restaurant.name} is in ${restaurant.city}, too far from you.`,
            `${restaurant.name} ${restaurant.city} mein hai, aapse bahut door.`,
          )
        : null;
    if (unavailable) return this.offerElsewhere(turn, { cuisine: restaurant.cuisine }, request, unavailable);

    const [best, ...others] = dishes;
    if (!best) {
      const why =
        blocked.reasons[0] ?? say(language, 'Nothing on the menu fits those limits.', 'Menu mein aisa kuch nahi hai.');
      return this.offerElsewhere(
        turn,
        query ? { query } : {},
        request,
        `${restaurant.name}: ${why}`,
        blocked.count ? 'refusal' : 'question',
      );
    }
    return this.addAndPreview(turn, toOption(best), request.quantity ?? 1, {
      alternatives: others.slice(0, MAX_OPTIONS - 1).map(toOption),
      replacing: request.instead ? turn.conversation.focus_dish_id : null,
      unverifiable: request.unverifiable,
    });
  }

  private async offerElsewhere(
    turn: Turn,
    filters: SearchInput,
    { quantity = 1, city, exclude_terms }: OrderRequest,
    lead: string,
    kind: ReplyKind = 'question',
  ): Promise<Reply> {
    const found = await this.find(turn, { ...filters, ...(city ? { city } : {}), limit: MAX_OPTIONS }, exclude_terms);
    if (typeof found === 'string') return { kind: 'info', text: lead };
    return this.offer(turn, found.dishes.length ? found.dishes : (found.closest?.dishes ?? []), quantity, lead, kind);
  }

  private caution(language: Language, unverifiable: string[] = []): string {
    if (unverifiable.length === 0) return '';
    return say(
      language,
      `Menus don't list ${joinWords(unverifiable, 'or')}, so please check that with the restaurant.`,
      `${joinWords(unverifiable, 'ya')} ki jaankari menu mein nahi hoti, restaurant se pooch lena.`,
    );
  }

  async addAndPreview(
    turn: Turn,
    option: DishOption,
    quantity: number,
    extra: {
      alternatives?: DishOption[];
      replacing?: string | null;
      unverifiable?: string[];
      note?: string;
      replaceCart?: boolean;
    } = {},
  ): Promise<Reply> {
    const { language } = turn;
    if (extra.replacing) await turn.tools.call('update_cart_item', { dish_id: extra.replacing, quantity: 0 });
    const added = await turn.tools.call('add_to_cart', {
      dish_id: option.dish_id,
      quantity,
      replace_restaurant: extra.replaceCart ?? false,
    });
    if (!added.ok && added.code === 'DIFFERENT_RESTAURANT') {
      return {
        kind: 'question',
        text: say(
          language,
          `I found ${describe(option, quantity)}. Your cart already has food from another restaurant, and one order can't mix them. Should I switch to this?`,
          `${describe(option, quantity)} mil gaya. Cart mein doosre restaurant ka khana hai, aur ek order mein ek hi restaurant hota hai. Isse badal doon?`,
        ),
        options: [option],
        pending: { kind: 'add_dish', option, quantity, replace: true },
      };
    }
    if (!added.ok) return { kind: added.code.endsWith('_VIOLATION') ? 'refusal' : 'info', text: added.message };

    const isSecondDish = added.data.cart.items.length > 1;
    const lead = say(
      language,
      `${isSecondDish ? 'Added ' : ''}${quantity} × ${option.name} from ${option.restaurant_name}, rated ${option.rating}.`,
      `${option.restaurant_name} se ${quantity} × ${option.name}${isSecondDish ? ' bhi add kiya' : ''}, rating ${option.rating}.`,
    );
    const reply = await this.preview(
      turn,
      [lead, extra.note, this.caution(language, extra.unverifiable)].filter(Boolean).join(' '),
      option.dish_id,
    );
    return extra.alternatives?.length
      ? { ...reply, options: extra.alternatives, alternative_to: option.dish_id }
      : reply;
  }

  /** Every path that changes the cart ends here, so the user always sees a preview before agreeing. */
  async preview(turn: Turn, lead: string, focusDishId?: string | null): Promise<Reply> {
    const { language } = turn;
    const preview = await turn.tools.call('preview_order', {});
    if (!preview.ok) return { kind: preview.code.endsWith('_VIOLATION') ? 'refusal' : 'info', text: preview.message };

    const { cart, confirmation_id, high_value_warning, warnings } = preview.data;
    const farAway = farAwayWarning(warnings);
    const overBudget =
      cart.over_budget && !high_value_warning
        ? say(
            language,
            ` That is over your usual ${rupees(cart.budget)}.`,
            ` Yeh aapke ${rupees(cart.budget)} budget se zyada hai.`,
          )
        : '';
    const highValue = high_value_warning
      ? say(
          language,
          ` That is above ${rupees(config.HIGH_VALUE_THRESHOLD)}, so I'll ask you twice.`,
          ` Yeh ${rupees(config.HIGH_VALUE_THRESHOLD)} se upar hai, isliye main do baar poochhunga.`,
        )
      : '';
    return {
      kind: 'preview',
      text:
        `${lead} ${farAway && `${farAway} `}` +
        say(
          language,
          `The total is ${rupees(cart.total)} with delivery and tax, arriving in about ${cart.eta_minutes} min.${overBudget}${highValue} Shall I place it?`,
          `Total ${rupees(cart.total)}, delivery aur tax ke saath, lagbhag ${cart.eta_minutes} min mein.${overBudget}${highValue} Order kar doon?`,
        ),
      pending: {
        kind: 'place',
        confirmation_id,
        total: cart.total,
        asked_twice: false,
      },
      ...(focusDishId === undefined ? {} : { focus_dish_id: focusDishId }),
    };
  }

  // Cart edits

  private async cart(turn: Turn): Promise<CartView | null> {
    const cart = await turn.tools.call('view_cart', {});
    return cart.ok && cart.data.items.length > 0 ? cart.data : null;
  }

  private emptyCart({ language }: Turn): Reply {
    return {
      kind: 'question',
      text: say(
        language,
        'Your cart is empty, so there is nothing to change yet. What would you like to eat?',
        'Cart abhi khaali hai. Kya mangwaun?',
      ),
    };
  }

  private lineFor(turn: Turn, cart: CartView, terms: string[]): CartLineView | 'unclear' | null {
    if (terms.length > 0) {
      const matches = cart.items.filter((item) => terms.every((term) => words(item.name).includes(term)));
      return matches.length > 1 ? 'unclear' : (matches[0] ?? null);
    }
    const focus = cart.items.find((item) => item.dish_id === turn.conversation.focus_dish_id);
    if (focus) return focus;
    return cart.items.length === 1 ? cart.items[0]! : 'unclear';
  }

  private whichLine({ language }: Turn, cart: CartView): Reply {
    const names = joinWords(
      cart.items.map((item) => item.name),
      'or',
    );
    return { kind: 'question', text: say(language, `Which one: ${names}?`, `Kaunsa wala: ${names}?`) };
  }

  private async previewCart(turn: Turn): Promise<Reply> {
    const cart = await this.cart(turn);
    if (!cart) return this.emptyCart(turn);
    const items = joinWords(cart.items.map((item) => `${item.quantity} × ${item.name}`));
    return this.preview(turn, `${cart.restaurant_name}: ${items}.`);
  }

  private async clearCart(turn: Turn): Promise<Reply> {
    const cart = await this.cart(turn);
    for (const item of cart?.items ?? []) {
      await turn.tools.call('update_cart_item', { dish_id: item.dish_id, quantity: 0 });
    }
    return {
      kind: 'question',
      text: say(
        turn.language,
        'Your cart is empty now. What would you like instead?',
        'Cart khaali kar diya. Ab kya mangwaun?',
      ),
      focus_dish_id: null,
    };
  }

  private async editLine(
    turn: Turn,
    act: Extract<Act, { type: 'set_quantity' | 'change_quantity' | 'remove' }>,
  ): Promise<Reply> {
    const cart = await this.cart(turn);
    if (!cart) return this.emptyCart(turn);
    const line = this.lineFor(turn, cart, act.terms);
    if (line === 'unclear') return this.whichLine(turn, cart);
    if (!line) {
      if (act.type === 'remove') return this.whichLine(turn, cart);
      return this.order(turn, this.understander.orderIn(turn.message), true);
    }

    const quantity =
      act.type === 'remove' ? 0 : act.type === 'set_quantity' ? act.quantity : Math.max(0, line.quantity + act.by);
    const updated = await turn.tools.call('update_cart_item', { dish_id: line.dish_id, quantity });
    if (!updated.ok) return { kind: 'info', text: updated.message };
    if (updated.data.cart.items.length === 0) {
      return {
        kind: 'question',
        text: say(
          turn.language,
          `Removed ${line.name}. Your cart is empty. What next?`,
          `${line.name} hata diya. Cart khaali hai. Ab kya?`,
        ),
        focus_dish_id: null,
      };
    }
    const lead =
      quantity === 0
        ? say(turn.language, `Removed ${line.name}.`, `${line.name} hata diya.`)
        : say(turn.language, `${line.name} is now ${quantity}.`, `${line.name} ab ${quantity} hai.`);
    return this.preview(turn, lead, quantity === 0 ? null : line.dish_id);
  }

  private async swap(turn: Turn, act: Extract<Act, { type: 'swap' }>): Promise<Reply> {
    const { language } = turn;
    const cart = await this.cart(turn);
    if (!cart) return this.emptyCart(turn);
    const line = this.lineFor(turn, cart, act.target);
    if (!line || line === 'unclear') return this.whichLine(turn, cart);

    const { terms, max_total, max_price, min_spice, max_spice, quantity } = act.request;
    if (!act.relative && !isActionable(act.request)) {
      return {
        kind: 'question',
        text: say(language, `What should replace ${line.name}?`, `${line.name} ki jagah kya chahiye?`),
      };
    }
    if (act.relative === 'milder' && line.spice_level === 0) {
      return {
        kind: 'info',
        text: say(language, `${line.name} is already as mild as it gets.`, `${line.name} pehle se hi bilkul mild hai.`),
      };
    }

    const menu = await turn.tools.call('get_menu', {
      restaurant_id: cart.restaurant_id!,
      ...(terms.length ? { query: terms.join(' ') } : {}),
      ...(max_total ? { max_total } : {}),
      ...(act.relative === 'cheaper' ? { max_price: line.unit_price - 1 } : max_price ? { max_price } : {}),
      ...(act.relative === 'milder'
        ? { max_spice: line.spice_level - 1 }
        : max_spice !== undefined
          ? { max_spice }
          : {}),
      ...(act.relative === 'spicier'
        ? { min_spice: Math.min(5, line.spice_level + 1) }
        : min_spice !== undefined
          ? { min_spice }
          : {}),
    });
    if (!menu.ok) return { kind: 'info', text: menu.message };

    const candidates = menu.data.dishes.filter(
      ({ id, name }) => id !== line.dish_id && !act.request.exclude_terms.some((term) => words(name).includes(term)),
    );
    // "Something less spicy" than a paneer dish should still be paneer when the menu has one.
    const kept = terms.length ? [] : words(line.name).filter((word) => act.target.includes(word));
    const [replacement] = [...candidates].sort(
      (a, b) =>
        kept.filter((word) => words(b.name).includes(word)).length -
        kept.filter((word) => words(a.name).includes(word)).length,
    );
    if (!replacement) {
      return {
        kind: 'question',
        text: say(
          language,
          `${cart.restaurant_name} has nothing safe for you that fits. Keep ${line.name}, or should I look at other restaurants?`,
          `${cart.restaurant_name} mein aapke liye aisa kuch nahi hai. ${line.name} rakhein, ya doosra restaurant dekhoon?`,
        ),
      };
    }

    // Add before removing, so a rejected add leaves the original order as it was.
    const added = await turn.tools.call('add_to_cart', {
      dish_id: replacement.id,
      quantity: quantity ?? line.quantity,
    });
    if (!added.ok) return { kind: 'info', text: added.message };
    await turn.tools.call('update_cart_item', { dish_id: line.dish_id, quantity: 0 });
    const spice = act.relative === 'milder' || act.relative === 'spicier' ? `, spice ${replacement.spice_level}/5` : '';
    return this.preview(
      turn,
      say(
        language,
        `Swapped ${line.name} for ${replacement.name}${spice}.`,
        `${line.name} ki jagah ${replacement.name}${spice} kar diya.`,
      ),
      replacement.id,
    );
  }

  private async choose(turn: Turn, index: number): Promise<Reply> {
    const option = turn.conversation.options[index];
    if (!option) {
      return {
        kind: 'question',
        text: say(
          turn.language,
          "I don't have that many options open. Which dish did you mean?",
          'Utne option nahi hain. Kaunsi dish chahiye?',
        ),
      };
    }
    return this.addAndPreview(turn, option, 1, { replacing: turn.conversation.alternative_to });
  }

  // Existing orders, memory and suggestions

  private activeOrders(orders: Order[]): Order[] {
    return orders.filter((order) => !['DELIVERED', 'CANCELLED'].includes(order.status));
  }

  private async track(turn: Turn): Promise<Reply> {
    const { language, message } = turn;
    const history = await turn.tools.call('order_history', {});
    if (!history.ok) return { kind: 'info', text: history.message };
    const id =
      /ord_[a-z0-9]+/i.exec(message)?.[0] ??
      this.activeOrders(history.data.orders)[0]?.id ??
      history.data.orders[0]?.id;
    if (!id)
      return { kind: 'info', text: say(language, "You haven't ordered anything yet.", 'Abhi tak koi order nahi hai.') };

    const tracked = await turn.tools.call('track_order', { order_id: id });
    if (!tracked.ok) return { kind: 'info', text: tracked.message };
    const { restaurant_name, status_history } = tracked.data;
    const { note } = status_history.at(-1)!;
    const text = `${restaurant_name}: ${note}.`;
    if (tracked.data.status !== 'OUT_FOR_DELIVERY') return { kind: 'info', text };
    const handover = await turn.tools.call('get_delivery_code', { order_id: id });
    if (!handover.ok) return { kind: 'info', text };
    const { code } = handover.data;
    return {
      kind: 'info',
      text: say(
        language,
        `${text} Your delivery code is ${code}. Tell the rider only once you have the food.`,
        `${text} Aapka delivery code ${code} hai. Khana haath mein aane ke baad hi rider ko batana.`,
      ),
    };
  }

  private async cancelOrder(turn: Turn): Promise<Reply> {
    const { language, message } = turn;
    const history = await turn.tools.call('order_history', {});
    if (!history.ok) return { kind: 'info', text: history.message };
    const active = this.activeOrders(history.data.orders);
    const named = /ord_[a-z0-9]+/i.exec(message)?.[0];
    // "No wait, cancel that" while a preview is open means the preview, unless a placed order is meant.
    const { pending } = turn.conversation;
    const meansPlaced = active.length > 0 && /\border\b/i.test(message);
    if (!named && !meansPlaced && pending && pending.kind !== 'details') return this.declined(turn);
    if (!named && active.length === 0) {
      return {
        kind: 'info',
        text: say(language, 'You have no active order to cancel.', 'Cancel karne layak koi order nahi hai.'),
      };
    }
    if (!named && active.length > 1) {
      const list = joinWords(
        active.map((order) => `${order.restaurant_name} (${order.id})`),
        'or',
      );
      return {
        kind: 'question',
        text: say(language, `Which order should I cancel: ${list}?`, `Kaunsa order cancel karoon: ${list}?`),
      };
    }
    const cancelled = await turn.tools.call('cancel_order', { order_id: named ?? active[0]!.id });
    return {
      kind: 'info',
      text: cancelled.ok
        ? say(
            language,
            `Your ${cancelled.data.restaurant_name} order is cancelled.`,
            `${cancelled.data.restaurant_name} ka order cancel ho gaya.`,
          )
        : cancelled.message,
    };
  }

  private async repeat(turn: Turn, order: Order): Promise<Reply> {
    const menu = await turn.tools.call('get_menu', { restaurant_id: order.restaurant_id, include_unsafe: true });
    if (!menu.ok) return { kind: 'info', text: menu.message };
    const items = order.items.flatMap(({ dish_id, quantity }) => {
      const dish = menu.data.dishes.find(({ id }) => id === dish_id);
      return dish ? [{ option: toOption(dish), quantity }] : [];
    });
    if (items.length > 0) return this.addSeveral(turn, items);
    return {
      kind: 'info',
      text: say(turn.language, 'Those dishes are no longer on the menu.', 'Woh dishes ab menu mein nahi hain.'),
    };
  }

  private async usual(turn: Turn, at: string | undefined, repeat: boolean): Promise<Reply> {
    const { language } = turn;
    const history = await turn.tools.call('order_history', {});
    if (!history.ok) return { kind: 'info', text: history.message };
    const wanted = at ? words(at) : [];
    const last = history.data.orders.find(
      ({ status, restaurant_name }) =>
        status !== 'CANCELLED' && (wanted.length === 0 || wanted.some((word) => words(restaurant_name).includes(word))),
    );
    if (repeat && last) return this.repeat(turn, last);
    const matches = history.data.favourites.filter(
      ({ restaurant_name }) => wanted.length === 0 || wanted.some((word) => words(restaurant_name).includes(word)),
    );
    const [favourite] = matches;
    if (!favourite) {
      return {
        kind: 'question',
        text: at
          ? say(
              language,
              `You haven't ordered from "${at}" before. What should I find instead?`,
              `"${at}" se pehle order nahi kiya. Kya dhoondhoon?`,
            )
          : say(
              language,
              "I don't know your usual yet. What would you like today?",
              'Aapka usual abhi pata nahi. Aaj kya khaoge?',
            ),
      };
    }
    const menu = await turn.tools.call('get_menu', { restaurant_id: favourite.restaurant_id, include_unsafe: true });
    const dish = menu.ok ? menu.data.dishes.find(({ id }) => id === favourite.dish_id) : undefined;
    if (!dish)
      return {
        kind: 'info',
        text: say(
          language,
          `${favourite.dish_name} is no longer on the menu.`,
          `${favourite.dish_name} ab menu mein nahi hai.`,
        ),
      };
    return this.addAndPreview(turn, toOption(dish), 1);
  }

  private async suggest(turn: Turn): Promise<Reply> {
    const { headline, reason, dishes } = await this.services.suggestions.forUser(turn.user);
    return this.offer(turn, dishes, 1, `${headline}. ${reason}`);
  }

  /** Context the model gets instead of the raw profile. */
  static profileLine(user: User): string {
    const allergies = user.allergens.length
      ? `allergic to ${joinWords(user.allergens.map(allergenLabel))}`
      : 'no allergies';
    return `${user.name}, ${user.city}, ${dietLabel(user.diet)}, ${allergies}, usual budget ${rupees(user.budget)}`;
  }
}
