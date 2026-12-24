import fs from 'node:fs';
import { cert, deleteApp, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore, type Firestore, type Query } from 'firebase-admin/firestore';
import { config } from '../config.js';
import { ReadAfterWriteError, type Collection, type Filter, type Store, type StoreTransaction } from './types.js';

const MAX_BATCH = 400;

const unescapeKey = (key: string) => key.replace(/\\n/g, '\n').trim();

function serviceAccount(): ServiceAccount {
  const json =
    config.FIREBASE_SERVICE_ACCOUNT_JSON ??
    (config.GOOGLE_APPLICATION_CREDENTIALS && !config.FIREBASE_PRIVATE_KEY
      ? fs.readFileSync(config.GOOGLE_APPLICATION_CREDENTIALS, 'utf8')
      : undefined);
  if (json) {
    const raw = JSON.parse(json) as { project_id: string; client_email: string; private_key: string };
    return { projectId: raw.project_id, clientEmail: raw.client_email, privateKey: unescapeKey(raw.private_key) };
  }
  const { FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY } = config;
  if (!FIREBASE_PROJECT_ID || !FIREBASE_CLIENT_EMAIL || !FIREBASE_PRIVATE_KEY) {
    throw new Error('DATA_STORE=firestore needs Firebase credentials. See server/.env.example.');
  }
  return {
    projectId: FIREBASE_PROJECT_ID,
    clientEmail: FIREBASE_CLIENT_EMAIL,
    privateKey: unescapeKey(FIREBASE_PRIVATE_KEY),
  };
}

export class FirestoreStore implements Store {
  readonly driver = 'firestore' as const;
  private readonly app: App;
  private readonly db: Firestore;

  /** `prefix` namespaces collections so checks can run beside real data. */
  constructor(private readonly prefix = '') {
    const account = serviceAccount();
    this.app = initializeApp({ credential: cert(account), projectId: account.projectId }, `twiggy-${prefix || 'main'}`);
    this.db = config.FIRESTORE_DATABASE_ID
      ? getFirestore(this.app, config.FIRESTORE_DATABASE_ID)
      : getFirestore(this.app);
    this.db.settings({ ignoreUndefinedProperties: true });
  }

  private ref = (collection: Collection, id: string) => this.db.collection(this.prefix + collection).doc(id);

  private query(collection: Collection, filter: Filter): Query {
    return Object.entries(filter).reduce<Query>(
      (query, [name, wanted]) =>
        Array.isArray(wanted) ? query.where(name, 'in', wanted) : query.where(name, '==', wanted),
      this.db.collection(this.prefix + collection),
    );
  }

  async get<T extends object>(collection: Collection, id: string): Promise<T | null> {
    return ((await this.ref(collection, id).get()).data() as T | undefined) ?? null;
  }

  async find<T extends object>(collection: Collection, filter: Filter): Promise<T[]> {
    return (await this.query(collection, filter).get()).docs.map((doc) => doc.data() as T);
  }

  async set(collection: Collection, id: string, doc: object): Promise<void> {
    await this.ref(collection, id).set(doc);
  }

  async setMany(collection: Collection, docs: ReadonlyArray<{ id: string; doc: object }>): Promise<void> {
    for (let start = 0; start < docs.length; start += MAX_BATCH) {
      const batch = this.db.batch();
      for (const { id, doc } of docs.slice(start, start + MAX_BATCH)) batch.set(this.ref(collection, id), doc);
      await batch.commit();
    }
  }

  async delete(collection: Collection, id: string): Promise<void> {
    await this.ref(collection, id).delete();
  }

  transaction<R>(body: (tx: StoreTransaction) => Promise<R>): Promise<R> {
    return this.db.runTransaction((tx) => {
      let writing = false;
      const assertReading = () => {
        if (writing) throw new ReadAfterWriteError();
      };
      return body({
        get: async <T extends object>(collection: Collection, id: string) => {
          assertReading();
          return ((await tx.get(this.ref(collection, id))).data() as T | undefined) ?? null;
        },
        find: async <T extends object>(collection: Collection, filter: Filter) => {
          assertReading();
          return (await tx.get(this.query(collection, filter))).docs.map((doc) => doc.data() as T);
        },
        set: (collection, id, doc) => {
          writing = true;
          tx.set(this.ref(collection, id), doc);
        },
        delete: (collection, id) => {
          writing = true;
          tx.delete(this.ref(collection, id));
        },
      });
    });
  }

  async close(): Promise<void> {
    await this.db.terminate();
    await deleteApp(this.app);
  }
}
