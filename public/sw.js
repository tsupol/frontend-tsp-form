// NNF staff web — service worker for Web Push.
// Served from / so scope covers every route.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let data;
  try { data = event.data.json(); }
  catch (_) { data = { title: 'NNF', body: event.data.text() }; }

  const title = data.title || 'NNF';
  const queueId = data.data && data.data.queue_id;
  const options = {
    body: data.body || '',
    icon: '/nnf-favicon.svg',
    badge: '/nnf-favicon.svg',
    tag: 'nnf-' + (queueId != null ? queueId : Date.now()),
    data: data.data || {},
    // A notice the backend marks must-stay (payment appointment reminders,
    // approval work) stays until the user presses it — staff who don't have
    // the NNF tab open still see it (WO 1969 §6).
    requireInteraction: !!(data.data && data.data.payload && data.data.payload.dismissible === false),
    renotify: true,
    vibrate: [200, 100, 200],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// The account a chat push was sent to (mig 1921: data.for_user_id /
// for_username). The page compares it with the account in use and, when they
// differ, says whose notification it was instead of opening a room this account
// cannot see (src/components/userLinks/PushForOtherAccount.tsx — same names).
// A push from before 1921 has neither: the URL stays as it was.
function forUserParams(data, path) {
  const id = data && data.for_user_id;
  if (id == null || id === '') return '';
  const sep = path.includes('?') ? '&' : '?';
  const name = (data && data.for_username) || '';
  return `${sep}for_user=${encodeURIComponent(id)}`
    + (name ? `&for_username=${encodeURIComponent(name)}` : '');
}

function routeFor(data) {
  const eventType = (data && data.event_type) || '';
  const contractIds = (data && data.contract_ids) || [];
  const firstContract = contractIds[0];

  if (eventType === 'chat_to_staff' || eventType === 'chat_to_customer') {
    const path = firstContract ? `/admin/chat?contract=${firstContract}` : '/admin/chat';
    return path + forUserParams(data, path);
  }
  if (eventType.startsWith('slip_')) {
    return '/admin/payment-submissions';
  }
  if (eventType === 'sms_received') {
    const sid = data.payload && data.payload.source_id;
    return '/admin/company/sms-relay?tab=inbox' + (sid ? '&source=' + sid : '');
  }
  if (eventType === 'voice_call_missed_staff') return '/admin/call-team';
  // Payment appointment reminder (WO 1969 §6): the contract's contact tab,
  // where the call is made and logged — same place as the on-screen card.
  if (eventType.startsWith('contract_promise_') && firstContract) {
    return `/admin/contracts/search/${firstContract}?tab=contact`;
  }
  return '/admin';
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const path = routeFor(data);
  const targetUrl = new URL(path, self.location.origin).href;

  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of wins) {
      let u;
      try { u = new URL(c.url); } catch (_) { continue; }
      if (u.origin !== self.location.origin) continue;
      await c.focus();
      try {
        await c.navigate(targetUrl);
      } catch (_) {
        // SW does not control this client — fall back to postMessage so the
        // page-side listener in src/lib/api/push.ts can route via react-router.
        c.postMessage({
          type: 'navigate',
          url: targetUrl,
          eventType: data.event_type,
          contractId: (data.contract_ids || [])[0],
        });
      }
      return;
    }
    if (self.clients.openWindow) await self.clients.openWindow(targetUrl);
  })());
});
