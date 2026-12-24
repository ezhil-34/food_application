import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Store } from '../src/store/types.js';

/** Both drivers have to pass the same checks, so the app behaves the same on either. */
export function storeContract(name: string, open: () => Promise<{ store: Store; dispose: () => Promise<void> }>): void {
  describe(`${name} store`, () => {
    let store: Store;
    let dispose: () => Promise<void>;
    before(async () => {
      ({ store, dispose } = await open());
    });
    after(async () => {
      await dispose();
      await store.close();
    });

    it('reads back what it wrote, and null for what it did not', async () => {
      const doc = { id: 'a', tags: ['x'], nested: { n: 1.5, none: null } };
      await store.set('carts', 'a', doc);
      assert.deepEqual(await store.get('carts', 'a'), doc);
      assert.equal(await store.get('carts', 'missing'), null);
      await store.delete('carts', 'a');
      assert.equal(await store.get('carts', 'a'), null);
    });

    it('finds by every given field', async () => {
      await store.setMany('orders', [
        { id: '1', doc: { id: '1', user_id: 'u', status: 'PLACED' } },
        { id: '2', doc: { id: '2', user_id: 'u', status: 'DELIVERED' } },
        { id: '3', doc: { id: '3', user_id: 'v', status: 'PLACED' } },
      ]);
      const found = await store.find<{ id: string }>('orders', { user_id: 'u', status: 'PLACED' });
      assert.deepEqual(
        found.map(({ id }) => id),
        ['1'],
      );
    });

    it('loses no write when transactions race', async () => {
      await store.set('meta', 'counter', { n: 0 });
      const add = () =>
        store.transaction(async (tx) => {
          const current = await tx.get<{ n: number }>('meta', 'counter');
          tx.set('meta', 'counter', { n: current!.n + 1 });
        });
      await Promise.all([add(), add(), add(), add()]);
      assert.deepEqual(await store.get('meta', 'counter'), { n: 4 });
    });

    it('writes nothing when a transaction throws', async () => {
      await store.set('meta', 'safe', { n: 1 });
      await assert.rejects(
        store.transaction(async (tx) => {
          await tx.get('meta', 'safe');
          tx.set('meta', 'safe', { n: 2 });
          throw new Error('stop');
        }),
        /stop/,
      );
      assert.deepEqual(await store.get('meta', 'safe'), { n: 1 });
    });
  });
}
