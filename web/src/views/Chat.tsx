import { KeyRound } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Composer } from '../components/Composer';
import { loadLlmConfig, LlmSettings, providerLabel, saveLlmConfig } from '../components/LlmSettings';
import { MatchboxLabel } from '../components/MatchboxLabel';
import { ToolTrace, type LiveCall } from '../components/ToolTrace';
import { Tracker } from '../components/Tracker';
import { Problem, VegMark } from '../components/ui';
import { api, chat } from '../lib/api';
import { rupees } from '../lib/format';
import { useSession } from '../lib/session';
import { speak, type SpokenLanguage } from '../lib/speech';
import type { ChatMessage, DishOption, Suggestion, UserLlmConfig } from '../lib/types';

const ORDINALS = ['first', 'second', 'third'];

interface LiveTurn {
  text: string;
  calls: LiveCall[];
}

function Options({ options, onPick }: { options: DishOption[]; onPick: ((index: number) => void) | null }) {
  return (
    <ul className="grid gap-2.5 sm:grid-cols-3">
      {options.map((option, index) => (
        <li key={option.dish_id} className="flex flex-col border-2 border-line bg-paper p-3">
          <p className="label flex items-start gap-2 leading-tight">
            <span className="mt-0.5">
              <VegMark type={option.veg_type} />
            </span>
            {option.name}
          </p>
          <p className="mt-1 text-[0.95rem] text-ink-2">{option.restaurant_name}</p>
          <p className="mt-auto pt-2">
            <span className="label">{rupees(option.price)}</span>, {option.eta_minutes} min
          </p>
          {onPick && (
            <button type="button" className="btn btn-sm mt-2" onClick={() => onPick(index)}>
              Pick this
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function Reply({ message, latest, onSend }: { message: ChatMessage; latest: boolean; onSend: (text: string) => void }) {
  const { orders, preview, cuisineOf } = useSession();
  const order = message.kind === 'placed' ? orders.find(({ id }) => id === message.order_id) : undefined;
  const shown = message.preview?.cart;
  const canPlace = message.kind !== 'preview' || preview?.confirmation_id === message.preview?.confirmation_id;
  return (
    <article className="max-w-[46rem] space-y-2.5">
      <ToolTrace calls={(message.tool_calls ?? []).map((call) => ({ id: call.id, tool: call.tool, done: call }))} />
      <div className="flex items-start gap-4">
        {shown?.restaurant_id && (
          <MatchboxLabel
            name={shown.restaurant_name!}
            cuisine={cuisineOf(shown.restaurant_id)}
            className="hidden w-32 shrink-0 sm:block"
          />
        )}
        <p className="whitespace-pre-line text-[1.2rem] leading-snug text-pretty">{message.content}</p>
      </div>
      {latest && message.awaits_yes && canPlace && (
        <div className="flex gap-2.5">
          <button type="button" className="btn btn-go" onClick={() => onSend('yes')}>
            Yes, go ahead
          </button>
          <button type="button" className="btn" onClick={() => onSend('no')}>
            No
          </button>
        </div>
      )}
      {!!message.options?.length && (
        <div className="space-y-1.5">
          {message.kind === 'preview' && <p className="text-ink-2">Or have one of these instead:</p>}
          <Options options={message.options} onPick={latest ? (index) => onSend(`the ${ORDINALS[index]} one`) : null} />
        </div>
      )}
      {order && (
        <div className="frame max-w-xl p-5">
          <Tracker order={order} />
        </div>
      )}
    </article>
  );
}

function Welcome({ onSend }: { onSend: (text: string) => void }) {
  const { user, meta } = useSession();
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  useEffect(() => {
    void api.suggestions().then(setSuggestion, () => {});
  }, [user]);

  return (
    <div className="space-y-7 pt-2">
      <h1 className="display max-w-[14ch] text-[clamp(2.4rem,6.5vw,4.6rem)]">
        What do you feel like{user.sandbox ? '' : `, ${user.name.split(' ')[0]}`}?
      </h1>
      <ul className="scroll-thin -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:flex-wrap">
        {meta.chat_starters.map((starter) => (
          <li key={starter}>
            <button type="button" className="chip" onClick={() => onSend(starter)}>
              {starter}
            </button>
          </li>
        ))}
      </ul>
      {suggestion && suggestion.dishes.length > 0 && (
        <section aria-label="Suggestions for now">
          <h2 className="text-lg">
            <span className="label">{suggestion.headline}.</span> {suggestion.reason}
          </h2>
          <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-5 lg:grid-cols-4">
            {suggestion.dishes.slice(0, 4).map((dish) => (
              <li key={dish.id}>
                <button
                  type="button"
                  className="group block w-full text-left"
                  onClick={() => onSend(`${dish.name} from ${dish.restaurant_name}`)}
                >
                  <MatchboxLabel
                    name={dish.restaurant_name}
                    cuisine={dish.cuisine}
                    className="w-full transition-transform group-hover:-rotate-2"
                  />
                  <span className="mt-2 flex items-start gap-2 leading-tight">
                    <VegMark type={dish.veg_type} />
                    <span>
                      <span className="label">{dish.name}</span>
                      <span className="block text-ink-2">
                        {rupees(dish.price)}, {dish.eta_minutes} min
                      </span>
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function Chat() {
  const { meta, setCart, setPreview, upsertOrder } = useSession();
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [live, setLive] = useState<LiveTurn | null>(null);
  const [failed, setFailed] = useState<{ text: string; reason: string } | null>(null);
  const [language, setLanguage] = useState<SpokenLanguage>('en-IN');
  const [aloud, setAloud] = useState(false);
  const [llmConfig, setLlmConfig] = useState<UserLlmConfig | null>(() => loadLlmConfig());
  const [showLlmSettings, setShowLlmSettings] = useState(false);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const updateLlmConfig = useCallback((next: UserLlmConfig | null) => {
    setLlmConfig(next);
    saveLlmConfig(next);
    setFallbackNotice(null);
  }, []);

  useEffect(() => {
    void api.history().then(
      ({ messages: past }) => {
        setMessages(past);
        setPreview(past.at(-1)?.preview ?? null);
      },
      () => setMessages([]),
    );
  }, [setPreview]);

  useEffect(() => {
    if (messages?.length || live) end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [messages, live]);

  const send = useCallback(
    async (text: string, spoken = false) => {
      setFailed(null);
      setFallbackNotice(null);
      setLive({ text: '', calls: [] });
      const mine: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content: text,
        created_at: new Date().toISOString(),
      };
      setMessages((current) => [...(current ?? []), mine]);
      const update = (change: (turn: LiveTurn) => LiveTurn) => setLive((turn) => turn && change(turn));
      try {
        const turn = await chat(
          text,
          (event, data) => {
            if (event === 'tool_start') update((t) => ({ ...t, calls: [...t.calls, data as LiveCall] }));
            if (event === 'tool_end') {
              const done = data as NonNullable<LiveCall['done']>;
              update((t) => ({ ...t, calls: t.calls.map((call) => (call.id === done.id ? { ...call, done } : call)) }));
            }
            if (event === 'token') update((t) => ({ ...t, text: t.text + (data as { text: string }).text }));
            if (event === 'token_reset') update((t) => ({ ...t, text: '' }));
            if (event === 'cart') setCart(data as Parameters<typeof setCart>[0]);
            if (event === 'preview') setPreview(data as Parameters<typeof setPreview>[0]);
            if (event === 'order') upsertOrder(data as Parameters<typeof upsertOrder>[0]);
          },
          llmConfig,
        );
        if (llmConfig && turn.engine === 'planner') {
          setFallbackNotice(
            `${providerLabel(llmConfig.provider)} couldn't be reached with that key — answered using the local planner.`,
          );
        }
        setMessages((current) => [...(current ?? []), turn.message]);
        if (aloud || spoken) speak(turn.reply, language);
      } catch (error) {
        setFailed({ text, reason: error instanceof Error ? error.message : 'Something went wrong.' });
      } finally {
        setLive(null);
        void api.cart().then(
          ({ cart }) => setCart(cart),
          () => {},
        );
      }
    },
    [aloud, language, llmConfig, setCart, setPreview, upsertOrder],
  );

  if (!messages) return null;
  return (
    <div className="flex min-h-full flex-col">
      {(messages.length > 0 || live) && <h1 className="sr-only">Chat with Genie</h1>}
      <div className="grow space-y-7 pb-6" aria-live="polite">
        {messages.length === 0 && !live && <Welcome onSend={(text) => void send(text)} />}
        {messages.map((message, index) =>
          message.role === 'user' ? (
            <p
              key={message.id}
              className="ml-auto w-fit max-w-[85%] rounded-lg rounded-br-none bg-ink px-4 pb-2 pt-2.5 text-[1.1rem] leading-snug text-paper"
            >
              {message.content}
            </p>
          ) : (
            <Reply
              key={message.id}
              message={message}
              latest={index === messages.length - 1 && !live}
              onSend={(text) => void send(text)}
            />
          ),
        )}
        {live && (
          <div className="max-w-[46rem] space-y-2.5">
            {live.calls.length > 0 ? (
              <ToolTrace calls={live.calls} live />
            ) : (
              !live.text && <p className="text-ink-2">Reading that…</p>
            )}
            {live.text && <p className="text-[1.2rem] leading-snug">{live.text}</p>}
          </div>
        )}
        {failed && <Problem onRetry={() => void send(failed.text)}>{failed.reason}</Problem>}
        <div ref={end} className="scroll-mb-44" />
      </div>
      <div className="sticky bottom-0 z-10 -mx-4 border-t-2 border-line bg-ground px-4 pb-3 pt-3 max-lg:bottom-[calc(3.9rem+env(safe-area-inset-bottom))]">
        {showLlmSettings && (
          <LlmSettings
            value={llmConfig}
            serverDefaultModel={meta.assistant.engine === 'llm' ? meta.assistant.model : null}
            onChange={updateLlmConfig}
            onClose={() => setShowLlmSettings(false)}
          />
        )}
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[0.9rem] text-ink-2">
          <button
            type="button"
            className="inline-flex items-center gap-1.5 underline underline-offset-4 hover:text-ink"
            onClick={() => setShowLlmSettings((open) => !open)}
          >
            <KeyRound size={14} aria-hidden />
            {llmConfig
              ? `Using ${providerLabel(llmConfig.provider)}${llmConfig.model ? ` (${llmConfig.model})` : ''}`
              : meta.assistant.engine === 'llm'
                ? `Using server LLM (${meta.assistant.model ?? 'configured'}) — add your key`
                : 'Using local planner — add API key'}
          </button>
          {fallbackNotice && (
            <span role="status" className="text-chilli">
              {fallbackNotice}
            </span>
          )}
        </div>
        <Composer
          busy={live !== null}
          language={language}
          onLanguage={setLanguage}
          aloud={aloud}
          onAloud={setAloud}
          onSend={(text, spoken) => void send(text, spoken)}
        />
        {messages.length > 0 && (
          <button
            type="button"
            className="absolute bottom-3 right-4 text-[0.95rem] text-ink-2 underline underline-offset-4 hover:text-ink"
            onClick={() => void api.clearChat().then(() => setMessages([]))}
          >
            New chat
          </button>
        )}
      </div>
    </div>
  );
}
