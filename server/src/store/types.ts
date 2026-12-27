export const COLLECTIONS = [
  'users',
  'sessions',
  'menus',
  'meta',
  'carts',
  'order_confirmations',
  'orders',
  'conversations',
  'kitchen_messages',
  'kitchen_reads',
  'group_orders',
  'handovers',
  'partner_invites',
] as const;
export type Collection = (typeof COLLECTIONS)[number];

/** Equality on each field; an array means "any of these values". */
export type Filter = Record<string, string | number | boolean | readonly string[]>;

export interface StoreReader {
  get<T extends object>(collection: Collection, id: string): Promise<T | null>;
  find<T extends object>(collection: Collection, filter: Filter): Promise<T[]>;
}

/**
 * Optimistic transaction. All reads must happen before the first write, and the
 * body may run more than once, so it must not have side effects of its own.
 */
export interface StoreTransaction extends StoreReader {
  set(collection: Collection, id: string, doc: object): void;
  delete(collection: Collection, id: string): void;
}

export interface Store extends StoreReader {
  readonly driver: 'sqlite' | 'firestore';
  set(collection: Collection, id: string, doc: object): Promise<void>;
  setMany(collection: Collection, docs: ReadonlyArray<{ id: string; doc: object }>): Promise<void>;
  delete(collection: Collection, id: string): Promise<void>;
  transaction<R>(body: (tx: StoreTransaction) => Promise<R>): Promise<R>;
  close(): Promise<void>;
}

export class ReadAfterWriteError extends Error {
  constructor() {
    super('Store transactions must finish reading before they start writing.');
  }
}
