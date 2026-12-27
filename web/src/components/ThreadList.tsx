import { plural } from '../lib/format';

interface Props {
  items: Array<{ id: string; name: string; last_message: string; unread: number }>;
  selected: string | null;
  onSelect: (id: string, name: string) => void;
}

export const Unread = ({ count }: { count: number }) =>
  count > 0 && (
    <span
      className="inline-grid min-w-6 place-items-center rounded-full bg-chilli px-1.5 pt-0.5 text-[0.85rem] font-bold leading-5 text-paper"
      aria-label={plural(count, 'unread message')}
    >
      {count > 99 ? '99+' : count}
    </span>
  );

/** Conversations, newest first. Customers and restaurants both use it. */
export const ThreadList = ({ items, selected, onSelect }: Props) => (
  <ul className="space-y-2">
    {items.map(({ id, name, last_message, unread }) => (
      <li key={id}>
        <button
          type="button"
          aria-current={selected === id ? 'true' : undefined}
          className={`w-full border-2 px-3 py-2 text-left ${selected === id ? 'border-ink bg-paper' : 'border-line hover:border-ink'}`}
          onClick={() => onSelect(id, name)}
        >
          <span className="flex items-center justify-between gap-2">
            <span className="label truncate">{name}</span>
            <Unread count={unread} />
          </span>
          <span className="block truncate text-ink-2">{last_message}</span>
        </button>
      </li>
    ))}
  </ul>
);
