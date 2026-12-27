import { useCallback, useEffect, useState } from 'react';
import { GroupBoard } from '../components/GroupBoard';
import { CopyButton, Problem, Spinner } from '../components/ui';
import { api, listen } from '../lib/api';
import { joinWords, plural } from '../lib/format';
import { useAction } from '../lib/hooks';
import { useSession } from '../lib/session';
import type { DishView, PublicGroupOrder, SkippedItem } from '../lib/types';

/** Follows one group order live. */
export function useGroup(id: string | null) {
  const [group, setGroup] = useState<PublicGroupOrder | null>(null);
  const [menu, setMenu] = useState<DishView[]>([]);
  const load = useAction(async (groupId: string) => {
    const found = await api.group(groupId);
    setGroup(found.group);
    setMenu(found.dishes);
  });
  useEffect(() => {
    setGroup(null);
    if (!id) return;
    void load.run(id);
    return listen(`/groups/${id}/events`, { group: setGroup }, () => void load.run(id));
  }, [id, load.run]);
  return { group, setGroup, menu, error: load.error };
}

export function Group() {
  const { meta, setCart, setPreview, go } = useSession();
  const [current, setCurrent] = useState<string | null | undefined>(undefined);
  const { group, setGroup, menu, error } = useGroup(current ?? null);
  const [skipped, setSkipped] = useState<SkippedItem[]>([]);

  const find = useCallback(async () => {
    const { groups } = await api.groups();
    setCurrent(groups.find(({ status }) => status === 'OPEN')?.id ?? null);
  }, []);
  useEffect(() => void find().catch(() => setCurrent(null)), [find]);

  const change = useAction(async (dishId: string, quantity: number) =>
    setGroup((await api.setGroupItem(current!, dishId, quantity)).group),
  );
  const checkout = useAction(async () => {
    const result = await api.checkoutGroup(current!);
    setCart(result.preview.cart);
    setPreview(result.preview);
    setSkipped(result.skipped);
    setCurrent(null);
  });

  return (
    <div className="space-y-6">
      <h1 className="display text-[clamp(2rem,5vw,3.4rem)]">Order together</h1>
      {skipped.length > 0 && (
        <div role="status" className="border-l-4 border-marigold bg-paper px-4 py-3">
          <p className="label">
            {plural(skipped.length, 'dish', 'dishes')} left out, because the order goes on your profile:
          </p>
          <ul>
            {skipped.map((item, index) => (
              <li key={index}>
                {item.added_by}'s {item.name}. {item.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      {current === undefined && <Spinner />}
      {current === null && (
        <div className="max-w-prose space-y-4">
          <p>
            Pick a kitchen, share one link, and everyone adds their own dishes. Friends don't need an account. You check
            out once, for all of you.
          </p>
          <button type="button" className="btn btn-ink" onClick={() => go('/menu')}>
            Pick a kitchen
          </button>
        </div>
      )}
      {error && <Problem>{error}</Problem>}
      {group && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <p className="mr-auto">
              {group.participants.length === 1
                ? 'Send this link to your friends.'
                : `With ${joinWords(group.participants.slice(1).map(({ name }) => name))}.`}
            </p>
            <CopyButton text={`${window.location.origin}/g/${group.id}`} label="Copy invite link" />
            <button
              type="button"
              className="btn btn-go"
              disabled={checkout.busy || group.items.length === 0}
              onClick={() => void checkout.run()}
            >
              Check out for everyone
            </button>
          </div>
          {[change.error, checkout.error].filter(Boolean).map((message) => (
            <Problem key={message}>{message}</Problem>
          ))}
          <GroupBoard
            group={group}
            menu={menu}
            me="host"
            max={meta.max_item_quantity}
            busy={change.busy}
            onChange={(dishId, quantity) => void change.run(dishId, quantity)}
          />
        </>
      )}
    </div>
  );
}
