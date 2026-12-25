// Service Worker: App startet auch ohne Netz und nimmt "Teilen → Tresor" entgegen.
const LAGER = 'tresor-app-v3';
const DATEIEN = ['./', 'index.html', 'style.css', 'app.js', 'krypto.js', 'speicher.js', 'bilder.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(LAGER).then(c => c.addAll(DATEIEN.map(d => new Request(d, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('tresor-app-') && k !== LAGER).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

function eingangSpeichern(dateien) {
  return new Promise((ja, nein) => {
    const r = indexedDB.open('tresor');
    // Ohne eingerichtete App gibt es noch keine Datenbank. Dann nichts anlegen.
    r.onupgradeneeded = () => r.transaction.abort();
    r.onerror = () => nein(r.error);
    r.onsuccess = () => {
      const t = r.result.transaction('eingang', 'readwrite');
      for (const d of dateien) t.objectStore('eingang').add(d);
      t.oncomplete = () => { r.result.close(); ja(); };
      t.onerror = () => nein(t.error);
    };
  });
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  const bereich = new URL(self.registration.scope);
  if (url.origin !== bereich.origin || !url.pathname.startsWith(bereich.pathname)) return;
  if (e.request.method === 'POST' && url.pathname.endsWith('/teilen')) {
    e.respondWith((async () => {
      try { await eingangSpeichern((await e.request.formData()).getAll('fotos').filter(d => d instanceof File)); } catch { /* App zeigt dann nichts an */ }
      return Response.redirect(bereich.href, 303);
    })());
    return;
  }
  const pfad = url.pathname.slice(bereich.pathname.length) || './';
  if (e.request.method !== 'GET' || !DATEIEN.includes(pfad)) return;
  // Erst das Netz (damit Updates sofort da sind), nach 3 Sekunden oder offline der Zwischenspeicher.
  e.respondWith((async () => {
    const c = await caches.open(LAGER);
    const netz = fetch(new Request(url.href, { cache: 'no-cache' })).then(async r => {
      if (r.ok) await c.put(pfad, r.clone());
      return r;
    });
    netz.catch(() => {});
    const warten = new Promise(r => setTimeout(r, 3000));
    const r = await Promise.race([netz.catch(() => null), warten]);
    if (r?.ok) return r;
    return (await c.match(pfad)) || netz;
  })());
});
