import { randomBytes } from 'node:crypto';
import { firestoreConfigured } from '../../src/config.js';
import { FirestoreStore } from '../../src/store/firestore.js';
import type { Collection } from '../../src/store/types.js';
import { storeContract } from '../store-contract.js';

/**
 * Runs against the real project in server/.env, inside collections with a random
 * prefix that nothing else reads. Every document it writes is deleted afterwards.
 */
if (firestoreConfigured()) {
  storeContract('Firestore', async () => {
    const store = new FirestoreStore(`check_${randomBytes(4).toString('hex')}_`);
    const written: Array<[Collection, string]> = [
      ['carts', 'a'],
      ['orders', '1'],
      ['orders', '2'],
      ['orders', '3'],
      ['meta', 'counter'],
      ['meta', 'safe'],
    ];
    return {
      store,
      dispose: async () => void (await Promise.all(written.map(([name, id]) => store.delete(name, id)))),
    };
  });
} else {
  console.log('Skipped: no Firestore credentials in server/.env.');
}
