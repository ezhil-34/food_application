import fs from 'node:fs';
import path from 'node:path';
import { cert, getApp, getApps, initializeApp, type Credential, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export const COLLECTIONS = {
  users: 'users',
  sessions: 'sessions',
  restaurants: 'restaurants',
  dishes: 'dishes',
  cartItems: 'cart_items',
  orderConfirmations: 'order_confirmations',
  orders: 'orders',
  chatMessages: 'chat_messages',
  hotelChats: 'hotel_chats',
  groupOrders: 'group_orders',
} as const;

let firestoreInstance: Firestore | null = null;

function buildCredential(): Credential {
  // Option 3: Full service account JSON in env var
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    const parsed = JSON.parse(rawJson) as ServiceAccount & { private_key?: string };
    if (parsed.private_key && typeof parsed.private_key === 'string') {
      parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
    }
    if (parsed.privateKey && typeof parsed.privateKey === 'string') {
      parsed.privateKey = parsed.privateKey.replace(/\\n/g, '\n');
    }
    return cert(parsed);
  }

  // Option 1: Individual FIREBASE_* env vars
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();
  if (projectId && clientEmail && privateKey) {
    return cert({
      projectId,
      clientEmail,
      privateKey,
    });
  }

  // Option 2: GOOGLE_APPLICATION_CREDENTIALS file path
  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (credPath) {
    const resolved = path.resolve(credPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`GOOGLE_APPLICATION_CREDENTIALS file not found: ${resolved}`);
    }
    const parsed = JSON.parse(fs.readFileSync(resolved, 'utf-8')) as ServiceAccount;
    return cert(parsed);
  }

  throw new Error(
    [
      'Firestore credentials are not configured!',
      'Open server/.env and fill in ONE of the following:',
      '  1. FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY',
      '  2. GOOGLE_APPLICATION_CREDENTIALS=/path/to/serviceAccountKey.json',
      '  3. FIREBASE_SERVICE_ACCOUNT_JSON=<full JSON string>',
    ].join('\n')
  );
}

export function getDb(): Firestore {
  if (firestoreInstance) return firestoreInstance;

  if (getApps().length === 0) {
    const credential = buildCredential();
    const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
    initializeApp({
      credential,
      ...(projectId ? { projectId } : {}),
    });
  }

  const databaseId = process.env.FIRESTORE_DATABASE_ID?.trim();
  firestoreInstance = databaseId ? getFirestore(getApp(), databaseId) : getFirestore(getApp());
  firestoreInstance.settings({ ignoreUndefinedProperties: true });
  return firestoreInstance;
}
