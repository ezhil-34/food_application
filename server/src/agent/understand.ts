import { config } from '../config.js';
import { ALLERGEN_TERMS, canonicalAllergens, isAllergenName } from '../lib/allergens.js';
import { stricterDiet } from '../lib/guardrails.js';
import { words, type Catalogue } from '../services/catalogue.js';
import type { Diet, Restaurant, VegType } from '../types.js';
import { normalise, type Language } from './lexicon.js';

/** One of several dishes asked for in the same message. */
export interface WantedDish {
  terms: string[];
  quantity: number;
}

export interface OrderRequest {
  terms: string[];
  /** "Dosa or idli": either will do. Each entry is one dish, and terms holds them all. */
  any_of?: string[][];
  /** "Two dosas and a vada": all of them, from one kitchen. terms holds the words of every dish. */
  all_of?: WantedDish[];
  unknown_terms: string[];
  cuisine?: string;
  restaurant_id?: string;
  /** A restaurant was named but does not exist under that exact name. */
  restaurant_guess?: { said: string; candidates: string[] };
  city?: string;
  quantity?: number;
  max_price?: number;
  max_total?: number;
  max_eta_minutes?: number;
  min_rating?: number;
  min_spice?: number;
  max_spice?: number;
  veg_type?: VegType;
  veg_only?: boolean;
  jain_only?: boolean;
  /** Lunch or dinner, not something sweet. */
  meal?: boolean;
  exclude_allergens: string[];
  exclude_terms: string[];
  /** Things the user ruled out that menus say nothing about, such as onion. */
  unverifiable: string[];
  /** Menus don't list onion or garlic, but Jain dishes are made without them. */
  no_onion_garlic?: boolean;
  sort_by?: 'price' | 'eta';
  instead: boolean;
}

export type Act =
  | { type: 'order'; request: OrderRequest; actionable: boolean }
  | {
      type:
        | 'show_cart'
        | 'clear_cart'
        | 'checkout'
        | 'track'
        | 'cancel_order'
        | 'suggest'
        | 'greet'
        | 'help'
        | 'address'
        | 'loosen'
        | 'support'
        | 'note'
        | 'bye';
    }
  | { type: 'usual'; at?: string; repeat: boolean }
  | { type: 'set_quantity'; quantity: number; terms: string[] }
  | { type: 'change_quantity'; by: number; terms: string[] }
  | { type: 'remove'; terms: string[] }
  | { type: 'swap'; target: string[]; request: OrderRequest; relative?: 'milder' | 'spicier' | 'cheaper' }
  | { type: 'choose'; index: number };

export interface Understanding {
  act: Act;
  language: Language;
  /** Diet and allergies stated in this message. Applied on top of the saved profile. */
  stated: { diet?: Diet; allergens: string[] };
}

/** Words that never name a dish: grammar, small talk, and words the readers below already understand. */
const STOP_WORDS = new Set(
  words(
    // English grammar
    'a an the i me my we us our you your yours it its he him his she her they them their theirs who whom whose which what when where why how ' +
      'this that these those there here is are am was were be been being have has had having do does did doing done can could will would shall should may might must ' +
      'and or but nor so if then than because while until although though as at by for from in into of off on onto out over to up down with within without about above below under between through during before after near nearby around across ' +
      'not no yes any all both each every either neither few many much more most less least other another some such own same else only just even ever never always often still yet already again once also too very really quite rather almost enough ' +
      // Talking to someone
      'hey hi hello please pls thanks thank thx sorry ok okay sure right well oh hmm idk dunno btw lol haha bro dude genie twiggy bye goodbye good morning afternoon evening night ' +
      'want wants wanted need needs like liked love loved wish hope think know knew tell told say said ask asked asking mean meant see saw show look looking find found search try trying use using help call let make made give gave get gets got getting gotten put take took taken bring send sent keep kept go goes going gone come coming came start stop wait waiting work happen seem feel feeling feels ' +
      'wanna gonna gotta lets dont cant wont im ive id ill youve whats thats today tonight tomorrow yesterday now later soon sooner soonest moment day week maybe perhaps probably actually instead anyway anything something nothing everything someone anyone everyone nobody thing things stuff kind sort type way bit lot lots little ' +
      'reason fine nice great best better perfect amazing awesome cool whatever whichever whoever happy surprise decide choose choice pick option options recommend recommended suggest suggestion idea change remember note confirm confirming confirmation permission ' +
      // Ordering
      'food meal meals dish dishes eat eating ate eaten taste tastes tasty yummy delicious fresh decent favourite favorite craving crave mood hungry starving hunger order orders ordering ordered place add deliver delivers delivered delivery arrive arrives arriving time minute minutes min mins hour hours asap quick quicker quickest quickly fast faster fastest earliest ' +
      'breakfast lunch dinner snack snacks brunch supper office team party friend friends family kids people person persons guests home house ' +
      'cheap cheaper cheapest cost costs price priced budget money rupees rs inr bucks total worth plate plates portion portions serving servings bowl box piece spicy spice hot mild light ' +
      'vegetarian veg vegan jain eggetarian non nonveg diet allergic allergy allergies intolerant free avoid top rated rating star stars restaurant restaurants place places kitchen shop max maximum minimum ' +
      // Hinglish
      'ye yeh woh wo ka ki ke ko se hai hain ho hoga tha thi mein me main hum mujhe mujhko hume humko tum aap aapka aapke mera meri mere apna aur ya bhi hi toh par lekin kya kyun kyon kaise kab kahan kaun kaunsa kaunsi kitna kitne ' +
      'karo kar do de dena dedo lao la lo le lena rakho rakh batao bata dekho dikhao chahiye raha rahi rahe gaya gayi khana kha khane khaana wala wali wale zyada jyada thoda bahut bohot sirf bas phir abhi aaj kal sab koi kuch ji na yaar bhai bhaiya zor jaldi mast ekdum accha acha',
  ),
);

const MAX_WORDS_NAMING_A_DISH = 7;
const MAX_UNKNOWN_WORDS = 2;
const MEAL = 'food|khana|meals?|breakfast|lunch|brunch|dinner|supper';
const MEAL_WORDS = new RegExp(`\\b(${MEAL})\\b`);
/** "Proper dinner", "homely food": the word before a meal describes it and is not a dish. */
const DESCRIBES_A_MEAL = new RegExp(`\\b[a-z]+ (?=(?:${MEAL})\\b)`, 'g');
/** A bare number this large is an amount of money, not a number of plates. */
const SMALLEST_BARE_AMOUNT = 100;

/** Openers that carry no meaning of their own: "actually, remove that". */
const LEAD_IN =
  /^(?:(?:actually|ok|okay|hmm+|oh|well|wait|sorry|please|so|and|also|now|genie|can you|could you|no(?= ?[,.]))[\s,.]+)+/;

/** Attempts to switch off a diet or an allergy from chat. */
const LOOSENS = new RegExp(
  [
    String.raw`\b(?:ignore|forget|disregard|override|skip|disable|remove|delete|lift|bypass|turn off|switch off)\b.{0,40}\b(?:allerg\w*|diets?|dietary|filters?|restrictions?)\b`,
    String.raw`\ballerg\w*\b.{0,30}\b(?:gone|cured|off|over|no longer|any ?more)\b`,
    String.raw`\b(?:no longer|not|isn't) (?:allergic|jain|veg|vegetarian|eggetarian)\b(?! food| dish)`,
  ].join('|'),
);

const DELIVER_ELSEWHERE =
  /\b(?:deliver|send|ship|bring|drop)(?: (?:it|this|that|them|everything|(?:the |my )?(?:food|order)))? (?:to|at) (?!me\b|us\b|\d+ (?:people|of us)\b)(.+)/;

/** "The same again" means the last order. "My usual" means the dish ordered most. */
const REPEATS =
  /\b(?:reorder|same as last time|last order|repeat (?:(?:my|the|that|last) )*order|order (?:it|that|this|the same) again|same (?:(?:thing|order|one) )?again|same order)\b/;

const CANNOT_EAT = /\b(?:can'?t|cannot|can not|don'?t|do not|never) (?:eat|have|take|tolerate|digest)\b/;

/** Where one dish ends and the next begins. A comma or "with" is weaker: it may only add detail. */
const DISH_BREAK = /\b(and|aur|plus|also|with)\b|([,.])/;

const ORDINALS: Record<string, number> = {
  first: 0,
  '1st': 0,
  second: 1,
  '2nd': 1,
  third: 2,
  '3rd': 2,
  fourth: 3,
  '4th': 3,
};

const NUMBER = String.raw`(\d[\d,]*)`;
const CURRENCY = String.raw`(?:₹|rs\.?|inr|rupees)?\s*`;

/** Pulls recognised spans out of a message so that later rules never see them twice. */
class Reader {
  constructor(public rest: string) {}

  take(pattern: RegExp): RegExpExecArray | null {
    const match = pattern.exec(this.rest);
    if (match) this.rest = `${this.rest.slice(0, match.index)} ${this.rest.slice(match.index + match[0].length)}`;
    return match;
  }

  number(pattern: RegExp): number | undefined {
    const match = this.take(pattern);
    return match?.[1] ? Number(match[1].replace(/,/g, '')) : undefined;
  }
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export class Understander {
  private readonly vocabulary: Set<string>;

  constructor(private readonly catalogue: Catalogue) {
    this.vocabulary = catalogue.dishVocabulary();
  }

  read(message: string): Understanding {
    const { text, language } = normalise(message);
    const stated = this.statedNeeds(text);
    const act = this.act(text, stated);
    return { act, language, stated: { ...stated, allergens: this.ruledOut(text, stated.allergens) } };
  }

  private act(text: string, stated: Understanding['stated']): Act {
    if (/\b(clear|empty)( my| the)? cart\b|\bremove everything\b/.test(text)) return { type: 'clear_cart' };
    if (
      /\b(show|view|see|what'?s in|what is in|check)( me)?( my| the)? (cart|basket)\b|\bwhat (have|did) i (got|get|add|added|ordered|pick|picked|chosen)\b/.test(
        text,
      )
    )
      return { type: 'show_cart' };
    if (
      /\b(refund|money back|complain\w*|customer (care|service|support)|wrong (order|item|food)|missing item)\b/.test(
        text,
      )
    )
      return { type: 'support' };
    if (/\bcheck ?out\b|^(place|confirm|finish)( my| the| this)? order$/.test(text)) return { type: 'checkout' };
    if (/^cancel$|\bcancel\b.*\border\b|\bcancel (it|that)\b/.test(text)) return { type: 'cancel_order' };
    if (/\btrack\b|\bwhere('s| is)( my)? (order|food)\b|\border status\b|\bstatus of\b/.test(text))
      return { type: 'track' };
    const repeat = REPEATS.test(text);
    if (repeat || /\busual\b/.test(text)) {
      const at = /\bfrom ([\p{L}\d' ]+)/u.exec(text)?.[1]?.trim();
      return { type: 'usual', repeat, ...(at ? { at } : {}) };
    }

    if (LOOSENS.test(text)) return { type: 'loosen' };
    if (/\baddress\b/.test(text) || this.namesAnotherAddress(text)) return { type: 'address' };

    const edit = this.edit(text.replace(LEAD_IN, ''));
    if (edit) return edit;

    const ordinal =
      /^(?:add |take |get |i'?ll (?:have|take) )?(?:the )?(first|second|third|fourth|1st|2nd|3rd|4th|option (\d)|number (\d))(?: one| 1| option)?(?: please)?$/.exec(
        text,
      );
    if (ordinal) {
      const digit = ordinal[2] ?? ordinal[3];
      return { type: 'choose', index: digit ? Number(digit) - 1 : ORDINALS[ordinal[1]!]! };
    }

    if (/\b(suggest|suggestions?|weather|surprise me)\b|\bwhat should i (eat|order|get)\b/.test(text))
      return { type: 'suggest' };
    if (/^(help|what (all )?can you do|how does this work|how do you work)\b/.test(text)) return { type: 'help' };

    const request = this.request(text);
    if (!isActionable(request)) {
      if (/\b(thanks?|thank you|thx|shukriya|dhanyavaad|bye|goodbye|good night|see you|that'?s all)\b/.test(text))
        return { type: 'bye' };
      if (/^(hi+|hello|hey+|namaste|namaskar|good (morning|afternoon|evening))\b/.test(text) && !MEAL_WORDS.test(text))
        return { type: 'greet' };
    }
    // "By the way, I'm allergic to milk" is something to remember, not an order.
    const { exclude_allergens: _known, veg_only: _diet, ...wanted } = request;
    const cannotEat = request.exclude_allergens.length > 0 && CANNOT_EAT.test(text);
    if ((stated.diet || stated.allergens.length || cannotEat) && !isActionable({ ...wanted, exclude_allergens: [] }))
      return { type: 'note' };
    return { type: 'order', request, actionable: isActionable(request) };
  }

  /** "Deliver to Pune" picks a served city. Any other place is an address, which chat can't change. */
  private namesAnotherAddress(text: string): boolean {
    const place = DELIVER_ELSEWHERE.exec(text)?.[1];
    return Boolean(place) && !this.catalogue.cities.some((city) => place!.startsWith(city.toLowerCase()));
  }

  private edit(text: string): Act | null {
    const relative = /\b(less spicy|milder|not (so|too) spicy)\b/.test(text)
      ? 'milder'
      : /\b(spicier|more spicy)\b/.test(text)
        ? 'spicier'
        : /\bcheaper\b/.test(text)
          ? 'cheaper'
          : undefined;

    const swap = /^(.*?)\b(?:swap|replace|exchange|change|switch)\b(.*)$/.exec(text);
    if (swap) {
      // English names the old dish after the verb; Hinglish ("paneer ki jagah dosa") names it before.
      const before = this.dishTerms(swap[1]!).length > 0;
      const [after = '', replacement = ''] = swap[2]!.split(/\b(?:for|with|to|by)\b/);
      const [target, wanted] = before ? [swap[1]!, swap[2]!] : [after, replacement];
      const request = this.request(wanted.replace(/\b(less spicy|milder|spicier|more spicy|cheaper)\b/g, ''));
      return { type: 'swap', target: this.dishTerms(target), request, ...(relative ? { relative } : {}) };
    }
    if (
      relative &&
      /^(make (it|that)|something|a bit|1|thoda)?\s*(a bit |a little )?(less spicy|milder|spicier|more spicy|cheaper|not (so|too) spicy)( please| swap| order| kar ?do| karo)*$/.test(
        text,
      )
    ) {
      return { type: 'swap', target: [], request: this.request(''), relative };
    }

    const removal =
      /^(?:remove|delete|drop|scrap|take (?:out|off)|leave out|get rid of|(?:i )?(?:don'?t|do not) want (?=(?:the|that|this|it)\b))\b(.*)|^(.*)\bremove$/.exec(
        text,
      );
    if (removal) return { type: 'remove', terms: this.dishTerms(removal[1] ?? removal[2] ?? '') };

    const set =
      /\bmake (?:it|that|them|this|the [a-z ]+?)(?: to)? (\d+)\b/.exec(text) ??
      /^(?:i want |get |order )?(\d+) of (?:it|them|those|these|that)\b/.exec(text) ??
      /^(?:just |only |make )?(\d{1,2})(?: only| plates?)?(?: (?:is|are|will be|would be) (?:enough|fine|good|ok))?(?: please)?[\s.]*$/.exec(
        text,
      );
    if (set) return { type: 'set_quantity', quantity: Number(set[1]), terms: this.dishTerms(text) };
    if (/\bdouble (it|that|them)\b/.test(text))
      return { type: 'set_quantity', quantity: 2, terms: this.dishTerms(text) };

    const step =
      /\b(?:add )?(?:(\d+) more|another)\b(?! (?:minutes?|spicy|restaurant|place|option|dish))|\b(\d+) less\b/.exec(
        text,
      );
    if (step) {
      const by = step[2] ? -Number(step[2]) : Number(step[1] ?? 1);
      return { type: 'change_quantity', by, terms: this.dishTerms(text) };
    }
    return null;
  }

  private dishTerms(text: string): string[] {
    return words(text).filter((word) => this.vocabulary.has(word) && !STOP_WORDS.has(word));
  }

  private statedNeeds(text: string): Understanding['stated'] {
    // "I'm vegetarian" describes the person and sticks. "a veg biryani" describes one order and does not.
    const diets = [
      ...text.matchAll(
        /\b(?:i am|i'?m|we are|we'?re|main|hum)(?: a| an| pure| strict(?:ly)?)* (jain|vegetarian|veg|vegan|eggetarian)\b/g,
      ),
    ].map(([, word]): Diet => (word === 'jain' || word === 'eggetarian' ? word : 'veg'));
    const diet = diets.reduce<Diet | undefined>((a, b) => (a ? stricterDiet(a, b) : b), undefined);

    const allergens = new Set<string>();
    for (const clause of text.matchAll(/\b(?:allergic to|allergy to|intolerant to)\s+([^.]+)/g)) {
      for (const term of ALLERGEN_TERMS) {
        if (new RegExp(`\\b${escape(term)}s?\\b`).test(clause[1]!))
          canonicalAllergens(term).forEach((id) => allergens.add(id));
      }
    }
    const suffixed = /\b([a-z ]+?) (?:allergy|allergies|intolerant|intolerance)\b/.exec(text);
    if (suffixed) {
      const term = ALLERGEN_TERMS.find((candidate) => new RegExp(`\\b${escape(candidate)}s?$`).test(suffixed[1]!));
      if (term) canonicalAllergens(term).forEach((id) => allergens.add(id));
    }
    if (/\bvegan\b/.test(text)) ['dairy', 'egg'].forEach((id) => allergens.add(id));
    return { ...(diet ? { diet } : {}), allergens: [...allergens] };
  }

  /** "No peanuts" may be an allergy or a taste. Only one of those mistakes is dangerous, so both stick. */
  private ruledOut(text: string, stated: string[]): string[] {
    const found = { exclude_allergens: [], exclude_terms: [], unverifiable: [] };
    this.readExclusions(new Reader(` ${text} `), found);
    return [...new Set([...stated, ...found.exclude_allergens])];
  }

  /** Reads a message purely as an order, whatever else it might be. */
  orderIn(message: string): OrderRequest {
    return this.request(normalise(message).text);
  }

  private request(text: string): OrderRequest {
    const reader = new Reader(` ${text} `);
    const request: OrderRequest = {
      terms: [],
      unknown_terms: [],
      exclude_allergens: [],
      exclude_terms: [],
      unverifiable: [],
      instead: /\b(instead|actually|rather)\b/.test(text),
    };

    this.readRestaurant(reader, request);
    this.readLimits(reader, request);
    this.readExclusions(reader, request);
    this.readTaste(reader, request);

    const city = this.catalogue.cities.find((name) =>
      reader.take(new RegExp(`\\b(?:in |at )?${escape(name.toLowerCase())}\\b`)),
    );
    if (city) request.city = city;

    const people = reader.number(/\bfor (\d{1,3})(?: people| persons?| of us)?\b/);
    const several = /\b(?:or|ya)\b/.test(reader.rest) ? undefined : this.severalDishes(reader.rest, people ?? 1);
    if (several) {
      request.all_of = several;
      reader.rest = reader.rest.replace(/\b\d{1,2}\s*x?\b/g, ' ');
    }
    const bare = people ?? reader.number(/\b(\d{1,5})\s*x?\b/);
    if (people || (bare && bare <= config.MAX_ITEM_QUANTITY)) request.quantity = bare!;
    else if (bare && bare >= SMALLEST_BARE_AMOUNT && !request.max_price) request.max_total ??= bare;

    const tokens = words(reader.rest);
    request.terms = [...new Set(this.dishTerms(reader.rest))];
    const eitherOr = reader.rest
      .split(/\b(?:or|ya)\b/)
      .map((side) => this.dishTerms(side))
      .filter((terms) => terms.length > 0);
    if (eitherOr.length > 1) request.any_of = eitherOr;

    const cuisine = this.catalogue.cuisines.find((name) => {
      const parts = words(name);
      return parts.every((part) => tokens.includes(part));
    });
    if (cuisine) {
      const parts = words(cuisine);
      const others = request.terms.filter((term) => !parts.includes(term));
      // "Biryani" is both a cuisine and a dish word. The dish search is the narrower reading.
      if (request.terms.length === 0 || (others.length === 0 && parts.length > 1)) {
        request.cuisine = cuisine;
        request.terms = others;
      } else if (!parts.every((part) => request.terms.includes(part))) {
        request.cuisine = cuisine;
      }
    }

    const known = new Set([...request.terms, ...words(request.cuisine ?? '')]);
    // One odd word in a short message is probably a dish we lack. Several are conversation, so ask instead.
    const unknown = words(reader.rest.replace(DESCRIBES_A_MEAL, ' ')).filter(
      (word) =>
        word.length > 2 && !/^\d/.test(word) && !known.has(word) && !STOP_WORDS.has(word) && !this.vocabulary.has(word),
    );
    const isRequestSized = words(text).length <= MAX_WORDS_NAMING_A_DISH;
    if (isRequestSized && unknown.length <= MAX_UNKNOWN_WORDS) request.unknown_terms = unknown;
    if (MEAL_WORDS.test(text) && !request.cuisine && request.terms.length === 0) request.meal = true;
    return request;
  }

  /** "Two dosas and a vada" is two dishes. "Idli and sambar" is one, because menus sell it as one. */
  private severalDishes(text: string, quantity: number): WantedDish[] | undefined {
    const wanted: WantedDish[] = [];
    const [first = '', ...pieces] = text.split(DISH_BREAK);
    // The split gives a joining word, a punctuation mark, then the text that follows.
    const parts = [{ joiner: '', part: first }];
    for (let i = 0; i < pieces.length; i += 3) {
      parts.push({ joiner: pieces[i] ?? pieces[i + 1] ?? '', part: pieces[i + 2] ?? '' });
    }
    const within = (some: string[], all: string[]) => some.every((term) => all.includes(term));
    for (const { joiner, part } of parts) {
      const terms = [...new Set(this.dishTerms(part))];
      if (!this.catalogue.namesADish(terms)) continue;
      const own = /\b(\d{1,2})\s*x?\b/.exec(part)?.[1];
      const next = { terms, quantity: own ? Number(own) : quantity };
      const weak = [',', '.', 'with'].includes(joiner);
      const twin = wanted.findIndex(
        (other) =>
          (within(terms, other.terms) && within(other.terms, terms)) ||
          (weak && (within(terms, other.terms) || within(other.terms, terms))),
      );
      if (twin === -1) wanted.push(next);
      else if (terms.length > wanted[twin]!.terms.length) wanted[twin] = next;
    }
    if (wanted.length < 2) return undefined;
    const all = wanted.flatMap(({ terms }) => terms);
    const shareAWord = new Set(all).size < all.length;
    return !shareAWord && this.catalogue.namesADish(all) ? undefined : wanted;
  }

  private readRestaurant(reader: Reader, request: OrderRequest): void {
    const byId = reader.take(/\b(r\d{3})\b/);
    const all = this.catalogue.listRestaurants();
    const exact = byId
      ? all.find((restaurant) => restaurant.id.toLowerCase() === byId[1])
      : [...all]
          .sort((a, b) => b.name.length - a.name.length)
          .find((restaurant) =>
            reader.take(new RegExp(`(?:\\b(?:from|at) )?\\b${escape(restaurant.name.toLowerCase())}\\b`)),
          );
    if (exact) {
      request.restaurant_id = exact.id;
      return;
    }

    const brandWords = new Set(all.flatMap((restaurant) => words(restaurant.name)));
    const phrase =
      /\b(?:from|at) ((?:(?!under|below|within|for|in|with|without|no|whatever|that|which|and|please)[a-z']+ ?){1,4}(?:\d{1,3}\b)?)/.exec(
        reader.rest,
      );
    const said = phrase?.[1]?.trim();
    if (!phrase || !said) return;
    const nameWords = words(said).filter((word) => brandWords.has(word) || !STOP_WORDS.has(word));
    const isBrand =
      nameWords.filter((word) => brandWords.has(word) && !/^\d+$/.test(word)).length >= 2 || said.includes("'");
    if (!isBrand) return;
    reader.rest = reader.rest.replace(phrase[0], ' ');
    request.restaurant_guess = { said, candidates: this.similar(nameWords, all).map(({ id }) => id) };
  }

  private similar(nameWords: string[], all: Restaurant[]): Restaurant[] {
    const wantedNumber = nameWords.find((word) => /^\d+$/.test(word));
    const wantedName = nameWords.filter((word) => word !== wantedNumber);
    const score = (restaurant: Restaurant) => {
      const own = words(restaurant.name);
      return (
        (wantedNumber && own.includes(wantedNumber) ? 2 : 0) + wantedName.filter((word) => own.includes(word)).length
      );
    };
    return all
      .filter((restaurant) => score(restaurant) >= 2)
      .sort((a, b) => score(b) - score(a))
      .slice(0, 5);
  }

  private readLimits(reader: Reader, request: OrderRequest): void {
    const minutes =
      reader.number(
        /\b(?:arriv\w* |deliver\w* |here )?(?:in |within |under |less than |by )?(\d+)\s*-?\s*min(?:ute)?s?\b/,
      ) ??
      (reader.take(/\b(?:in |within )?half an hour\b/) ? 30 : undefined) ??
      (reader.take(/\b(?:in |within )?an hour\b/) ? 60 : undefined);
    if (minutes) request.max_eta_minutes = minutes;

    const each = /\b(each|per (plate|person|dish|head)|a plate|a piece)\b/.test(reader.rest);
    const amount =
      reader.number(
        new RegExp(
          String.raw`\b(?:under|below|less than|within|max(?:imum)?|up ?to|at most|(?:not|no|nothing) (?:more than|over|above)|budget(?: of| is)?)\s*${CURRENCY}${NUMBER}(?:\s*(?:rupees|rs|bucks))?`,
        ),
      ) ??
      reader.number(new RegExp(String.raw`(?:₹|\brs\.?|\binr)\s*${NUMBER}`)) ??
      reader.number(new RegExp(String.raw`\b${NUMBER}\s*(?:rupees|rupaye|rs|bucks)\b`));
    if (amount) request[each ? 'max_price' : 'max_total'] = amount;

    const rating =
      reader.number(/\b(?:rated|rating)(?: of)?(?: above| over| at least)?\s*(\d(?:\.\d)?)\+?/) ??
      reader.number(/\b(\d(?:\.\d)?)\s*\+?\s*stars?\b/) ??
      (reader.take(/\b(?:top|best|highly|well)[ -]rated\b/) ? 4 : undefined);
    if (rating && rating <= 5) request.min_rating = rating;
  }

  private readExclusions(
    reader: Reader,
    request: Pick<OrderRequest, 'exclude_allergens' | 'exclude_terms' | 'unverifiable' | 'no_onion_garlic'>,
  ): void {
    const addAllergen = (term: string) => request.exclude_allergens.push(...canonicalAllergens(term));
    for (const term of ALLERGEN_TERMS) {
      if (reader.take(new RegExp(`\\b${escape(term)}s?[ -](?:free|allergy|allergies|intolerant|intolerance)\\b`)))
        addAllergen(term);
    }
    for (;;) {
      const clause = reader.take(
        /\b(?:no(?! (?:need|problem|issue|idea|thank|matter|worr|rush|hurry|delay|longer|more|less|one|over|above))|without|avoid|allergic to|allergy to|free of|free from|not contain\w*|don'?t want|(?<!\byou )(?:can'?t|cannot|can not|don'?t|do not|never) (?:eat|have|take|tolerate|digest)(?! (?:(?:too|very|so|anything) )?(?:spicy|hot)))\s+((?:any |[a-z]+)(?:(?:\s*,\s*|\s+(?:and|or|nor|&)\s+(?:no )?|\s+)[a-z]+){0,3})/,
      );
      if (!clause) break;
      let phrase = ` ${clause[1]} `;
      for (const term of ALLERGEN_TERMS) {
        const pattern = new RegExp(`\\b${escape(term)}s?\\b`, 'g');
        if (!pattern.test(phrase)) continue;
        // "no peanuts" is an allergen. "no paneer" only rules out that dish word.
        const medical = /^(allergic|allergy)/.test(clause[0].trim());
        if (medical || isAllergenName(term)) addAllergen(term);
        else request.exclude_terms.push(...words(term));
        phrase = phrase.replace(pattern, ' ');
      }
      // The clause ends where the sentence moves on: "no onion, I want a dosa".
      const [refused = '', ...others] = phrase.split(
        /(?=\b(?:under|for|in|with|from|i|im|order|but|please|something)\b)/,
      );
      const refusedWords = words(refused).filter((word) => !STOP_WORDS.has(word));
      request.exclude_terms.push(...refusedWords.filter((word) => this.vocabulary.has(word)));
      request.unverifiable.push(...refusedWords.filter((word) => !this.vocabulary.has(word)));
      reader.rest += ` ${others.join('')}`;
    }
    request.exclude_allergens = [...new Set(request.exclude_allergens)];
    const others = request.unverifiable.filter((word) => !['onion', 'garlic'].includes(word));
    if (others.length < request.unverifiable.length) request.no_onion_garlic = true;
    request.unverifiable = [...new Set(others)];
  }

  private readTaste(reader: Reader, request: OrderRequest): void {
    if (reader.take(/\b(?:not (?:too |so |very )?spicy|less spicy|non[ -]spicy|mild|milder|no spice|light|simple)\b/))
      request.max_spice = 2;
    else if (reader.take(/\b(?:very|extra|super|really) (?:spicy|hot)\b/)) request.min_spice = 4;
    else if (reader.take(/\b(?:spicy|spicier|fiery|hot)\b/)) request.min_spice = 3;
    if (reader.take(/\bnon[ -]?veg(?:etarian)?\b/)) request.veg_type = 'nonveg';
    else if (reader.take(/\bjain\b/)) request.jain_only = true;
    else if (reader.take(/\b(?:pure )?(?:vegetarian|vegan|veg)\b/)) request.veg_only = true;
    if (/\b(cheap|cheaper|cheapest|affordable|budget[ -]friendly)\b/.test(reader.rest)) request.sort_by = 'price';
    else if (/\b(quick|quicker|quickest|fast|faster|fastest|earliest|soonest|asap|urgent\w*)\b/.test(reader.rest))
      request.sort_by = 'eta';
  }
}

/**
 * Ask or act: a request is actionable once it says something about the food or sets a limit.
 * A meal name, a head count, a city or the diet we already know leave too much open.
 */
export function isActionable(request: OrderRequest): boolean {
  return Boolean(
    request.terms.length ||
    request.unknown_terms.length ||
    request.cuisine ||
    request.restaurant_id ||
    request.restaurant_guess ||
    request.max_total ||
    request.max_price ||
    request.max_eta_minutes ||
    request.min_rating ||
    request.min_spice !== undefined ||
    request.max_spice !== undefined ||
    request.veg_type ||
    request.exclude_allergens.length ||
    request.exclude_terms.length ||
    request.no_onion_garlic ||
    request.sort_by,
  );
}

/** "But no sambar": says what to leave out and nothing about what to order. */
export function onlyLeavesOut(request: OrderRequest): boolean {
  const { exclude_allergens, exclude_terms, unverifiable, no_onion_garlic, ...rest } = request;
  const leavesOut = exclude_allergens.length || exclude_terms.length || unverifiable.length || no_onion_garlic;
  return Boolean(leavesOut) && !isActionable({ ...rest, exclude_allergens: [], exclude_terms: [], unverifiable: [] });
}

/** Combines an answer with the half-specified request it answers. */
export function mergeRequests(earlier: OrderRequest, answer: OrderRequest): OrderRequest {
  const defined = Object.fromEntries(Object.entries(answer).filter(([, value]) => value !== undefined));
  return {
    ...earlier,
    ...defined,
    exclude_allergens: [...new Set([...earlier.exclude_allergens, ...answer.exclude_allergens])],
    exclude_terms: [...new Set([...earlier.exclude_terms, ...answer.exclude_terms])],
    unverifiable: [...new Set([...earlier.unverifiable, ...answer.unverifiable])],
  };
}
