import { useEffect, useRef, useState } from 'react';
import { timeOf } from '../lib/format';
import { useAction } from '../lib/hooks';
import { useSession } from '../lib/session';
import type { KitchenMessage } from '../lib/types';
import { Problem, Spinner } from './ui';

interface Props {
  me: KitchenMessage['sender'];
  restaurantId: string;
  customerId: string;
  load: () => Promise<{ messages: KitchenMessage[] }>;
  send: (text: string) => Promise<{ message: KitchenMessage }>;
}

/** Direct line between a diner and a kitchen. Both sides use this component. */
export function KitchenChat({ me, restaurantId, customerId, load, send }: Props) {
  const { latestKitchenMessage } = useSession();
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
    if (latestKitchenMessage?.restaurant_id === restaurantId && latestKitchenMessage.user_id === customerId)
      add(latestKitchenMessage);
  }, [latestKitchenMessage, restaurantId, customerId]);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [messages]);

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
        {messages.length === 0 && <li className="text-ink-2">No messages yet. Ask about spice, packing or timing.</li>}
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
