import { useState } from 'react';
import { GroupBoard } from '../components/GroupBoard';
import { Wordmark } from '../components/Wordmark';
import { Problem, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { useAction } from '../lib/hooks';
import type { Meta } from '../lib/types';
import { useGroup } from './Group';

interface Seat {
  id: string;
  token: string;
}

const seatKey = (groupId: string) => `twiggy-group-${groupId}`;
const readSeat = (groupId: string): Seat | null =>
  JSON.parse(localStorage.getItem(seatKey(groupId)) ?? 'null') as Seat | null;

/** What a friend sees after opening an invite link. No account needed. */
export function GroupGuest({ groupId, meta }: { groupId: string; meta: Meta }) {
  const { group, setGroup, menu, error } = useGroup(groupId);
  const [seat, setSeat] = useState(() => readSeat(groupId));
  const join = useAction(async (name: string) => {
    const joined = await api.joinGroup(groupId, name);
    const next = { id: joined.participant_id, token: joined.guest_token };
    localStorage.setItem(seatKey(groupId), JSON.stringify(next));
    setSeat(next);
    setGroup(joined.group);
  });
  const change = useAction(async (dishId: string, quantity: number) =>
    setGroup((await api.setGroupItem(groupId, dishId, quantity, seat!.token)).group),
  );

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-6">
      <Wordmark />
      {error && <Problem>{error}</Problem>}
      {!group && !error && <Spinner label="Opening the group order" />}
      {group && (
        <>
          <h1 className="display max-w-[18ch] text-[clamp(2rem,6vw,3.6rem)]">
            {group.host_name} is ordering from {group.restaurant_name}
          </h1>
          {group.status === 'LOCKED' && (
            <p className="border-l-4 border-marigold bg-paper px-4 py-3">
              {group.host_name} has checked out. The basket is closed.
            </p>
          )}
          {group.status === 'OPEN' && !seat && (
            <form
              className="flex max-w-md flex-wrap gap-2.5"
              onSubmit={(event) => {
                event.preventDefault();
                void join.run(String(new FormData(event.currentTarget).get('name')));
              }}
            >
              <input
                name="name"
                required
                maxLength={40}
                className="field w-auto grow"
                placeholder="Your name"
                aria-label="Your name"
                autoComplete="given-name"
              />
              <button type="submit" className="btn btn-ink" disabled={join.busy}>
                Join the order
              </button>
            </form>
          )}
          {[join.error, change.error].filter(Boolean).map((message) => (
            <Problem key={message}>{message}</Problem>
          ))}
          {(seat || group.status === 'LOCKED') && (
            <GroupBoard
              group={group}
              menu={menu}
              me={seat?.id ?? ''}
              max={meta.max_item_quantity}
              busy={change.busy}
              onChange={(dishId, quantity) => void change.run(dishId, quantity)}
            />
          )}
        </>
      )}
    </main>
  );
}
