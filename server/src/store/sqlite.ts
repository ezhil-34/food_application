import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  COLLECTIONS,
  ReadAfterWriteError,
  type Collection,
  type Filter,
  type Store,
  type StoreTransaction,
} from './types.js';

const INDEXED_FIELDS: Partial<Record<Collection, string[]>> = {
  users: ['email', 'restaurant_id'],
  sessions: ['user_id'],
  orders: ['user_id', 'restaurant_id', 'status'],
  kitchen_messages: ['user_id', 'restaurant_id'],
  kitchen_reads: ['user_id', 'restaurant_id'],
  group_orders: ['host_user_id'],
  handovers: ['rider_token'],
};

const MAX_ATTEMPTS = 8;

interface Row {
  id: string;
  rev: number;
  body: string;
}

const field = (name: string) => {
  if (!/^[a-z_]+$/.test(name)) throw new Error(`Unsupported filter field: ${name}`);
  return `json_extract(body, '$.${name}')`;
};

const sqlValue = (value: string | number | boolean) => (typeof value === 'boolean' ? Number(value) : value);

/** Documents as JSON rows, with a revision per row so transactions can detect conflicts. */
export class SqliteStore implements Store {
  readonly driver = 'sqlite' as const;
  private readonly db: DatabaseSync;

  constructor(file: string) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
    for (const name of COLLECTIONS) {
      this.db.exec(
        `CREATE TABLE IF NOT EXISTS ${name} (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, body TEXT NOT NULL) STRICT`,
      );
      for (const column of INDEXED_FIELDS[name] ?? []) {
        this.db.exec(`CREATE INDEX IF NOT EXISTS ${name}_${column} ON ${name} (${field(column)})`);
      }
    }
  }

  private row(collection: Collection, id: string): Row | undefined {
    return this.db.prepare(`SELECT id, rev, body FROM ${collection} WHERE id = ?`).get(id) as Row | undefined;
  }

  private rows(collection: Collection, filter: Filter): Row[] {
    const clauses: string[] = [];
    const values: Array<string | number> = [];
    for (const [name, wanted] of Object.entries(filter)) {
      const options = Array.isArray(wanted) ? (wanted as readonly string[]) : [wanted as string | number | boolean];
      clauses.push(`${field(name)} IN (${options.map(() => '?').join(', ')})`);
      values.push(...options.map(sqlValue));
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    return this.db
      .prepare(`SELECT id, rev, body FROM ${collection} ${where} ORDER BY id`)
      .all(...values) as unknown as Row[];
  }

  private write(collection: Collection, id: string, doc: object): void {
    this.db
      .prepare(
        `INSERT INTO ${collection} (id, rev, body) VALUES (?, 1, ?)
         ON CONFLICT (id) DO UPDATE SET rev = rev + 1, body = excluded.body`,
      )
      .run(id, JSON.stringify(doc));
  }

  private erase(collection: Collection, id: string): void {
    this.db.prepare(`DELETE FROM ${collection} WHERE id = ?`).run(id);
  }

  private atomically(work: () => void): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      work();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async get<T extends object>(collection: Collection, id: string): Promise<T | null> {
    const row = this.row(collection, id);
    return row ? (JSON.parse(row.body) as T) : null;
  }

  async find<T extends object>(collection: Collection, filter: Filter): Promise<T[]> {
    return this.rows(collection, filter).map((row) => JSON.parse(row.body) as T);
  }

  async set(collection: Collection, id: string, doc: object): Promise<void> {
    this.write(collection, id, doc);
  }

  async setMany(collection: Collection, docs: ReadonlyArray<{ id: string; doc: object }>): Promise<void> {
    this.atomically(() => docs.forEach(({ id, doc }) => this.write(collection, id, doc)));
  }

  async delete(collection: Collection, id: string): Promise<void> {
    this.erase(collection, id);
  }

  async transaction<R>(body: (tx: StoreTransaction) => Promise<R>): Promise<R> {
    for (let attempt = 1; ; attempt++) {
      const unchanged: Array<() => boolean> = [];
      const writes: Array<() => void> = [];
      const assertReading = () => {
        if (writes.length > 0) throw new ReadAfterWriteError();
      };

      const result = await body({
        get: async <T extends object>(collection: Collection, id: string) => {
          assertReading();
          const row = this.row(collection, id);
          unchanged.push(() => this.row(collection, id)?.rev === row?.rev);
          return row ? (JSON.parse(row.body) as T) : null;
        },
        find: async <T extends object>(collection: Collection, filter: Filter) => {
          assertReading();
          const signature = (rows: Row[]) => rows.map(({ id, rev }) => `${id}@${rev}`).join();
          const rows = this.rows(collection, filter);
          unchanged.push(() => signature(this.rows(collection, filter)) === signature(rows));
          return rows.map((row) => JSON.parse(row.body) as T);
        },
        set: (collection, id, doc) => void writes.push(() => this.write(collection, id, doc)),
        delete: (collection, id) => void writes.push(() => this.erase(collection, id)),
      });

      let committed = false;
      this.atomically(() => {
        if (!unchanged.every((check) => check())) return;
        writes.forEach((write) => write());
        committed = true;
      });
      if (committed) return result;
      if (attempt >= MAX_ATTEMPTS) throw new Error('Transaction kept conflicting with other writes.');
    }
  }

  async close(): Promise<void> {
    this.db.close();
  }
}
