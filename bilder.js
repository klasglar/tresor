// Fotos einlesen: Aufnahmedatum bestimmen, Vorschau- und Anzeigebild erzeugen.

const ARTEN = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', heic: 'image/heic', heif: 'image/heif' };
const ERLAUBT = new Set(Object.values(ARTEN));

export function fotoArt(datei) {
  const typ = (datei.type || '').toLowerCase();
  if (ERLAUBT.has(typ)) return typ;
  if (typ && typ !== 'application/octet-stream') return null;
  return ARTEN[datei.name.split('.').pop().toLowerCase()] || null;
}

const zwei = n => String(n).padStart(2, '0');
export const ortszeit = d => `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}T${zwei(d.getHours())}:${zwei(d.getMinutes())}:${zwei(d.getSeconds())}`;
const gueltig = s => {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)$/.exec(s);
  return !!m && +m[1] >= 1900 && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31 && +m[4] < 24 && +m[5] < 60 && +m[6] < 61;
};

function tiffDatum(v, start) {
  const le = v.getUint16(start) === 0x4949;
  const u16 = p => v.getUint16(start + p, le), u32 = p => v.getUint32(start + p, le);
  const lesen = ifd => {
    const felder = {};
    const n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const p = ifd + 2 + i * 12, tag = u16(p);
      if (tag === 0x8769) felder.exif = u32(p + 8);
      if (tag === 0x9003 || tag === 0x9004 || tag === 0x0132) {
        let s = '';
        for (let j = 0, q = u32(p + 8); j < 19; j++) s += String.fromCharCode(v.getUint8(start + q + j));
        felder[tag] = s.replace(/^(\d{4}):(\d\d):(\d\d) /, '$1-$2-$3T');
      }
    }
    return felder;
  };
  const a = lesen(u32(4));
  const b = a.exif ? lesen(a.exif) : {};
  return [b[0x9003], b[0x9004], a[0x0132]].find(s => s && gueltig(s)) || null;
}

// Sucht den EXIF-Block direkt in den Bytes. Klappt für JPEG, WebP, PNG und HEIC.
export function exifDatum(puffer) {
  const u = new Uint8Array(puffer), v = new DataView(puffer);
  for (let i = 0; i + 24 < u.length; i++) {
    if ((u[i] | 32) !== 101 || (u[i + 1] | 32) !== 120 || (u[i + 2] | 32) !== 105 || (u[i + 3] | 32) !== 102) continue; // "exif"
    for (let p = i + 4; p < i + 16; p++) {
      const k = v.getUint32(p);
      if (k !== 0x49492A00 && k !== 0x4D4D002A) continue;
      try { const d = tiffDatum(v, p); if (d) return d; } catch { /* beschädigter Block */ }
    }
  }
  return null;
}

export function namensDatum(name) {
  const m = /(?:^|\D)((?:19|20)\d\d)[-_.]?(\d\d)[-_.]?(\d\d)(?:\D{1,4}(\d\d)[-_.:]?(\d\d)[-_.:]?(\d\d))?/.exec(name);
  if (!m) return null;
  const tag = `${m[1]}-${m[2]}-${m[3]}`;
  const voll = m[4] ? `${tag}T${m[4]}:${m[5]}:${m[6]}` : null;
  return [voll, `${tag}T12:00:00`].find(s => s && gueltig(s)) || null;
}

async function zeichnen(bmp, b, h, ausschnitt, guete) {
  const c = document.createElement('canvas');
  c.width = b; c.height = h;
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, ...ausschnitt, 0, 0, b, h);
  const blob = await new Promise(r => c.toBlob(r, 'image/webp', guete));
  c.width = c.height = 0;
  return blob.arrayBuffer();
}

export async function verarbeiten(datei) {
  const puffer = await datei.arrayBuffer();
  const aus = {
    puffer, vorschau: null, anzeige: null, breite: 0, hoehe: 0,
    datum: exifDatum(puffer) || namensDatum(datei.name) || ortszeit(new Date(datei.lastModified || Date.now())),
  };
  let bmp;
  try { bmp = await createImageBitmap(datei, { imageOrientation: 'from-image' }); } catch { return aus; } // z. B. HEIC
  const { width: b, height: h } = bmp;
  aus.breite = b; aus.hoehe = h;
  const k = Math.min(b, h), z = Math.min(400, k);
  aus.vorschau = await zeichnen(bmp, z, z, [(b - k) / 2, (h - k) / 2, k, k], 0.72);
  const f = Math.min(1, 2000 / Math.max(b, h));
  aus.anzeige = await zeichnen(bmp, Math.max(1, Math.round(b * f)), Math.max(1, Math.round(h * f)), [0, 0, b, h], 0.82);
  bmp.close();
  return aus;
}
