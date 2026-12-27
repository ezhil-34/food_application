import { llmConfigured } from '../config.js';
import { AppError } from '../lib/errors.js';
import { stricterDiet } from '../lib/guardrails.js';
import { rupees } from '../lib/pricing.js';
import { readableId } from '../lib/secrets.js';
import type { Services } from '../services/index.js';
import type { ChatMessage, TurnResult, User, UserLlmConfig } from '../types.js';
import { readConsent, type Consent } from './consent.js';
import {
  loadConversation,
  newConversation,
  saveConversation,
  type Conversation,
  type Pending,
} from './conversation.js';
import { costOf, type LlmUsage } from './llm.js';
import { LlmAgent } from './llmAgent.js';
import { farAwayWarning, Planner, type Reply, type Turn } from './planner.js';
import { Toolbox, type Emit } from './toolbox.js';
import { Understander } from './understand.js';

/**
 * Runs one chat turn. Consent is settled here, in code, before any engine sees the
 * message: a bare "yes" only ever means the pending action stored in the conversation.
 */
export class Genie {
  private readonly understander: Understander;
  private readonly planner: Planner;
  private readonly llm = new LlmAgent();
  private readonly busy = new Set<string>();

  constructor(private readonly services: Services) {
    this.understander = new Understander(services.catalogue);
    this.planner = new Planner(services, this.understander);
  }

  async history(user: User): Promise<ChatMessage[]> {
    return (await loadConversation(this.services.store, user.id)).messages;
  }

  reset(user: User): Promise<void> {
    return saveConversation(this.services.store, newConversation(user.id));
  }

  async chat(user: User, message: string, emit: Emit = () => {}, llmConfig?: UserLlmConfig): Promise<TurnResult> {
    if (this.busy.has(user.id)) throw new AppError('BUSY', 'Genie is still working on your last message.', 409);
    this.busy.add(user.id);
    try {
      return await this.run(user, message, emit, llmConfig);
    } finally {
      this.busy.delete(user.id);
    }
  }

  private async run(user: User, message: string, emit: Emit, llmConfig?: UserLlmConfig): Promise<TurnResult> {
    const started = performance.now();
    const conversation = await loadConversation(this.services.store, user.id);
    const understanding = this.understander.read(message);
    const consent = readConsent(message);
    if (!consent) conversation.language = understanding.language;
    this.rememberStated(conversation, understanding.stated);

    // Allergies mentioned in chat bind the tools for this conversation, exactly like saved ones.
    const eater: User = {
      ...user,
      diet: conversation.stated.diet ? stricterDiet(user.diet, conversation.stated.diet) : user.diet,
      allergens: [...new Set([...user.allergens, ...conversation.stated.allergens])],
    };

    const usage: LlmUsage = { input_tokens: 0, output_tokens: 0 };
    const tools = await Toolbox.open(this.services, eater, emit);
    try {
      const turn: Turn = { user: eater, message, language: conversation.language, understanding, conversation, tools };
      let engine: TurnResult['engine'] = 'code';
      let reply = consent ? await this.settle(turn, consent) : null;
      // "The second one" points at options that only the conversation state knows about.
      if (understanding.act.type === 'choose' && conversation.options.length > 0)
        reply = await this.planner.respond(turn);
      if (!reply) ({ reply, engine } = await this.think(turn, emit, usage, llmConfig));
      if (engine !== 'llm') emit('token', { text: reply.text });

      return await this.finish(turn, reply, { engine, usage, latency_ms: Math.round(performance.now() - started) });
    } finally {
      await tools.close();
    }
  }

  private rememberStated(conversation: Conversation, stated: { diet?: User['diet']; allergens: string[] }): void {
    const { diet, allergens } = conversation.stated;
    conversation.stated = {
      ...(stated.diet ? { diet: diet ? stricterDiet(diet, stated.diet) : stated.diet } : diet ? { diet } : {}),
      allergens: [...new Set([...allergens, ...stated.allergens])],
    };
  }

  private async think(
    turn: Turn,
    emit: Emit,
    usage: LlmUsage,
    llmConfig?: UserLlmConfig,
  ): Promise<{ reply: Reply; engine: 'llm' | 'planner' }> {
    if (llmConfig || llmConfigured) {
      try {
        const reply = await this.llm.respond(turn, emit, usage, llmConfig);
        return { reply: await this.ensurePreview(turn, reply), engine: 'llm' };
      } catch (error) {
        console.warn('Model unavailable:', error instanceof Error ? error.message : error);
        emit('token_reset', {});
        // Replaying the message after a partial edit could add a dish twice, so show what is there instead.
        if (turn.tools.cartChanged) {
          const text = turn.language === 'hinglish' ? 'Cart mein ab yeh hai.' : 'Here is your cart so far.';
          return { reply: await this.planner.preview(turn, text), engine: 'planner' };
        }
      }
    }
    return { reply: await this.planner.respond(turn), engine: 'planner' };
  }

  /** The model may forget the preview after an edit. The user still gets one. */
  private async ensurePreview(turn: Turn, reply: Reply): Promise<Reply> {
    if (turn.tools.cartChanged && !turn.tools.preview) await turn.tools.call('preview_order', {});
    const { preview } = turn.tools;
    if (!preview) return reply;
    const [line] = preview.cart.items.slice(-1);
    const farAway = farAwayWarning(preview.warnings);
    return {
      ...reply,
      ...(farAway && !/\bkm\b/.test(reply.text) ? { text: `${reply.text} ${farAway}` } : {}),
      kind: 'preview',
      focus_dish_id: line?.dish_id ?? null,
      pending: {
        kind: 'place',
        confirmation_id: preview.confirmation_id,
        total: preview.cart.total,
        asked_twice: false,
      },
    };
  }

  private async settle(turn: Turn, consent: Exclude<Consent, null>): Promise<Reply | null> {
    const { conversation, language, tools } = turn;
    const { pending } = conversation;
    const hindi = language === 'hinglish';

    if (!pending || pending.kind === 'details') {
      if (consent === 'no') {
        // "Cancel my order" with nothing pending is about an order that was already placed.
        if (turn.understanding.act.type === 'cancel_order') return null;
        return {
          kind: 'info',
          text: hindi ? 'Theek hai. Jab mann ho, bata dena.' : 'No problem. Tell me when you want something.',
        };
      }
      const cart = await tools.call('view_cart', {});
      if (cart.ok && cart.data.items.length > 0) {
        return this.planner.preview(turn, hindi ? 'Pehle ek baar dekh lo.' : 'Here is your order first.');
      }
      return {
        kind: 'question',
        text: hindi
          ? 'Abhi confirm karne ko kuch nahi hai. Kya mangwaun?'
          : "There's nothing to confirm yet. What would you like to eat?",
      };
    }

    if (consent === 'no') return this.planner.declined(turn);

    switch (pending.kind) {
      case 'add_dish':
        return this.planner.addAndPreview(turn, pending.option, pending.quantity, { replaceCart: pending.replace });
      case 'add_several':
        return this.planner.addSeveral(turn, pending.items, { replaceCart: pending.replace });
      case 'restaurant':
        return this.planner.orderFrom(turn, pending.restaurant_id, pending.request);
      case 'place':
        return this.place(turn, pending);
    }
  }

  private async place(turn: Turn, pending: Extract<Pending, { kind: 'place' }>): Promise<Reply> {
    const hindi = turn.language === 'hinglish';
    const placed = await turn.tools.call('place_order', {
      confirmation_id: pending.confirmation_id,
      confirm_high_value: pending.asked_twice,
    });
    // The ordering code decides what counts as a large order, and refuses it the first time.
    if (!placed.ok && placed.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED') {
      const total = rupees(pending.total);
      return {
        kind: 'question',
        text: hindi
          ? `Yeh ${total} ka bada order hai. Pakka place kar doon?`
          : `Checking once more because this is a large order: ${total}. Are you sure you want me to place it?`,
        pending: { ...pending, asked_twice: true },
      };
    }
    if (placed.ok) {
      const { restaurant_name, eta_minutes, total } = placed.data;
      return {
        kind: 'placed',
        text: hindi
          ? `Order ho gaya! ${restaurant_name}, ${rupees(total)}, lagbhag ${eta_minutes} min mein pahunchega.`
          : `Ordered. ${restaurant_name} has it, ${rupees(total)} in all, arriving in about ${eta_minutes} min.`,
        focus_dish_id: null,
      };
    }
    if (placed.code === 'CART_CHANGED' || placed.code === 'CONFIRMATION_EXPIRED') {
      const lead =
        placed.code === 'CART_CHANGED'
          ? hindi
            ? 'Cart badal gaya hai, ek baar phir dekh lo.'
            : 'Your cart changed since I showed it to you, so here it is again.'
          : hindi
            ? 'Preview purana ho gaya tha, naya yeh raha.'
            : 'That preview expired, so here is a fresh one.';
      return this.planner.preview(turn, lead);
    }
    return { kind: placed.code.endsWith('_VIOLATION') ? 'refusal' : 'info', text: placed.message };
  }

  private async finish(
    { conversation, message, tools }: Turn,
    reply: Reply,
    stats: Pick<TurnResult, 'engine' | 'usage' | 'latency_ms'>,
  ): Promise<TurnResult> {
    const now = new Date().toISOString();
    const options = reply.options ?? [];
    const preview = reply.pending?.kind === 'place' ? tools.preview : null;
    const answer: ChatMessage = {
      id: readableId('M', 8),
      role: 'assistant',
      content: reply.text,
      created_at: now,
      kind: reply.kind,
      tool_calls: tools.calls,
      options,
      preview,
      order_id: tools.order?.id ?? null,
      awaits_yes: Boolean(reply.pending && reply.pending.kind !== 'details'),
    };
    await saveConversation(this.services.store, {
      ...conversation,
      messages: [
        ...conversation.messages,
        { id: readableId('M', 8), role: 'user', content: message, created_at: now },
        answer,
      ],
      pending: reply.pending ?? null,
      options,
      alternative_to: reply.alternative_to ?? null,
      focus_dish_id: reply.focus_dish_id === undefined ? conversation.focus_dish_id : reply.focus_dish_id,
    });
    return {
      message: answer,
      reply: reply.text,
      kind: reply.kind,
      preview,
      order: tools.order,
      options,
      tool_calls: tools.calls,
      cost_usd: costOf(stats.usage),
      ...stats,
    };
  }
}
