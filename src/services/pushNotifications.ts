import { getApp } from 'firebase/app';
import { deleteToken, getToken, isSupported, onMessage } from 'firebase/messaging';
import { auth } from '../firebase';

const VAPID_KEY = import.meta.env.VITE_FIREBASE_VAPID_KEY || '';

async function pushApi(path: string, token: string): Promise<void> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('Please sign in again to enable notifications.');
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ token }),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(payload.error || 'Could not update push notification settings.');
  }
}

export async function registerPushNotifications(): Promise<string | null> {
  if (!VAPID_KEY || typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  if (!(await isSupported())) return null;
  const { getMessaging } = await import('firebase/messaging');
  const messaging = getMessaging(getApp());
  const registration = await navigator.serviceWorker.ready;
  const token = await getToken(messaging, { vapidKey: VAPID_KEY, serviceWorkerRegistration: registration });
  if (!token) return null;
  await pushApi('/api/push/register', token);
  return token;
}

export async function unregisterPushNotifications(): Promise<void> {
  if (!VAPID_KEY || typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (!(await isSupported())) return;
  const { getMessaging } = await import('firebase/messaging');
  const messaging = getMessaging(getApp());
  const registration = await navigator.serviceWorker.ready;
  const token = await getToken(messaging, { vapidKey: VAPID_KEY, serviceWorkerRegistration: registration }).catch(() => '');
  if (token) {
    try { await pushApi('/api/push/unregister', token); }
    finally { await deleteToken(messaging); }
  }
}

export async function listenForForegroundPush(onNotification: (title: string, body: string) => void): Promise<() => void> {
  if (!(await isSupported())) return () => undefined;
  const { getMessaging } = await import('firebase/messaging');
  return onMessage(getMessaging(getApp()), (payload) => {
    const title = payload.data?.title || payload.notification?.title || 'Group Planner reminder';
    const body = payload.data?.body || payload.notification?.body || 'You have an upcoming reminder.';
    onNotification(title, body);
  });
}
