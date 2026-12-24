import { config, firestoreConfigured } from '../config.js';
import type { Store } from './types.js';

/** Firestore when credentials are present, otherwise a local SQLite file. */
export async function openStore(): Promise<Store> {
  const useFirestore = config.DATA_STORE === 'firestore' || (config.DATA_STORE === 'auto' && firestoreConfigured());
  if (useFirestore) {
    const { FirestoreStore } = await import('./firestore.js');
    return new FirestoreStore();
  }
  const { SqliteStore } = await import('./sqlite.js');
  return new SqliteStore(config.SQLITE_PATH);
}

export type { Store } from './types.js';
