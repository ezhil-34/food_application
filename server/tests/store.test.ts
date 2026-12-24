import { SqliteStore } from '../src/store/sqlite.js';
import { storeContract } from './store-contract.js';

storeContract('SQLite', async () => ({ store: new SqliteStore(':memory:'), dispose: async () => {} }));
