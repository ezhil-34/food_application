import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { timeOf } from '../lib/format';
import { useAction } from '../lib/hooks';
import { useSession } from '../lib/session';
import type { KitchenMessage } from '../lib/types';
import { Problem, Spinner } from './ui';

interface Props {
  restaurantId: string;
  customerId: string;
}

const sideOf = {
  user: (restaurantId: string, _customerId: string) => ({
    load: () => api.kitchenThread(restaurantId),
    send: (text: string) => api.messageKitchen(restaurantId, text),
    markRead: () => api.markKitchenRead(restaurantId),
  }),
  partner: (_restaurantId: string, customerId: string) => ({
    load: () => api.partner.thread(customerId),
    send: (text: string) => api.partner.message(customerId, text),
    markRead: () => api.partner.markRead(customerId),
  }),
};

/** Direct line between a customer and a restaurant. Both sides use this component. */
export function KitchenChat({ restaurantId, customerId }: Props) {
  const { user, latestKitchenMessage, reconnects, refreshThreads } = useSession();
  const me = user.role;
  const { load, send, markRead } = sideOf[me](restaurantId, customerId);
  const [messages, setMessages] = useState<KitchenMessage[] | null>(null);
  const [text, setText] = useState('');
  const list = useRef<HTMLOListElement>(null);
  const add = (message: KitchenMessage) =>
    setMessages((current) => (current?.some(({ id }) => id === message.id) ? current : [...(current ?? []), message]));

  const loader = useAction(async () => setMessages((await load()).messages));
  useEffect(() => {
    setMessages(null);
    void loader.run();
  }, [restaurantId, customerId, loader.run]);
  useEffect(() => {
    if (reconnects > 0) void loader.run();
  }, [reconnects, loader.run]);
  useEffect(() => {
    if (latestKitchenMessage?.restaurant_id === restaurantId && latestKitchenMessage.user_id === customerId)
      add(latestKitchenMessage);
  }, [latestKitchenMessage, restaurantId, customerId]);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [messages]);

  // Showing a message is reading it.
  const lastIncoming = messages?.findLast(({ sender }) => sender !== me)?.id;
  useEffect(() => {
    if (lastIncoming) void markRead().then(refreshThreads, () => {});
  }, [lastIncoming, restaurantId, customerId, refreshThreads]);

  const post = useAction(async () => {
    const { message } = await send(text.trim());
    add(message);
    setText('');
  });

  if (loader.error) return <Problem onRetry={() => void loader.run()}>{loader.error}</Problem>;
  if (!messages) return <Spinner label="Loading messages" />;
  return (
    <div className="space-y-3">
      <ol ref={list} className="scroll-thin max-h-72 min-h-24 space-y-2 overflow-y-auto" aria-live="polite">
        {messages.length === 0 && (
          <li className="text-ink-2">
            {me === 'user' ? 'No messages yet. Ask about ingredients, spice or timing.' : 'No messages yet.'}
          </li>
        )}
        {messages.map((message) => (
          <li
            key={message.id}
            className={`w-fit max-w-[85%] rounded-lg px-3.5 pb-1.5 pt-2 ${message.sender === me ? 'ml-auto bg-ink text-paper' : 'bg-ground'}`}
          >
            {message.text}
            <span className="ml-2 text-[0.82rem] opacity-75">{timeOf(message.created_at)}</span>
          </li>
        ))}
      </ol>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim()) void post.run();
        }}
      >
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={1000}
          className="field"
          aria-label="Message"
          placeholder="Write a message"
        />
        <button type="submit" className="btn btn-ink" disabled={post.busy || !text.trim()}>
          Send
        </button>
      </form>
      {post.error && <Problem>{post.error}</Problem>}
    </div>
  );
}
