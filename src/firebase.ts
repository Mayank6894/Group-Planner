import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  getDocFromServer,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// Enable multi-tab persistent local cache for seamless offline sync
export const db = initializeFirestore(
  app,
  {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
    }),
  },
  firebaseConfig.firestoreDatabaseId
);

export const auth = getAuth(app);

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/contacts.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/drive.file',
] as const;

export const basicGoogleProvider = new GoogleAuthProvider();
basicGoogleProvider.setCustomParameters({ prompt: 'select_account' });

export const googleProvider = new GoogleAuthProvider();
WORKSPACE_SCOPES.forEach((scope) => googleProvider.addScope(scope));
googleProvider.setCustomParameters({ prompt: 'consent' });

// In-memory only Google Workspace access token cache (never stored in localStorage/sessionStorage)
let cachedWorkspaceToken: string | null = null;
let cachedWorkspaceUid: string | null = null;

onAuthStateChanged(auth, (user) => {
  if (!user || (cachedWorkspaceUid && cachedWorkspaceUid !== user.uid)) {
    cachedWorkspaceToken = null;
    cachedWorkspaceUid = null;
  }
});

export function getWorkspaceAccessToken(): string | null {
  if (!auth.currentUser || auth.currentUser.uid !== cachedWorkspaceUid) {
    clearWorkspaceAccessToken();
    return null;
  }
  return cachedWorkspaceToken;
}

export function clearWorkspaceAccessToken(): void {
  cachedWorkspaceToken = null;
  cachedWorkspaceUid = null;
}

export async function signInWithGoogle() {
  return signInWithPopup(auth, basicGoogleProvider);
}

export async function connectGoogleWorkspace(): Promise<string> {
  const result = await signInWithPopup(auth, googleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Could not obtain Google Workspace access permission. Please try again.');
  }
  cachedWorkspaceToken = credential.accessToken;
  cachedWorkspaceUid = result.user.uid;
  return credential.accessToken;
}

export async function signOutWorkspace(): Promise<void> {
  clearWorkspaceAccessToken();
  try {
    const { unregisterPushNotifications } = await import('./services/pushNotifications');
    await unregisterPushNotifications();
  } catch (error) {
    console.warn('Push logout cleanup failed; local sign-out will proceed.');
  } finally {
    await firebaseSignOut(auth);
  }
}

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
  const message = error instanceof Error ? error.message : 'Database operation failed.';
  console.error('Firestore operation failed', { operationType, message });
  throw new Error(message);
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
