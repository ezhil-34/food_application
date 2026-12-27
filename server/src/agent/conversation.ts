import type { Store } from '../store/index.js';
import type { ChatMessage, Diet, DishOption, DishView } from '../types.js';
import type { Language } from './lexicon.js';
import type { OrderRequest } from './understand.js';

export interface Portion {
  option: DishOption;
  quantity: number;
}

/** What a bare "yes" would mean right now. Only code reads or writes this, never the model. */
export type Pending =
  | { kind: 'place'; confirmation_id: string; total: number; asked_twice: boolean }
  | { kind: 'add_dish'; option: DishOption; quantity: number; replace: boolean }
  | { kind: 'add_several'; items: Portion[]; replace: boolean }
  | { kind: 'restaurant'; restaurant_id: string; request: OrderRequest }
  | { kind: 'details'; request: OrderRequest };

export interface Conversation {
  user_id: string;
  messages: ChatMessage[];
  pending: Pending | null;
  options: DishOption[];
  alternative_to: string | null;
  /** The dish "it" refers to: whatever was added or changed last. */
  focus_dish_id: string | null;
  /** Diet and allergies mentioned in chat but not saved to the profile. */
  stated: { diet?: Diet; allergens: string[] };
  language: Language;
  updated_at: string;
}

const KEPT_MESSAGES = 40;

export const newConversation = (userId: string): Conversation => ({
  user_id: userId,
  messages: [],
  pending: null,
  options: [],
  alternative_to: null,
  focus_dish_id: null,
  stated: { allergens: [] },
  language: 'en',
  updated_at: new Date().toISOString(),
});

export const loadConversation = async (store: Store, userId: string) =>
  (await store.get<Conversation>('conversations', userId)) ?? newConversation(userId);

export const saveConversation = (store: Store, conversation: Conversation) =>
  store.set('conversations', conversation.user_id, {
    ...conversation,
    messages: conversation.messages.slice(-KEPT_MESSAGES),
    updated_at: new Date().toISOString(),
  });

export const toOption = (dish: DishView): DishOption => ({
  dish_id: dish.id,
  name: dish.name,
  restaurant_id: dish.restaurant_id,
  restaurant_name: dish.restaurant_name,
  price: dish.price,
  veg_type: dish.veg_type,
  spice_level: dish.spice_level,
  eta_minutes: dish.eta_minutes,
  rating: dish.rating,
});
