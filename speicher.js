// 1) Cloud: S3-Schnittstelle von Backblaze B2, direkt aus dem Browser (Signatur V4).
// 2) Lokal: IndexedDB für Geräteeinstellungen und den verschlüsselten Zwischenspeicher.
import { hex } from './krypto.js';

const enc = new TextEncoder();
const sha = async d => hex(await crypto.subtle.digest('SHA-256', typeof d === 'string' ? enc.encode(d) : d));
async function hmac(k, t) {
  const key = await crypto.subtle.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(t)));
}
const kodiert = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

export class CloudFehler extends Error {
  constructor(text, art, status) { super(text); this.art = art; this.status = status; }
}

export class Cloud {
  constructor({ endpoint, bucket, keyId, appKey }) {
    this.host = endpoint.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    // Unverschlüsseltes http ist nur für den lokalen Test erlaubt.
    this.basis = (/^localhost(:\d+)?$/.test(this.host) ? 'http://' : 'https://') + this.host;
    this.region = /^s3\.([a-z0-9-]+)\./.exec(this.host)?.[1] || 'us-east-1';
    Object.assign(this, { bucket: bucket.trim(), keyId: keyId.trim(), appKey: appKey.trim() });
    this.abbruch = new AbortController();
  }

  schliessen() { this.abbruch.abort(); this.appKey = this.sigKey = null; }

  async #signierKey(tag) {
    if (this.sigKey?.tag !== tag) {
      let k = enc.encode('AWS4' + this.appKey);
      for (const t of [tag, this.region, 's3', 'aws4_request']) k = await hmac(k, t);
      this.sigKey = { tag, k };
    }
    return this.sigKey.k;
  }

  async #anfrage(methode, name, { abfrage = {}, daten } = {}) {
    const pfad = '/' + [this.bucket, ...(name ? name.split('/') : [])].map(kodiert).join('/');
    const q = Object.keys(abfrage).sort().map(k => kodiert(k) + '=' + kodiert(abfrage[k])).join('&');
    const zeit = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
    const tag = zeit.slice(0, 8);
    const inhalt = await sha(daten ?? '');
    const signiert = 'host;x-amz-content-sha256;x-amz-date';
    const kanonisch = [methode, pfad, q, `host:${this.host}`, `x-amz-content-sha256:${inhalt}`, `x-amz-date:${zeit}`, '', signiert, inhalt].join('\n');
    const bereich = `${tag}/${this.region}/s3/aws4_request`;
    const zuSignieren = ['AWS4-HMAC-SHA256', zeit, bereich, await sha(kanonisch)].join('\n');
    const signatur = hex(await hmac(await this.#signierKey(tag), zuSignieren));
    const url = this.basis + pfad + (q ? '?' + q : '');
    const kopf = {
      'x-amz-date': zeit, 'x-amz-content-sha256': inhalt,
      authorization: `AWS4-HMAC-SHA256 Credential=${this.keyId}/${bereich}, SignedHeaders=${signiert}, Signature=${signatur}`,
    };
    let r;
    try {
      r = await fetch(url, { method: methode, headers: kopf, body: daten, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: this.abbruch.signal });
    } catch (e) {
      if (e.name === 'AbortError') throw new CloudFehler('Abgebrochen', 'abbruch');
      if (!navigator.onLine) throw new CloudFehler('Keine Internetverbindung.', 'netz');
      throw new CloudFehler('Der Speicher ist nicht erreichbar. Prüfe die Internetverbindung, die Zugangsdaten und die CORS-Regel des Buckets.', 'netz');
    }
    if (r.ok) return r;
    const text = await r.text().catch(() => '');
    const code = /<Code>([^<]*)/.exec(text)?.[1] || '';
    if (r.status === 404 && code !== 'NoSuchBucket') return null;
    if (code === 'RequestTimeTooSkewed') throw new CloudFehler('Die Uhrzeit dieses Geräts geht falsch. Bitte stelle sie auf automatisch.', 'uhr', r.status);
    if (code === 'NoSuchBucket') throw new CloudFehler('Diesen Bucket gibt es nicht. Prüfe den Namen.', 'zugang', 404);
    if (r.status === 401 || r.status === 403) throw new CloudFehler('Backblaze lehnt den Zugang ab. Prüfe Bucket-Name, keyID und applicationKey.' + (code ? ` (${code})` : ''), 'zugang', r.status);
    throw new CloudFehler(`Der Speicher meldet Fehler ${r.status}${code ? ' (' + code + ')' : ''}.`, 'server', r.status);
  }

  // Backblaze kann kurzzeitig 500/503 melden, dann hilft ein neuer Versuch.
  async #mitVersuchen(...a) {
    for (let i = 0; ; i++) {
      try { return await this.#anfrage(...a); } catch (e) {
        if (i >= 3 || e.art !== 'server' || !(e.status >= 500 || e.status === 429)) throw e;
        await new Promise(r => setTimeout(r, 600 * 2 ** i));
      }
    }
  }

  async holen(name) { return (await this.#mitVersuchen('GET', name))?.arrayBuffer() ?? null; }
  async legen(name, daten) {
    if (!await this.#mitVersuchen('PUT', name, { daten })) throw new CloudFehler('Hochladen fehlgeschlagen.', 'server', 404);
  }
  async loeschen(name) { await this.#mitVersuchen('DELETE', name); }

  async liste(praefix) {
    const aus = [];
    let weiter;
    do {
      const abfrage = { 'list-type': '2', prefix: praefix };
      if (weiter) abfrage['continuation-token'] = weiter;
      const r = await this.#mitVersuchen('GET', '', { abfrage });
      if (!r) return aus;
      const x = new DOMParser().parseFromString(await r.text(), 'text/xml');
      for (const c of x.getElementsByTagName('Contents')) {
        aus.push({ name: c.getElementsByTagName('Key')[0].textContent, etag: c.getElementsByTagName('ETag')[0]?.textContent || '' });
      }
      weiter = x.getElementsByTagName('NextContinuationToken')[0]?.textContent;
    } while (weiter);
    return aus;
  }
}

// ---------- IndexedDB ----------

let dbP;
function db() {
  return dbP ??= new Promise((ja, nein) => {
    const r = indexedDB.open('tresor', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('kv');                             // Geräteeinstellungen, lokaler Index
      r.result.createObjectStore('bilder');                         // verschlüsselte Vorschaubilder
      r.result.createObjectStore('gross').createIndex('t', 't');    // verschlüsselte Anzeigebilder (begrenzt)
      r.result.createObjectStore('eingang', { autoIncrement: true }); // über "Teilen" empfangen
    };
    r.onsuccess = () => ja(r.result);
    r.onerror = () => { dbP = null; nein(r.error); };
  });
}
async function tx(store, modus, f) {
  const d = await db();
  return new Promise((ja, nein) => {
    const t = d.transaction(store, modus);
    const r = f(t.objectStore(store));
    t.oncomplete = () => ja(r?.result);
    t.onerror = t.onabort = () => nein(t.error);
  });
}
export const lokal = {
  lesen: (s, k) => tx(s, 'readonly', o => o.get(k)),
  schreiben: (s, k, v) => tx(s, 'readwrite', o => o.put(v, k)),
  weg: (s, k) => tx(s, 'readwrite', o => o.delete(k)),
  schluessel: s => tx(s, 'readonly', o => o.getAllKeys()),
  async leeren() { for (const s of ['kv', 'bilder', 'gross', 'eingang']) await tx(s, 'readwrite', o => o.clear()); },
  // Die ältesten Anzeigebilder entfernen, damit das Handy nicht vollläuft.
  async kuerzen(max) {
    const n = await tx('gross', 'readonly', o => o.count());
    if (n <= max) return;
    const d = await db();
    await new Promise(ja => {
      let rest = n - max;
      const t = d.transaction('gross', 'readwrite');
      t.objectStore('gross').index('t').openCursor().onsuccess = e => {
        const c = e.target.result;
        if (c && rest-- > 0) { c.delete(); c.continue(); }
      };
      t.oncomplete = t.onerror = ja;
    });
  },
};
