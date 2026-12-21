/* Firebase Cloud Messaging background worker for Group Planner. */
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyCIFUnfp9CMDYP4hIny0ljiKlvHOBGVKBE',
  authDomain: 'vibrant-healer-cc43l.firebaseapp.com',
  projectId: 'vibrant-healer-cc43l',
  storageBucket: 'vibrant-healer-cc43l.firebasestorage.app',
  messagingSenderId: '730143075958',
  appId: '1:730143075958:web:e78dcb9165ee7b8aa83957',
});

const messaging = firebase.messaging();
messaging.onBackgroundMessage((payload) => {
  const title = payload.data?.title || payload.notification?.title || 'Group Planner reminder';
  const options = {
    body: payload.data?.body || payload.notification?.body || 'You have an upcoming reminder.',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    data: payload.data || {},
    tag: payload.data?.dispatchId || 'group-planner-reminder',
  };
  self.registration.showNotification(title, options);
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const raw = event.notification.data?.url || '/';
  const target = new URL(raw,self.location.origin);
  if(target.origin!==self.location.origin)return;
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('focus' in client) {
        await client.focus();
        if ('navigate' in client) await client.navigate(target);
        return;
      }
    }
    await clients.openWindow(target);
  })());
});
