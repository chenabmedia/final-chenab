import { initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore, type Firestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { resolveFirebaseClientConfig } from './firebaseConfigValidation';

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIRESTORE_DATABASE_ID = '(default)';

const envMeta =
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env
    : undefined;

const envApiKey = envMeta?.VITE_FIREBASE_API_KEY;

const effectiveApiKey =
  envApiKey && envApiKey.trim().length > 0 && !envApiKey.includes('YOUR_FIREBASE_API_KEY')
    ? envApiKey
    : envMeta?.DEV
      ? 'AIzaSyDevPreviewFallbackKeyForChenabMedia123456789'
      : envApiKey;

const resolved = resolveFirebaseClientConfig({
  apiKey: effectiveApiKey,
  baseConfig: firebaseConfig,
});

let app: FirebaseApp | null = null;
let db: Firestore | null = null;
let auth: Auth | null = null;
let googleProvider: GoogleAuthProvider | null = null;
let firebaseConfigError: string | null = null;

if (resolved.ok) {
  app = initializeApp(resolved.config);
  db = getFirestore(app);
  auth = getAuth(app);
  googleProvider = new GoogleAuthProvider();
  googleProvider.setCustomParameters({ prompt: 'select_account' });
} else {
  firebaseConfigError = resolved.error;
  console.warn('Firebase client configuration required:', firebaseConfigError);
}

export { app, auth, db, firebaseConfigError, googleProvider };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = auth?.currentUser ?? null;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(firestore: Firestore) {
  try {
    await getDocFromServer(doc(firestore, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firebase client is offline (non-fatal connection test).');
    }
  }
}

if (db) {
  void testConnection(db);
}
