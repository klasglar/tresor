// Verschlüsselung. Alles läuft über die im Browser eingebaute Web Crypto API.
//
// Hauptschlüssel (HS): 256 Bit Zufall, verschlüsselt alle Fotos und den Index.
// Der HS wird nie im Klartext gespeichert, sondern nur "eingepackt":
//   - mit einem Schlüssel aus dem Passwort (PBKDF2-SHA-256)
//   - mit einem Schlüssel aus dem Wiederherstellungsschlüssel (HKDF)

const enc = new TextEncoder();
const dec = new TextDecoder();
export const RUNDEN = 600000;
const VERSION = 1;

export const zufall = n => crypto.getRandomValues(new Uint8Array(n));
export const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
export const neueId = () => hex(zufall(16));

export function b64(bytes) {
  const u = new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
  return btoa(s);
}
export const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

const aes = roh => crypto.subtle.importKey('raw', roh, 'AES-GCM', false, ['encrypt', 'decrypt']);

async function ausPasswort(passwort, salz, runden) {
  const basis = await crypto.subtle.importKey('raw', enc.encode(passwort.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salz, iterations: runden },
    basis, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function ausGeheimnis(bytes, zweck) {
  const basis = await crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode(zweck) },
    basis, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// Format: 1 Byte Version | 12 Byte IV | Geheimtext. "name" wird mitgeprüft,
// damit der Speicher keine Dateien untereinander vertauschen kann.
export async function verschluesseln(schluessel, daten, name) {
  const iv = zufall(12);
  const c = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(name) }, schluessel, daten);
  const aus = new Uint8Array(13 + c.byteLength);
  aus[0] = VERSION;
  aus.set(iv, 1);
  aus.set(new Uint8Array(c), 13);
  return aus;
}

export async function entschluesseln(schluessel, daten, name) {
  const u = new Uint8Array(daten);
  if (u[0] !== VERSION) throw new Error('Unbekanntes Dateiformat');
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(1, 13), additionalData: enc.encode(name) }, schluessel, u.subarray(13));
}

const strom = (daten, s) => new Response(new Blob([daten]).stream().pipeThrough(s)).arrayBuffer();
export async function jsonZu(schluessel, objekt, name) {
  return verschluesseln(schluessel, await strom(enc.encode(JSON.stringify(objekt)), new CompressionStream('gzip')), name);
}
export async function jsonAuf(schluessel, daten, name) {
  const klar = await entschluesseln(schluessel, daten, name);
  return JSON.parse(dec.decode(await strom(klar, new DecompressionStream('gzip'))));
}

// ---------- Tresor-Kopf (vault.json): nur eingepackte Schlüssel ----------

const kern = v => JSON.stringify([v.v, v.salz, v.runden, v.pw, v.rec, v.stand]);

async function versiegeln(v, hs) {
  v.siegel = b64(await verschluesseln(hs, enc.encode(kern(v)), 'siegel'));
  return v;
}
// Nur wer den Hauptschlüssel kennt, kann einen gültigen neuen Kopf erzeugen.
export async function kopfEcht(v, hs) {
  try { return dec.decode(await entschluesseln(hs, unb64(v.siegel), 'siegel')) === kern(v); } catch { return false; }
}

async function passwortEinpacken(v, roh, passwort) {
  const salz = zufall(16);
  v.salz = b64(salz);
  v.runden = RUNDEN;
  v.pw = b64(await verschluesseln(await ausPasswort(passwort, salz, RUNDEN), roh, 'pw'));
  v.stand = Math.max(Date.now(), (v.stand || 0) + 1);
}

export async function neuerTresor(passwort) {
  const roh = zufall(32);
  const recBytes = zufall(20);
  const v = { v: 1 };
  await passwortEinpacken(v, roh, passwort);
  v.rec = b64(await verschluesseln(await ausGeheimnis(recBytes, 'tresor-wiederherstellung'), roh, 'rec'));
  const hs = await aes(roh);
  await versiegeln(v, hs);
  roh.fill(0);
  return { kopf: v, hs, wiederherstellung: codeText(recBytes) };
}

async function rohMitPasswort(v, passwort) {
  try {
    return new Uint8Array(await entschluesseln(await ausPasswort(passwort, unb64(v.salz), v.runden), unb64(v.pw), 'pw'));
  } catch { return null; }
}
async function rohMitCode(v, code) {
  const bytes = codeBytes(code);
  if (!bytes) return null;
  try {
    return new Uint8Array(await entschluesseln(await ausGeheimnis(bytes, 'tresor-wiederherstellung'), unb64(v.rec), 'rec'));
  } catch { return null; }
}

/** Liefert den Hauptschlüssel oder null bei falschem Passwort. */
export async function oeffnen(v, passwort) {
  const roh = await rohMitPasswort(v, passwort);
  if (!roh) return null;
  const hs = await aes(roh);
  roh.fill(0);
  return hs;
}

/** Neues Passwort setzen – mit altem Passwort oder Wiederherstellungsschlüssel. */
export async function passwortNeu(v, { passwort, code }, neu) {
  const roh = code ? await rohMitCode(v, code) : await rohMitPasswort(v, passwort);
  if (!roh) return null;
  const kopf = { ...v };
  await passwortEinpacken(kopf, roh, neu);
  const hs = await aes(roh);
  await versiegeln(kopf, hs);
  roh.fill(0);
  return { kopf, hs };
}

/** Neuen Wiederherstellungsschlüssel erzeugen, der alte wird ungültig. */
export async function codeNeu(v, passwort) {
  const roh = await rohMitPasswort(v, passwort);
  if (!roh) return null;
  const recBytes = zufall(20);
  const kopf = { ...v, stand: Math.max(Date.now(), v.stand + 1) };
  kopf.rec = b64(await verschluesseln(await ausGeheimnis(recBytes, 'tresor-wiederherstellung'), roh, 'rec'));
  await versiegeln(kopf, await aes(roh));
  roh.fill(0);
  return { kopf, wiederherstellung: codeText(recBytes) };
}

// ---------- Wiederherstellungsschlüssel als lesbarer Text (Base32, ohne I L O U) ----------

const ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function codeText(bytes) {
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  return bits.match(/.{5}/g).map(x => ABC[parseInt(x, 2)]).join('').match(/.{4}/g).join('-');
}
function codeBytes(text) {
  const t = text.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
  if (t.length !== 32 || [...t].some(c => !ABC.includes(c))) return null;
  const bits = [...t].map(c => ABC.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Uint8Array.from(bits.match(/.{8}/g), x => parseInt(x, 2));
}
