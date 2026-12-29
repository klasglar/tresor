import * as K from './krypto.js';
import { Cloud, lokal } from './speicher.js';
import { fotoArt, verarbeiten, ortszeit } from './bilder.js';

const $ = id => document.getElementById(id);
const VERSION = 6;                 // steht im Menü. Bei jeder neuen Version auch LAGER in sw.js hochzählen
const RUHE_MS = 5 * 60 * 1000;     // Sperre bei Untätigkeit
const MAX_ANZEIGE = 400;           // so viele Anzeigebilder bleiben auf dem Gerät

// ---------- Kleine Helfer ----------

function el(art, eig = {}, ...kinder) {
  const e = document.createElement(art);
  for (const [k, v] of Object.entries(eig)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== 'spellcheck') e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kinder.filter(k => k != null && k !== false));
  return e;
}
const PFADE = {
  zurueck: 'M15 5l-7 7 7 7', vor: 'M9 5l7 7-7 7', plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18',
  schloss: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 017 0v3', menue: 'M12 5v.01M12 12v.01M12 19v.01',
  suche: 'M10.5 4a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM15.5 15.5L20.5 20.5',
  ordner: 'M3 7a2 2 0 012-2h4l2 2.5h8a2 2 0 012 2V17a2 2 0 01-2 2H5a2 2 0 01-2-2z',
  ordnerNeu: 'M3 7a2 2 0 012-2h4l2 2.5h8a2 2 0 012 2V17a2 2 0 01-2 2H5a2 2 0 01-2-2zM12 10.5v5M9.5 13h5', haken: 'M5 12.5l4.5 4.5L19 7.5',
  laden: 'M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14', stift: 'M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19zM13.5 7l3.5 3.5', weg: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', alle: 'M3 12.5l4 4L16 7.5M11.5 16.5L21 7.5',
};
function symbol(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(s.namespaceURI, 'path');
  p.setAttribute('d', PFADE[name]);
  if (name === 'menue') p.setAttribute('stroke-width', '3');
  s.append(p);
  return s;
}
for (const [id, n] of Object.entries({ zurueck: 'zurueck', suchen: 'suche', 'neu-ordner': 'ordnerNeu', hoch: 'plus', zu: 'schloss', menue: 'menue', 'a-ende': 'x', 'b-zu': 'x', 'b-vor': 'zurueck', 'b-nach': 'vor' })) $(id).append(symbol(n));

for (const [id, n] of Object.entries({ 'a-alle': 'alle', 'a-ordner': 'ordner', 'a-laden': 'laden', 'a-weg': 'weg', 'b-laden': 'laden', 'b-ordner': 'ordner', 'b-umbenennen': 'stift', 'b-weg': 'weg' })) { $(id).prepend(symbol(n)); $(id).classList.add('mitbild'); }

let toastZeit;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastZeit);
  toastZeit = setTimeout(() => { $('toast').hidden = true; }, 4500);
}
const groesse = b => b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} KB` : b < 1e9 ? `${(b / 1e6).toLocaleString('de', { maximumFractionDigits: 1 })} MB` : `${(b / 1e9).toLocaleString('de', { maximumFractionDigits: 2 })} GB`;
const fotosText = n => n === 1 ? '1 Foto' : `${n.toLocaleString('de')} Fotos`;

// ---------- Dialoge ----------

let dlgFertig = null;
function dialog(titel, bauen) {
  dlgFertig?.(null);
  return new Promise(ja => {
    const d = $('dlg');
    const fertig = w => { if (dlgFertig !== fertig) return; dlgFertig = null; d.close(); d.replaceChildren(); ja(w); };
    dlgFertig = fertig;
    const f = el('form', { method: 'dialog', onsubmit: e => e.preventDefault() }, el('h2', { textContent: titel }));
    f.append(...bauen(fertig, f).filter(Boolean));
    d.replaceChildren(f);
    d.showModal();
  });
}
$('dlg').addEventListener('cancel', e => { e.preventDefault(); dlgFertig?.(null); });
$('dlg').addEventListener('click', e => { const r = $('dlg').getBoundingClientRect(); if (e.target === $('dlg') && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) dlgFertig?.(null); });

const abbrechen = fertig => el('button', { type: 'button', className: 'leise', textContent: 'Abbrechen', onclick: () => fertig(null) });

const fragen = (titel, text, ja, gefahr) => dialog(titel, fertig => [
  el('p', { className: 'hinweis', textContent: text }),
  el('div', { className: 'knoepfe' }, abbrechen(fertig), el('button', { type: 'button', className: gefahr ? 'gefahr' : 'haupt', textContent: ja, onclick: () => fertig(true) })),
]);

const textFrage = (titel, wert, knopf) => dialog(titel, (fertig, f) => {
  const i = el('input', { value: wert, maxLength: 200, autocomplete: 'off', 'aria-label': titel });
  f.addEventListener('submit', () => { const t = i.value.trim(); if (t) fertig(t); });
  setTimeout(() => { i.focus(); const p = wert.lastIndexOf('.'); i.setSelectionRange(0, p > 0 ? p : wert.length); });
  return [i, el('div', { className: 'knoepfe' }, abbrechen(fertig), el('button', { className: 'haupt', textContent: knopf }))];
});

const feld = (id, text, eig = {}) => [el('label', { htmlFor: id, textContent: text }), el('input', { id, required: true, autocomplete: 'off', spellcheck: 'false', ...eig })];

// Dialog mit Passwortfeldern. "tun" liefert einen Fehlertext oder ein Ergebnis.
function pwDialog(titel, text, felder, knopf, tun) {
  return dialog(titel, (fertig, f) => {
    const meldung = el('p', { className: 'meldung', role: 'alert' });
    const b = el('button', { className: 'haupt', textContent: knopf });
    f.addEventListener('submit', async () => {
      b.disabled = true; meldung.textContent = '';
      try {
        const r = await tun(Object.fromEntries(felder.map(([id]) => [id, f.querySelector('#' + id).value])));
        if (typeof r === 'string') meldung.textContent = r; else fertig(r);
      } catch (e) { meldung.textContent = fehlertext(e); }
      b.disabled = false;
    });
    return [text && el('p', { className: 'hinweis', textContent: text }), ...felder.flatMap(([id, t, art]) => feld(id, t, { type: art || 'password' })), meldung,
      el('div', { className: 'knoepfe' }, abbrechen(fertig), b)];
  });
}
const fehlertext = e => e?.name === 'NotAllowedError' ? 'Der Vorgang wurde abgebrochen.' : e?.message || String(e);
const pwPruefen = (a, b) => a.length < 10 ? 'Das Passwort braucht mindestens 10 Zeichen.' : a !== b ? 'Die beiden Passwörter stimmen nicht überein.' : null;

// ---------- Zustand ----------

let geraet = null;   // Geräteeinstellungen: Tresor-Kopf, verschlüsselter Zugang
let S = null;        // Sitzung. Nur solange entsperrt: { hs, cloud, tot, d }
let ansicht = { a: 'alle', o: null }; // s: Suche offen. Der Suchtext selbst kommt nie in den Browserverlauf.
const auswahl = new Set();
let auswahlModus = false;
const warte = [];    // Fotos, die noch hochgeladen werden. Überlebt eine Sperre (nur im Arbeitsspeicher).
let wahl = [];       // ausgewählt, aber noch ohne Zielordner
const zaehler = { gesamt: 0, fertig: 0, fehler: null };

function zeigen(was) {
  for (const id of ['sperre', 'einrichten', 'app']) $(id).hidden = id !== was;
}

// ---------- Sperren ----------

function sperren() {
  if (!S) return;
  S.tot = true;
  S.cloud.schliessen();
  S.freigeben();
  clearTimeout(S.schieben);
  clearInterval(S.takt);
  S.hs = null; S.d = null;
  S = null;
  dlgFertig?.(null);
  betrachterZu(true);
  if (history.state?.b) history.replaceState({ ...history.state, b: false }, '');
  beobachter?.disconnect();
  for (const u of vorschauUrls.values()) URL.revokeObjectURL(u);
  vorschauUrls.clear(); vorschauWarte.length = 0;
  for (const u of anzeigeUrls.values()) URL.revokeObjectURL(u);
  anzeigeUrls.clear();
  suchtextWeg();
  if (ansicht.s) { ansicht = { a: 'alle', o: null }; history.replaceState(ansicht, ''); }
  auswahlEnde();
  $('inhalt').replaceChildren();
  $('titel').textContent = $('treffer').textContent = $('status').textContent = $('b-name').textContent = $('b-info').textContent = '';
  $('toast').hidden = true;
  $('toast').textContent = ''; // kann Ordner- oder Dateinamen enthalten
  $('laden').hidden = true;
  sperreZeigen();
}

function sperreZeigen() {
  zeigen('sperre');
  $('pw').value = '';
  $('sperre-meldung').textContent = '';
  infoZeigen();
  updateLaden();
  if (!document.hidden && matchMedia('(hover: hover)').matches) $('pw').focus();
}
function infoZeigen() {
  if (!geraet) return;
  const n = warte.length + wahl.length;
  $('sperre-info').textContent = n ? `${fotosText(n)} ${n === 1 ? 'wartet' : 'warten'} auf das Hochladen. Es geht nach dem Entsperren weiter.` : '';
}

document.addEventListener('visibilitychange', () => {
  $('schleier').hidden = !document.hidden;
  if (document.hidden) sperren(); else updateSuchen();
});
addEventListener('pagehide', sperren);
document.addEventListener('freeze', sperren);

let ruhe;
function ruheNeu() {
  clearTimeout(ruhe);
  ruhe = setTimeout(() => { if (S && laufend) ruheNeu(); else sperren(); }, RUHE_MS);
}
for (const e of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchmove']) addEventListener(e, ruheNeu, { passive: true });

// ---------- Entsperren ----------

const geraetSpeichern = () => lokal.schreiben('kv', 'geraet', geraet);

async function versuchErlaubt() {
  const v = await lokal.lesen('kv', 'versuche') || { n: 0, bis: 0 };
  const rest = Math.ceil((v.bis - Date.now()) / 1000);
  if (rest > 0) return `Zu viele Fehlversuche. Warte noch ${rest > 90 ? Math.ceil(rest / 60) + ' Minuten' : rest + ' Sekunden'}.`;
  return null;
}
async function versuchFalsch() {
  const v = await lokal.lesen('kv', 'versuche') || { n: 0, bis: 0 };
  v.n++;
  if (v.n >= 5) v.bis = Date.now() + Math.min(900, 30 * 2 ** (v.n - 5)) * 1000;
  await lokal.schreiben('kv', 'versuche', v);
  return await versuchErlaubt() || 'Das Passwort ist falsch.';
}

$('sperre-form').addEventListener('submit', async e => {
  e.preventDefault();
  const pw = $('pw').value;
  if (!pw || $('auf').disabled) return;
  $('auf').disabled = true; $('auf').textContent = 'Wird entsperrt …';
  try {
    let m = await versuchErlaubt();
    if (!m) {
      const hs = await K.oeffnen(geraet.kopf, pw);
      if (hs) {
        await lokal.weg('kv', 'versuche');
        await starten(hs);
      } else m = await versuchFalsch();
    }
    if (m) { $('sperre-meldung').textContent = m; $('pw').select(); }
  } catch (err) { $('sperre-meldung').textContent = fehlertext(err); }
  $('auf').disabled = false; $('auf').textContent = 'Entsperren';
});

$('vergessen').addEventListener('click', async () => {
  let r = null;
  await pwDialog('Neues Passwort setzen', 'Dafür brauchst du den Wiederherstellungsschlüssel, den du bei der Einrichtung notiert hast. Ohne ihn kann niemand den Tresor öffnen.',
    [['f-code', 'Wiederherstellungsschlüssel', 'text'], ['f-neu', 'Neues Passwort'], ['f-neu2', 'Neues Passwort wiederholen']], 'Passwort setzen', async w => {
      const m = pwPruefen(w['f-neu'], w['f-neu2']);
      if (m) return m;
      r = await K.passwortNeu(geraet.kopf, { code: w['f-code'] }, w['f-neu']);
      return r ? true : 'Dieser Wiederherstellungsschlüssel passt nicht.';
    });
  if (!r) return;
  geraet.kopf = r.kopf;
  await geraetSpeichern();
  await lokal.weg('kv', 'versuche');
  await starten(r.hs);
  toast('Neues Passwort gesetzt.');
});

// Nur ein Fenster darf entsperrt sein, sonst überschreiben sich zwei Fenster gegenseitig den Index.
// Das zuletzt entsperrte gewinnt, das andere sperrt sich.
function alleinSein(sitzung) {
  return new Promise(ja => {
    navigator.locks.request('tresor-sitzung', { steal: true }, () => new Promise(frei => { sitzung.freigeben = frei; ja(); })).catch(() => {
      sitzung.verdraengt = true;
      if (S === sitzung) { sperren(); $('sperre-info').textContent = 'Der Tresor wurde in einem anderen Fenster geöffnet.'; }
    });
  });
}

async function starten(hs) {
  const neu = {};
  await alleinSein(neu);
  const zugang = await K.jsonAuf(hs, geraet.zugang, 'zugang');
  const roh = await lokal.lesen('kv', 'index');
  const d = roh ? await K.jsonAuf(hs, roh, 'lokal') : { fotos: {}, ordner: {}, etags: {}, weg: [], offen: false };
  if (document.hidden || neu.verdraengt) { neu.freigeben(); return sperreZeigen(); } // während des Entsperrens weggewechselt
  S = Object.assign(neu, { hs, cloud: new Cloud(zugang), tot: false, d });
  $('pw').value = '';
  if (ansicht.o && !ordner(ansicht.o)) ansicht = { a: 'ordner', o: null };
  neuMischen();
  zeigen('app');
  ruheNeu();
  zeichnen();
  const s = S;
  s.takt = setInterval(() => abgleichen(s), 60000);
  abgleichen(s);
  weiterHochladen(s).catch(e => toast(fehlertext(e)));
}
async function weiterHochladen(s) {
  await eingangHolen(s);
  if (s.tot) return;
  if (wahl.length) await zielWaehlen();
  arbeiten();
}

// ---------- Index: Fotos und Ordner ----------
// Jedes Gerät schreibt nur seine eigene Datei index/<gerät>. Beim Abgleich werden alle
// zusammengeführt: der neuere Eintrag gewinnt, Gelöschtes bleibt gelöscht.

const ordner = id => { const o = S?.d.ordner[id]; return o && !o.del ? o : null; };
const alleOrdner = () => Object.values(S.d.ordner).filter(o => !o.del);
const alleFotos = () => Object.values(S.d.fotos).filter(f => !f.del);
const ordnerVon = f => ordner(f.o) ? f.o : null;
const obenVon = o => ordner(o.p) ? o.p : null;

function aendern(art, id, neu) {
  const alt = S.d[art][id];
  S.d[art][id] = { ...alt, ...neu, id, mod: Math.max(Date.now(), (alt?.mod || 0) + 1) };
}
function mischen(ziel, fremd) {
  let neu = false;
  for (const [id, f] of Object.entries(fremd)) {
    const m = ziel[id];
    if (m && (m.del || (!f.del && m.mod >= f.mod))) continue;
    ziel[id] = f; neu = true;
  }
  return neu;
}

let kette = Promise.resolve(); // lokale Schreibvorgänge nacheinander
function lokalSichern(s) {
  const { hs, d } = s;
  return kette = kette.catch(() => {}).then(async () => {
    const roh = await K.jsonZu(hs, d, 'lokal');
    if (!s.verdraengt) await lokal.schreiben('kv', 'index', roh);
  });
}
function sichern(s = S) {
  s.d.offen = true;
  s.stand = (s.stand || 0) + 1;
  s.schieben ??= setTimeout(() => { s.schieben = null; abgleichen(s, true); }, 1500);
  return lokalSichern(s);
}

function status(t) { if (S) $('status').textContent = t; }

async function abgleichen(s, nurSchicken) {
  if (s.tot) return;
  if (s.laeuft) { s.nochmal = true; return; }
  s.laeuft = true;
  status(nurSchicken ? 'Speichert …' : 'Gleicht ab …');
  try {
    let neu = false;
    if (!nurSchicken) {
      await kopfAbgleichen(s);
      for (const { name, etag } of await s.cloud.liste('index/')) {
        if (name === 'index/' + geraet.id || s.d.etags[name] === etag) continue;
        const roh = await s.cloud.holen(name);
        if (s.tot) return;
        if (!roh) continue;
        const f = await K.jsonAuf(s.hs, roh, name);
        if (s.tot) return;
        neu = [mischen(s.d.fotos, f.fotos), mischen(s.d.ordner, f.ordner)].includes(true) || neu;
        s.d.etags[name] = etag;
      }
      if (neu) { await lokalSichern(s); if (s.tot) return; zeichnen(); }
    }
    if (s.d.offen) {
      const stand = s.stand, name = 'index/' + geraet.id;
      await s.cloud.legen(name, await K.jsonZu(s.hs, { fotos: s.d.fotos, ordner: s.d.ordner }, name));
      if (s.tot) return;
      if (stand === s.stand) { s.d.offen = false; await lokalSichern(s); }
    }
    // Dateien gelöschter Fotos erst entfernen, wenn die Löschung im Index gespeichert ist.
    while (!s.tot && !s.d.offen && s.d.weg.length) {
      const id = s.d.weg[0];
      for (const t of ['t', 'd', 'o']) await s.cloud.loeschen(`f/${id}/${t}`);
      if (s.tot) return;
      s.d.weg.shift();
      await lokalSichern(s);
    }
    if (!s.tot) status('');
  } catch (e) {
    if (s.tot) return;
    status(e.art === 'netz' ? 'Offline' : 'Abgleich fehlgeschlagen');
    if (e.art !== 'netz' || !s.gemeldet) { s.gemeldet = true; toast(fehlertext(e)); }
  } finally {
    s.laeuft = false;
    if (s.nochmal && !s.tot) { s.nochmal = false; abgleichen(s, true); }
  }
}

async function kopfAbgleichen(s) {
  const roh = await kopfHolen(s.cloud);
  if (s.tot) return;
  const fern = roh && JSON.parse(new TextDecoder().decode(roh));
  if (fern && fern.stand > geraet.kopf.stand) {
    if (!await K.kopfEcht(fern, s.hs)) throw new Error('Die Schlüsseldatei im Speicher passt nicht zu diesem Tresor.');
    geraet.kopf = fern; // Passwort wurde auf einem anderen Gerät geändert
    await geraetSpeichern();
    toast('Das Passwort wurde auf einem anderen Gerät geändert und gilt jetzt auch hier.');
  } else if (!fern || fern.stand < geraet.kopf.stand) await kopfHoch(s);
}
// Erst auflisten, dann holen: ein 404 ohne CORS-Kopfzeilen sähe im Browser wie ein Netzfehler aus.
const kopfHolen = async c => (await c.liste('tresor.json')).length ? c.holen('tresor.json') : null;
const kopfHoch = s => s.cloud.legen('tresor.json', new TextEncoder().encode(JSON.stringify(geraet.kopf)));

// ---------- Ansicht zeichnen ----------

const vergleich = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
const monat = new Intl.DateTimeFormat('de', { month: 'long', year: 'numeric' });
const zeitpunkt = new Intl.DateTimeFormat('de', { dateStyle: 'medium', timeStyle: 'short' });

// Gemerkt je Ordner, für "Alle Fotos" und für die Ordnerübersicht. Dort gilt am Anfang Name A–Z.
const inUebersicht = () => ansicht.a === 'ordner' && !ansicht.o;
const sortKey = () => 'sort:' + (ansicht.o || (inUebersicht() ? 'ordner' : 'alle'));
// Nach Anzahl (m) geht es nur, wo Ordner zu sehen sind. Einzelne Fotos stehen dabei nach Datum.
const hierOrdner = () => ansicht.a === 'ordner' ? alleOrdner().filter(x => obenVon(x) === ansicht.o) : [];
function sortierung() {
  const w = localStorage.getItem(sortKey());
  return w && (w[0] !== 'm' || hierOrdner().length) ? w : inUebersicht() ? 'n+' : 'd-';
}
const fotoSortierung = () => { const w = sortierung(); return w[0] === 'm' ? 'd-' : w; };
// Zufällig: Die Reihenfolge hängt nur von der Mischung und der Foto-ID ab. So bleibt sie beim
// Abgleich und beim Hochladen stehen und ändert sich erst mit einer neuen Mischung.
let mischung = 0;
function neuMischen() { mischung = crypto.getRandomValues(new Uint32Array(1))[0]; }
function los(id) {
  let h = mischung;
  for (let i = 0; i < 32; i += 8) {
    h = Math.imul(h ^ parseInt(id.slice(i, i + 8), 16), 0x9e3779b1);
    h = Math.imul(h ^ h >>> 15, 0x85ebca6b);
    h ^= h >>> 13;
  }
  return h >>> 0;
}
function sortiert(fotos) {
  const [nach, r] = fotoSortierung();
  if (nach === 'z') return fotos.map(f => [los(f.id), f]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const v = r === '-' ? -1 : 1;
  const datum = (a, b) => a.z < b.z ? -1 : a.z > b.z ? 1 : 0;
  const name = (a, b) => vergleich.compare(a.n, b.n);
  return fotos.sort(nach === 'n' ? (a, b) => v * (name(a, b) || datum(a, b)) : (a, b) => v * (datum(a, b) || name(a, b)));
}
const ordnerSortiert = l => l.sort((a, b) => vergleich.compare(a.n, b.n));
// Ordnerkacheln folgen derselben Wahl wie die Fotos. Als Datum zählt das neueste Foto im Ordner
// samt Unterordnern, leere Ordner stehen bei einer Sortierung nach Datum immer am Ende.
function kachelnSortiert(l) {
  const [nach, r] = sortierung();
  if (nach === 'z') return l.map(x => [los(x.o.id), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const v = r === '-' ? -1 : 1;
  const name = (a, b) => vergleich.compare(a.o.n, b.o.n);
  if (nach === 'n') return l.sort((a, b) => v * name(a, b));
  if (nach === 'm') return l.sort((a, b) => v * (a.zahl - b.zahl) || name(a, b)); // zahl zählt Unterordner mit, wie auf der Kachel
  return l.sort((a, b) => !a.neu - !b.neu || (a.neu < b.neu ? -v : a.neu > b.neu ? v : name(a, b)));
}

// ---------- Suche ----------
// Läuft nur im Arbeitsspeicher über den entschlüsselten Index. Jedes Wort muss im Dateinamen,
// in einem Ordnernamen (auch darüberliegend) oder im Datum vorkommen.

let suchtext = '', suchZeit;
const schlicht = t => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss');
const MONATE = Array.from({ length: 12 }, (_, m) => schlicht(new Date(2026, m, 1).toLocaleDateString('de', { month: 'long' })));

// Liefert eine Prüfung für f.z ("2026-12-24T18:30:00") oder null, wenn das Wort kein Datum ist.
function datumsWort(w) {
  let m;
  if (/^\d{4}(-\d{2}){0,2}$/.test(w)) return z => z.startsWith(w);
  if (m = /^(\d{1,2})\.(\d{4})$/.exec(w)) return z => z.slice(0, 7) === `${m[2]}-${m[1].padStart(2, '0')}`;
  if (m = /^(\d{1,2})\.(?:(\d{1,2})\.?(?:(?<=\.)(\d{2}|\d{4}))?)?$/.exec(w)) {
    const [, t, mo, j] = m;
    return z => +z.slice(8, 10) === +t && (!mo || +z.slice(5, 7) === +mo) && (!j || z.slice(4 - j.length, 4) === j);
  }
  if (w.length >= 3) {
    const n = MONATE.flatMap((x, i) => x.startsWith(w) ? [i + 1] : []);
    if (n.length) return z => n.includes(+z.slice(5, 7));
  }
  return null;
}
function suchen(text, fotos) {
  const worte = schlicht(text).split(/\s+/).filter(Boolean).map(w => ({ w, datum: datumsWort(w) }));
  const pfade = new Map([[null, '']]);
  const pfad = id => {
    if (!pfade.has(id)) { pfade.set(id, ''); const o = ordner(id); pfade.set(id, `${pfad(obenVon(o))}\n${schlicht(o.n)}`); }
    return pfade.get(id);
  };
  return {
    ordner: alleOrdner().filter(o => { const n = schlicht(o.n); return worte.every(({ w }) => n.includes(w)); }),
    fotos: fotos.filter(f => { const n = schlicht(f.n) + pfad(ordnerVon(f)); return worte.every(({ w, datum }) => n.includes(w) || datum?.(f.z)); }),
  };
}
function suchtextWeg() { clearTimeout(suchZeit); suchtext = $('suche').value = ''; }
function sucheOeffnen() {
  if (!ansicht.s) { suchtextWeg(); gehe({ a: 'alle', o: null, s: true }); }
  $('suche').focus();
  $('suche').select();
}
$('suchen').onclick = sucheOeffnen;
$('suche-zu').onclick = () => history.back();
$('suche').addEventListener('input', () => {
  clearTimeout(suchZeit);
  suchZeit = setTimeout(() => {
    if (!S || !ansicht.s) return;
    suchtext = $('suche').value;
    auswahlEnde(); // sonst blieben Fotos ausgewählt, die nicht mehr zu sehen sind
    zeichnen();
    scrollTo(0, 0);
  }, 150);
});
$('suche').addEventListener('keydown', e => { if (e.key === 'Enter') $('suche').blur(); }); // blendet am Handy die Tastatur aus

let sichtbar = []; // Fotos in Anzeigereihenfolge
function zeichnen() {
  if (!S) return;
  const { a, o, s: sucht } = ansicht;
  const fotos = alleFotos();
  const imOrdner = a === 'ordner';
  const suche = sucht && suchtext.trim() ? suchen(suchtext, fotos) : null;
  $('titel').textContent = o ? ordner(o).n : sucht ? 'Suche' : 'Tresor';
  document.body.classList.toggle('sucht', !!sucht);
  document.body.classList.toggle('im-ordner', !!o);
  $('suchzeile').hidden = $('treffer').hidden = !sucht;
  document.querySelector('.reiter').hidden = $('suchen').hidden = !!sucht;
  $('zurueck').hidden = !o;
  $('neu-ordner').hidden = !imOrdner;
  $('r-alle').toggleAttribute('aria-current', false); $('r-ordner').toggleAttribute('aria-current', false);
  $(imOrdner ? 'r-ordner' : 'r-alle').setAttribute('aria-current', 'page');
  const wahlfeld = $('sortierung'), zufaellig = sortierung() === 'z', nochmalMischen = wahlfeld.querySelector('[value=neu]');
  const nachZahl = wahlfeld.querySelectorAll('[value^=m]');
  if (!hierOrdner().length) nachZahl.forEach(x => x.remove());
  else if (!nachZahl.length) wahlfeld.querySelector('[value=z]').before(el('option', { value: 'm-', textContent: 'Meiste Fotos' }), el('option', { value: 'm+', textContent: 'Wenigste Fotos' }));
  if (zufaellig && !nochmalMischen) wahlfeld.append(el('option', { value: 'neu', textContent: 'Neu mischen' }));
  else if (!zufaellig) nochmalMischen?.remove();
  wahlfeld.value = sortierung();

  const teile = [];
  const unter = suche ? suche.ordner : hierOrdner();
  if (unter.length) teile.push(el('div', { className: 'ordnerliste' }, ...kachelnSortiert(unter.map(x => ordnerInhalt(x, fotos))).map(ordnerKachel)));

  sichtbar = sortiert(sucht ? suche?.fotos || [] : imOrdner ? fotos.filter(f => ordnerVon(f) === o) : fotos);
  if (imOrdner && !o && sichtbar.length) teile.push(el('div', { className: 'gruppe' }, el('h2', { textContent: 'Ohne Ordner' })));
  const nachMonat = fotoSortierung()[0] === 'd';
  let schluessel = null, raster = null;
  for (const f of sichtbar) {
    const k = nachMonat ? f.z.slice(0, 7) : '';
    if (k !== schluessel) {
      schluessel = k;
      raster = el('div', { className: 'raster' });
      teile.push(el('section', { className: 'gruppe' }, k && el('h2', { textContent: monat.format(new Date(f.z)) }), raster));
    }
    raster.append(kachel(f));
  }
  $('treffer').textContent = !suche ? '' : [unter.length && (unter.length === 1 ? '1 Ordner' : `${unter.length} Ordner`), fotosText(sichtbar.length)].filter(Boolean).join(', ');
  if (!teile.length) teile.push(sucht ? sucheLeer(!!suche) : leer(imOrdner, o));
  $('sortierung').hidden = !sichtbar.length && !unter.length;
  for (const id of auswahl) if (!S.d.fotos[id] || S.d.fotos[id].del) auswahl.delete(id);

  beobachter?.disconnect();
  $('inhalt').replaceChildren(...teile);
  beobachter = new IntersectionObserver(gesehen, { rootMargin: '900px 0px' });
  for (const e of $('inhalt').querySelectorAll('[data-vorschau]')) beobachter.observe(e);
  auswahlZeigen();
  ladenZeigen();
}

function sucheLeer(gesucht) {
  const [t, h] = gesucht ? ['Nichts gefunden', 'Prüfe die Schreibweise oder nimm weniger Wörter.']
    : ['Alle Fotos durchsuchen', 'Zum Beispiel: IMG_2041, Urlaub, Dezember 2026 oder 24.12.2026'];
  return el('div', { className: 'leer' }, el('strong', { textContent: t }), el('span', { textContent: h }));
}

function leer(imOrdner, o) {
  const [t, h] = imOrdner && !o ? ['Noch keine Ordner', 'Lege einen Ordner an, um deine Fotos zu sortieren.'] : [o ? 'Dieser Ordner ist leer' : 'Noch keine Fotos', 'Am PC kannst du Fotos auch einfach ins Fenster ziehen.'];
  return el('div', { className: 'leer' }, el('strong', { textContent: t }), el('span', { textContent: h }),
    el('button', { className: 'haupt', textContent: imOrdner && !o ? 'Ordner anlegen' : 'Fotos hinzufügen', onclick: imOrdner && !o ? ordnerNeu : () => $('datei').click() }));
}

function kachel(f) {
  const b = el('button', { className: 'foto', 'data-id': f.id, 'data-vorschau': f.id, 'aria-label': f.n }, el('span', { className: 'marke' }, symbol('haken')));
  if (f.t) vorschauSetzen(b, vorschauUrls.get(f.id)); else b.prepend(el('span', { className: 'ohne', textContent: f.n }));
  return b;
}
function ordnerInhalt(o, fotos) {
  const ids = new Set([o.id]);
  for (let vorher = 0; vorher !== ids.size;) { vorher = ids.size; for (const x of alleOrdner()) if (ids.has(x.p)) ids.add(x.id); }
  const drin = fotos.filter(f => ids.has(f.o));
  const neuestes = l => l.reduce((a, f) => !a || f.z > a.z ? f : a, null);
  return { o, zahl: drin.length, neu: neuestes(drin)?.z || '', titelfoto: neuestes(drin.filter(f => f.t)) };
}
function ordnerKachel({ o, zahl, titelfoto }) {
  const bild = el('span', { className: 'titelbild', 'data-vorschau': titelfoto?.id }, symbol('ordner'));
  if (titelfoto) vorschauSetzen(bild, vorschauUrls.get(titelfoto.id));
  return el('button', { className: 'ordner', onclick: () => gehe({ a: 'ordner', o: o.id }) }, bild, el('strong', { textContent: o.n }), el('small', { textContent: fotosText(zahl) }));
}

// Vorschaubilder erst laden, wenn sie in die Nähe des Bildschirms kommen.
let beobachter = null;
const vorschauUrls = new Map(), vorschauWarte = [];
let vorschauAktiv = 0;
function vorschauSetzen(e, url) {
  let i = e.querySelector('img');
  if (!url) return i?.remove();
  if (!i) { i = el('img', { alt: '' }); e.append(i); const m = e.querySelector('.marke'); if (m) e.append(m); }
  if (i.src !== url) i.src = url;
}
function gesehen(eintraege) {
  for (const { target: e, isIntersecting: da } of eintraege) {
    const id = e.dataset.vorschau;
    e.nah = da;
    if (da) {
      if (vorschauUrls.has(id)) vorschauSetzen(e, vorschauUrls.get(id));
      else if (S?.d.fotos[id]?.t) vorschauWarte.push(e);
    } else if (vorschauUrls.has(id)) {
      vorschauSetzen(e, null);
      URL.revokeObjectURL(vorschauUrls.get(id));
      vorschauUrls.delete(id);
    }
  }
  vorschauLaden();
}
async function vorschauLaden() {
  while (S && vorschauAktiv < 8 && vorschauWarte.length) {
    const e = vorschauWarte.shift(), id = e.dataset.vorschau, s = S;
    if (!e.nah || !e.isConnected) continue;
    if (vorschauUrls.has(id)) { vorschauSetzen(e, vorschauUrls.get(id)); continue; }
    vorschauAktiv++;
    (async () => {
      try {
        const name = `f/${id}/t`;
        let roh = await lokal.lesen('bilder', id);
        if (!roh) {
          roh = await s.cloud.holen(name);
          if (!roh || s.tot) return;
          roh = new Uint8Array(roh);
          lokal.schreiben('bilder', id, roh).catch(() => {});
        }
        if (s.tot) return;
        const klar = await K.entschluesseln(s.hs, roh, name);
        if (s.tot) return;
        if (!vorschauUrls.has(id)) vorschauUrls.set(id, URL.createObjectURL(new Blob([klar], { type: 'image/webp' })));
        if (e.isConnected) vorschauSetzen(e, vorschauUrls.get(id));
      } catch { /* Kachel bleibt leer, nächster Versuch beim Scrollen */ } finally { vorschauAktiv--; vorschauLaden(); }
    })();
  }
}

// ---------- Navigation ----------

function gehe(z) {
  ansicht = z;
  history.pushState(z, '');
  auswahlEnde();
  zeichnen();
  scrollTo(0, 0);
}
addEventListener('popstate', e => {
  const z = e.state || { a: 'alle', o: null };
  if (z.b) return history.replaceState({ ...z, b: false }, '');
  const warOffen = !$('betrachter').hidden;
  if (warOffen) betrachterZu(true);
  if (warOffen && z.a === ansicht.a && z.o === ansicht.o && !z.s === !ansicht.s) return;
  if (ansicht.s && !z.s) suchtextWeg();
  ansicht = { a: z.a, o: z.o, s: z.s };
  if (!S) return;
  if (ansicht.o && !ordner(ansicht.o)) ansicht.o = null;
  dlgFertig?.(null);
  auswahlEnde();
  zeichnen();
});
$('r-alle').onclick = () => ansicht.a !== 'alle' && gehe({ a: 'alle', o: null });
$('r-ordner').onclick = () => (ansicht.a !== 'ordner' || ansicht.o) && gehe({ a: 'ordner', o: null });
$('zurueck').onclick = () => gehe({ a: 'ordner', o: obenVon(ordner(ansicht.o)) });
$('sortierung').onchange = e => {
  const w = e.target.value;
  if (w === 'z' || w === 'neu') neuMischen();
  localStorage.setItem(sortKey(), w === 'neu' ? 'z' : w);
  zeichnen();
  scrollTo(0, 0);
};
$('zu').onclick = sperren;

const RASTER = ['klein', 'mittel', 'gross'];
function rasterSetzen(r) { localStorage.setItem('raster', r); document.body.dataset.raster = r; }
document.body.dataset.raster = localStorage.getItem('raster') || 'mittel';
addEventListener('wheel', e => {
  if (!e.ctrlKey || !S || !$('betrachter').hidden) return;
  e.preventDefault();
  if (e.timeStamp - (rasterSetzen.zuletzt || -999) < 250) return;
  rasterSetzen.zuletzt = e.timeStamp;
  rasterSetzen(RASTER[Math.min(2, Math.max(0, RASTER.indexOf(document.body.dataset.raster) + (e.deltaY < 0 ? 1 : -1)))]);
}, { passive: false });

// ---------- Auswahl ----------

let druck, druckLang = false, letzteWahl = null;
$('inhalt').addEventListener('pointerdown', e => {
  const k = e.target.closest('.foto');
  druckLang = false;
  clearTimeout(druck);
  if (k && e.pointerType !== 'mouse') druck = setTimeout(() => { druckLang = true; navigator.vibrate?.(15); waehlen(k.dataset.id); }, 450);
});
for (const t of ['pointerup', 'pointercancel', 'pointerleave']) $('inhalt').addEventListener(t, () => clearTimeout(druck));
addEventListener('scroll', () => clearTimeout(druck), { passive: true });
$('inhalt').addEventListener('contextmenu', e => { if (e.target.closest('.foto')) e.preventDefault(); });
$('inhalt').addEventListener('click', e => {
  const k = e.target.closest('.foto');
  if (!k) return;
  if (druckLang) { druckLang = false; return; }
  const id = k.dataset.id;
  if (e.shiftKey && letzteWahl && auswahlModus) {
    const [a, b] = [sichtbar.findIndex(f => f.id === letzteWahl), sichtbar.findIndex(f => f.id === id)].sort((x, y) => x - y);
    if (a >= 0) for (const f of sichtbar.slice(a, b + 1)) auswahl.add(f.id);
    return auswahlZeigen();
  }
  if (auswahlModus || e.ctrlKey || e.metaKey || e.target.closest('.marke')) waehlen(id);
  else betrachten(id);
});
function waehlen(id) {
  auswahlModus = true;
  auswahl.has(id) ? auswahl.delete(id) : auswahl.add(id);
  letzteWahl = id;
  if (!auswahl.size) return auswahlEnde();
  auswahlZeigen();
}
function auswahlZeigen() {
  document.body.classList.toggle('waehlt', auswahlModus);
  $('auswahl').hidden = !auswahlModus;
  $('a-zahl').textContent = auswahl.size;
  for (const id of ['a-ordner', 'a-laden', 'a-weg']) $(id).disabled = !auswahl.size;
  for (const k of $('inhalt').querySelectorAll('.foto')) auswahlModus ? k.setAttribute('aria-pressed', auswahl.has(k.dataset.id)) : k.removeAttribute('aria-pressed');
}
function auswahlEnde() { auswahlModus = false; auswahl.clear(); letzteWahl = null; auswahlZeigen(); }
$('a-ende').onclick = auswahlEnde;
$('a-alle').onclick = () => { for (const f of sichtbar) auswahl.add(f.id); auswahlZeigen(); };
$('a-ordner').onclick = async () => { if (await verschieben([...auswahl])) auswahlEnde(); };
$('a-laden').onclick = async () => { const ids = [...auswahl]; auswahlEnde(); await herunterladen(ids); };
$('a-weg').onclick = async () => { if (await loeschen([...auswahl])) auswahlEnde(); };

// ---------- Aktionen mit Fotos ----------

// Ohne Suchtext erscheint der Ordnerbaum. Beim Suchen müssen alle Wörter im Pfad vorkommen und
// mindestens eines im Ordner selbst, sonst stünde unter "Urlaub" auch jeder Unterordner.
const MAUS = matchMedia('(hover: hover) and (pointer: fine)');
function ordnerWaehlen(titel) {
  return dialog(titel, (fertig, f) => {
    f.className = 'ordnerwahl';
    const zeilen = [];
    const baum = (p, tiefe) => {
      for (const o of ordnerSortiert(alleOrdner().filter(x => obenVon(x) === p))) {
        zeilen.push(el('button', { type: 'button', className: 'stufe' + Math.min(tiefe, 3), textContent: o.n, onclick: () => fertig({ o: o.id }) }));
        baum(o.id, tiefe + 1);
      }
    };
    baum(null, 0);
    // Am Handy soll die Tastatur erst beim Antippen des Suchfelds aufgehen und nicht gleich die Liste verdecken.
    const alles = [el('button', { type: 'button', autofocus: !MAUS.matches, textContent: 'Ohne Ordner', onclick: () => fertig({ o: null }) }), ...zeilen];
    const liste = el('div', { className: 'liste' }, ...alles);
    const i = zeilen.length > 0 && el('input', { type: 'search', 'aria-label': 'Ordner suchen', placeholder: 'Ordner suchen', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', enterkeyhint: 'search', maxLength: 200 });
    let treffer = null;
    const pfad = o => { const p = ordner(obenVon(o)); return p ? [...pfad(p), p.n] : []; };
    const filtern = () => {
      const worte = schlicht(i.value).split(/\s+/).filter(Boolean);
      treffer = worte.length ? ordnerSortiert(alleOrdner().filter(o => {
        const n = schlicht(o.n), ganz = schlicht([...pfad(o), o.n].join('\n'));
        return worte.every(w => ganz.includes(w)) && worte.some(w => n.includes(w));
      })) : null;
      liste.replaceChildren(...!treffer ? alles : treffer.length ? treffer.map(o => {
        const p = pfad(o);
        return el('button', { type: 'button', onclick: () => fertig({ o: o.id }) }, o.n, p.length > 0 && el('small', { textContent: 'in ' + p.join(' › ') }));
      }) : [el('p', { className: 'hinweis', role: 'status', textContent: 'Kein Ordner gefunden.' })]);
      liste.scrollTop = 0;
    };
    if (i) {
      i.addEventListener('input', filtern);
      i.addEventListener('keydown', e => {
        if (e.key === 'Escape' && i.value) { e.preventDefault(); i.value = ''; filtern(); } // erst die Suche leeren, dann schließen
        else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (!MAUS.matches) i.blur(); else if (treffer?.length === 1) fertig({ o: treffer[0].id }); }
      });
      liste.addEventListener('touchmove', () => i.blur(), { passive: true }); // Tastatur weg, sobald man durch die Liste wischt
    }
    // Ohne Treffer wird der Suchtext als Name für den neuen Ordner vorgeschlagen.
    return [i, liste, el('div', { className: 'knoepfe' }, abbrechen(fertig),
      el('button', { type: 'button', textContent: 'Neuer Ordner', onclick: () => fertig({ neu: true, n: treffer?.length === 0 ? i.value.trim() : '' }) }))];
  });
}
async function ordnerZiel(titel) {
  const w = await ordnerWaehlen(titel);
  if (!w?.neu) return w;
  const id = await ordnerAnlegen(null, w.n);
  return id ? { o: id } : null;
}

async function verschieben(ids) {
  const z = await ordnerZiel(`${fotosText(ids.length)} verschieben`);
  if (!z || !S) return false;
  for (const id of ids) if (ordnerVon(S.d.fotos[id]) !== z.o) aendern('fotos', id, { o: z.o });
  sichern(); zeichnen();
  toast(`${fotosText(ids.length)} verschoben nach „${z.o ? ordner(z.o).n : 'Ohne Ordner'}“.`);
  return true;
}

function fotosWeg(ids) {
  for (const id of ids) {
    // Nur ein Vermerk bleibt, Name und Datum verschwinden.
    S.d.fotos[id] = { id, del: true, mod: Math.max(Date.now(), S.d.fotos[id].mod + 1) };
    S.d.weg.push(id);
    lokal.weg('bilder', id); lokal.weg('gross', id);
  }
}
async function loeschen(ids) {
  if (!await fragen(`${fotosText(ids.length)} löschen?`, 'Das gilt für alle deine Geräte und lässt sich in der App nicht rückgängig machen.', 'Löschen', true) || !S) return false;
  fotosWeg(ids);
  sichern(); zeichnen();
  return true;
}

async function original(s, f) {
  const name = `f/${f.id}/o`;
  const roh = await s.cloud.holen(name);
  if (s.tot) throw new Error('Gesperrt');
  if (!roh) throw new Error(`„${f.n}“ fehlt im Speicher.`);
  return new Blob([await K.entschluesseln(s.hs, roh, name)], { type: f.art });
}
async function herunterladen(ids) {
  const s = S;
  let n = 0;
  try {
    for (const id of ids) {
      toast(ids.length > 1 ? `Lädt ${++n} von ${ids.length} herunter …` : 'Lädt herunter …');
      const f = s.d.fotos[id];
      const url = URL.createObjectURL(await original(s, f));
      if (s.tot) return URL.revokeObjectURL(url);
      el('a', { href: url, download: f.n }).click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      if (ids.length > 1) await new Promise(r => setTimeout(r, 350));
    }
    toast(`${fotosText(ids.length)} heruntergeladen.`);
  } catch (e) { if (!s.tot) toast(fehlertext(e)); }
}

// ---------- Ordner ----------

async function ordnerAnlegen(oben, vorschlag = '') {
  const n = await textFrage('Neuer Ordner', vorschlag, 'Anlegen');
  if (!n || !S) return null;
  const id = K.neueId();
  aendern('ordner', id, { n, p: oben });
  sichern();
  return id;
}
async function ordnerNeu() { if (await ordnerAnlegen(ansicht.o)) zeichnen(); }
$('neu-ordner').onclick = ordnerNeu;

async function ordnerUmbenennen(id) {
  const n = await textFrage('Ordner umbenennen', ordner(id).n, 'Umbenennen');
  if (n && S) { aendern('ordner', id, { n }); sichern(); zeichnen(); }
}
async function ordnerLoeschen(id) {
  const ids = new Set([id]);
  for (let vorher = 0; vorher !== ids.size;) { vorher = ids.size; for (const x of alleOrdner()) if (ids.has(x.p)) ids.add(x.id); }
  const drin = alleFotos().filter(f => ids.has(f.o)).map(f => f.id);
  const w = await dialog(`Ordner „${ordner(id).n}“ löschen?`, fertig => [
    el('p', { className: 'hinweis', textContent: (ids.size > 1 ? 'Auch die Unterordner werden gelöscht. ' : '') + (drin.length ? `Was soll mit ${drin.length === 1 ? 'dem Foto' : `den ${drin.length} Fotos`} darin passieren?` : 'Der Ordner enthält keine Fotos.') }),
    el('div', { className: 'knoepfe' }, abbrechen(fertig),
      drin.length > 0 && el('button', { type: 'button', className: 'gefahr', textContent: 'Mitlöschen', onclick: () => fertig('mit') }),
      el('button', { type: 'button', className: drin.length ? 'haupt' : 'gefahr', textContent: drin.length ? 'Fotos behalten' : 'Löschen', onclick: () => fertig('ohne') })),
  ]);
  if (!w || !S) return;
  const oben = obenVon(ordner(id));
  if (w === 'mit') fotosWeg(drin); else for (const f of drin) aendern('fotos', f, { o: null });
  for (const o of ids) S.d.ordner[o] = { id: o, del: true, mod: Math.max(Date.now(), S.d.ordner[o].mod + 1) };
  sichern();
  ansicht = { a: 'ordner', o: oben };
  history.replaceState(ansicht, '');
  zeichnen();
}

// ---------- Hochladen ----------

let dateiwahl = false; // solange die Fotoauswahl offen ist, darf die Seite nicht neu laden
$('datei').addEventListener('click', () => { dateiwahl = true; });
$('datei').addEventListener('cancel', () => { dateiwahl = false; });
$('hoch').onclick = () => $('datei').click();
$('datei').onchange = e => { dateiwahl = false; const l = [...e.target.files]; e.target.value = ''; annehmen(l); };
addEventListener('dragover', e => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = S ? 'copy' : 'none'; });
addEventListener('drop', e => { e.preventDefault(); if (S && e.dataTransfer.files.length) annehmen([...e.dataTransfer.files]); });

function annehmen(dateien, eingang) {
  let falsch = 0;
  for (const [i, datei] of dateien.entries()) {
    const art = fotoArt(datei);
    if (art) wahl.push({ datei, art, id: K.neueId(), ziel: ansicht.o || undefined, eingang: eingang?.[i] });
    else { falsch++; if (eingang) lokal.weg('eingang', eingang[i]); }
  }
  if (falsch) toast(falsch === 1 ? 'Eine Datei wurde ausgelassen. Der Tresor nimmt nur Fotos auf, keine Videos.' : `${falsch} Dateien wurden ausgelassen. Der Tresor nimmt nur Fotos auf, keine Videos.`);
  // Android sperrt die App, während die Fotoauswahl offen ist. Dann geht es nach dem Entsperren weiter.
  if (S && !eingang) zielWaehlen().then(arbeiten);
  else if (!S) infoZeigen();
}

async function eingangHolen(s) {
  const keys = (await lokal.schluessel('eingang')).filter(k => ![...warte, ...wahl].some(j => j.eingang === k) && !inArbeit.has(k));
  if (!keys.length || s.tot) return;
  const dateien = [];
  for (const k of keys) dateien.push(await lokal.lesen('eingang', k));
  const vorher = ansicht;
  ansicht = { ...ansicht, o: null }; // Geteiltes fragt immer nach dem Ordner
  annehmen(dateien, keys);
  ansicht = vorher;
}

async function zielWaehlen() {
  if (!wahl.length || !S) return;
  const offen = wahl.filter(j => j.ziel === undefined);
  if (offen.length && alleOrdner().length) {
    const z = await ordnerZiel(`${fotosText(offen.length)} hinzufügen zu …`);
    if (!S) return; // gesperrt: Auswahl bleibt erhalten
    if (!z) {
      for (const j of offen) if (j.eingang != null) lokal.weg('eingang', j.eingang);
      wahl = wahl.filter(j => !offen.includes(j));
      toast(offen.length === 1 ? 'Das Foto wurde nicht hinzugefügt.' : 'Die Fotos wurden nicht hinzugefügt.');
    } else for (const j of offen) j.ziel = z.o;
  }
  if (!laufend && !warte.length) { zaehler.gesamt = zaehler.fertig = 0; }
  zaehler.gesamt += wahl.length;
  warte.push(...wahl);
  wahl = [];
}

let laufend = 0;
const inArbeit = new Set();
let wach = null;
function arbeiten() {
  zaehler.fehler = null;
  if (warte.length && !wach) navigator.wakeLock?.request('screen').then(w => { wach = w; w.onrelease = () => { wach = null; }; if (!laufend) w.release(); }).catch(() => {});
  while (S && laufend < 2 && warte.length > 0) einFoto(S, warte.shift());
  ladenZeigen();
}
async function einFoto(s, j) {
  laufend++;
  if (j.eingang != null) inArbeit.add(j.eingang);
  let fertig = false;
  try {
    const b = await verarbeiten(j.datei);
    if (s.tot) return;
    let g = 0;
    for (const [t, daten] of [['o', b.puffer], ['d', b.anzeige], ['t', b.vorschau]]) {
      if (!daten) continue;
      const name = `f/${j.id}/${t}`;
      const zu = await K.verschluesseln(s.hs, daten, name);
      if (s.tot) return;
      await s.cloud.legen(name, zu);
      g += zu.length;
      if (t === 't') lokal.schreiben('bilder', j.id, zu).catch(() => {});
      if (s.tot) return;
    }
    s.d.fotos[j.id] = { id: j.id, n: j.datei.name, art: j.art, o: j.ziel ?? null, z: b.datum, h: ortszeit(new Date()), g, b: b.breite, hoch: b.hoehe, t: !!b.vorschau, mod: Date.now() };
    fertig = true;
    await sichern(s);
    if (j.eingang != null) await lokal.weg('eingang', j.eingang);
    zaehler.fertig++;
    neuZeichnen();
  } catch (e) {
    if (s.tot || fertig) return;
    if (e.name === 'NotReadableError' || e.name === 'NotFoundError') { // Datei am Gerät verschwunden
      fertig = true; zaehler.gesamt--;
      toast(`„${j.datei.name}“ konnte nicht gelesen werden.`);
    } else zaehler.fehler = fehlertext(e);
  } finally {
    if (!fertig) warte.unshift(j);
    if (j.eingang != null) inArbeit.delete(j.eingang);
    laufend--;
    if (S && !zaehler.fehler) arbeiten(); else ladenZeigen();
    if (!S && !laufend) infoZeigen();
    if (!laufend && !warte.length) wach?.release();
  }
}
let zeichenZeit;
function neuZeichnen() { zeichenZeit ??= setTimeout(() => { zeichenZeit = null; zeichnen(); }, 700); }

function ladenZeigen() {
  const aktiv = !!S && (laufend > 0 || warte.length > 0);
  $('laden').hidden = !aktiv;
  if (!aktiv) return;
  $('laden').querySelector('span').textContent = zaehler.fehler || `${zaehler.fertig} von ${zaehler.gesamt} hochgeladen. Lass die App dabei offen.`;
  $('laden').querySelector('progress').value = zaehler.gesamt ? zaehler.fertig / zaehler.gesamt : 0;
  $('nochmal').hidden = !zaehler.fehler;
}
$('nochmal').onclick = arbeiten;
addEventListener('online', () => { if (S) { arbeiten(); abgleichen(S); } });
addEventListener('beforeunload', e => { if (warte.length || laufend) e.preventDefault(); });

// ---------- Betrachter ----------

const anzeigeUrls = new Map(); // die letzten Anzeigebilder
let bIndex = -1, bListe = [], zoom = { s: 1, x: 0, y: 0 }, origGeladen = false, bToken = 0;

function betrachten(id) {
  bListe = sichtbar.map(f => f.id);
  bIndex = bListe.indexOf(id);
  $('betrachter').hidden = false;
  $('betrachter').classList.remove('ruhig');
  document.documentElement.style.overflow = 'hidden';
  history.pushState({ ...ansicht, b: true }, '');
  bildZeigen();
}
function betrachterZu(ohneVerlauf) {
  if ($('betrachter').hidden) return;
  if (!ohneVerlauf) return history.back();
  bToken++;
  const id = bListe[bIndex];
  $('betrachter').hidden = true;
  $('bild').removeAttribute('src');
  if ($('bild').orig) { URL.revokeObjectURL($('bild').orig); $('bild').orig = null; }
  document.documentElement.style.overflow = '';
  bListe = [];
  if (S) document.querySelector(`.foto[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' });
}

async function anzeigeUrl(s, f) {
  if (anzeigeUrls.has(f.id)) return anzeigeUrls.get(f.id);
  let blob;
  if (f.t) {
    const name = `f/${f.id}/d`;
    let roh = (await lokal.lesen('gross', f.id))?.d;
    if (!roh) {
      roh = await s.cloud.holen(name);
      if (s.tot) return null;
      if (!roh) throw new Error('Dieses Foto fehlt im Speicher.');
      roh = new Uint8Array(roh);
      lokal.schreiben('gross', f.id, { d: roh, t: Date.now() }).then(() => lokal.kuerzen(MAX_ANZEIGE)).catch(() => {});
    }
    blob = new Blob([await K.entschluesseln(s.hs, roh, name)], { type: 'image/webp' });
  } else blob = await original(s, f);
  if (s.tot) return null;
  if (!anzeigeUrls.has(f.id)) anzeigeUrls.set(f.id, URL.createObjectURL(blob));
  return anzeigeUrls.get(f.id);
}

async function bildZeigen() {
  const s = S, token = ++bToken, f = s.d.fotos[bListe[bIndex]];
  if (!f || f.del) return nachAktion(true); // auf einem anderen Gerät gelöscht
  zoomSetzen(1, 0, 0);
  origGeladen = false;
  const img = $('bild');
  if (img.orig) { URL.revokeObjectURL(img.orig); img.orig = null; }
  img.removeAttribute('src');
  img.alt = f.n;
  $('b-name').textContent = f.n;
  $('b-info').textContent = [zeitpunkt.format(new Date(f.z)), f.b && `${f.b} × ${f.hoch}`, groesse(f.g), ordnerVon(f) && ordner(f.o).n].filter(Boolean).join(' · ');
  $('b-text').textContent = 'Lädt …';
  $('b-vor').hidden = bIndex <= 0;
  $('b-nach').hidden = bIndex >= bListe.length - 1;
  try {
    const url = await anzeigeUrl(s, f);
    if (s.tot || token !== bToken) return;
    img.src = url;
    await img.decode().catch(() => { throw new Error('Für dieses Format (zum Beispiel HEIC) gibt es im Browser keine Anzeige. Herunterladen funktioniert.'); });
    if (token === bToken) $('b-text').textContent = '';
  } catch (e) {
    if (s.tot || token !== bToken) return;
    img.removeAttribute('src');
    $('b-text').textContent = fehlertext(e);
    return;
  }
  // Nachbarn vorladen und Speicher begrenzen
  for (const i of [bIndex + 1, bIndex - 1]) {
    const n = s.d?.fotos[bListe[i]];
    if (n && n.t && token === bToken) await anzeigeUrl(s, n).catch(() => {});
  }
  if (token !== bToken) return;
  const behalten = new Set([bIndex - 1, bIndex, bIndex + 1].map(i => bListe[i]));
  for (const [id, u] of anzeigeUrls) if (!behalten.has(id)) { URL.revokeObjectURL(u); anzeigeUrls.delete(id); }
}
function blaettern(n) {
  const i = bIndex + n;
  if (i < 0 || i >= bListe.length) return zoomSetzen(1, 0, 0);
  bIndex = i;
  bildZeigen();
}

function zoomSetzen(s, x, y) {
  s = Math.min(10, Math.max(1, s));
  if (s === 1 && Math.abs(x) + Math.abs(y) && !finger.size) x = y = 0;
  const mx = (s - 1) * innerWidth / 2, my = (s - 1) * innerHeight / 2;
  if (s > 1) { x = Math.min(mx, Math.max(-mx, x)); y = Math.min(my, Math.max(-my, y)); }
  zoom = { s, x, y };
  $('bild').style.transform = s === 1 && !x && !y ? '' : `translate(${x}px,${y}px) scale(${s})`;
  if (s > 2 && !origGeladen) origNachladen();
}
function zoomUm(faktor, px, py) {
  const s = Math.min(10, Math.max(1, zoom.s * faktor)), k = s / zoom.s;
  const cx = px - innerWidth / 2, cy = py - innerHeight / 2;
  zoomSetzen(s, cx - (cx - zoom.x) * k, cy - (cy - zoom.y) * k);
}
// Erst beim tiefen Hineinzoomen das Original laden.
async function origNachladen() {
  const s = S, token = bToken, f = s?.d.fotos[bListe[bIndex]];
  origGeladen = true;
  if (!f?.t || Math.max(f.b, f.hoch) <= 2000) return;
  let url;
  try {
    url = URL.createObjectURL(await original(s, f));
    const probe = new Image();
    probe.src = url;
    await probe.decode();
    if (s.tot || token !== bToken) throw 0;
    $('bild').orig = url;
    $('bild').src = url;
  } catch { if (url) URL.revokeObjectURL(url); }
}

const finger = new Map();
let geste = null, letzterTipp = 0, tippZeit;
const buehne = $('buehne');
buehne.addEventListener('pointerdown', e => {
  if (e.button) return;
  buehne.setPointerCapture(e.pointerId);
  finger.set(e.pointerId, e);
  if (finger.size === 1) geste = { x: e.clientX, y: e.clientY, z: { ...zoom }, weg: 0 };
  else if (geste) geste.mehr = true;
});
buehne.addEventListener('pointermove', e => {
  if (!finger.has(e.pointerId) || !geste) return;
  const alt = [...finger.values()];
  if (finger.size === 2) {
    const mitte = ([a, b]) => [(a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)];
    const [x0, y0, d0] = mitte(alt);
    finger.set(e.pointerId, e);
    const [x1, y1, d1] = mitte([...finger.values()]);
    zoomUm(d1 / (d0 || 1), x1, y1);
    if (zoom.s > 1) zoomSetzen(zoom.s, zoom.x + x1 - x0, zoom.y + y1 - y0);
    return;
  }
  finger.set(e.pointerId, e);
  const dx = e.clientX - geste.x, dy = e.clientY - geste.y;
  geste.weg = Math.max(geste.weg, Math.hypot(dx, dy));
  if (geste.mehr) return;
  if (geste.z.s > 1) zoomSetzen(geste.z.s, geste.z.x + dx, geste.z.y + dy);
  else if (geste.weg > 8) zoomSetzen(1, Math.abs(dx) > Math.abs(dy) ? dx : 0, Math.abs(dy) > Math.abs(dx) ? Math.max(0, dy) : 0);
});
function loslassen(e) {
  if (!finger.delete(e.pointerId) || finger.size || !geste) return;
  const g = geste;
  geste = null;
  const dx = e.clientX - g.x, dy = e.clientY - g.y;
  if (g.mehr) { if (zoom.s < 1.05) zoomSetzen(1, 0, 0); return; }
  if (e.type === 'pointercancel') { if (zoom.s === 1) zoomSetzen(1, 0, 0); return; }
  if (g.weg < 8) { // Tippen: Bedienleisten ein/aus, doppelt: Zoom
    if (e.timeStamp - letzterTipp < 300) {
      clearTimeout(tippZeit); letzterTipp = 0;
      zoom.s > 1 ? zoomSetzen(1, 0, 0) : zoomUm(2.5, e.clientX, e.clientY);
    } else {
      letzterTipp = e.timeStamp;
      tippZeit = setTimeout(() => $('betrachter').classList.toggle('ruhig'), 300);
    }
    return;
  }
  if (g.z.s > 1) return;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) blaettern(dx < 0 ? 1 : -1);
  else if (dy > 110 && dy > Math.abs(dx)) betrachterZu();
  else zoomSetzen(1, 0, 0);
}
buehne.addEventListener('pointerup', loslassen);
buehne.addEventListener('pointercancel', loslassen);
buehne.addEventListener('wheel', e => { e.preventDefault(); zoomUm(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY); }, { passive: false });

$('b-zu').onclick = () => betrachterZu();
$('b-vor').onclick = () => blaettern(-1);
$('b-nach').onclick = () => blaettern(1);
$('b-laden').onclick = () => herunterladen([bListe[bIndex]]);
$('b-ordner').onclick = async () => { if (await verschieben([bListe[bIndex]])) nachAktion(); };
$('b-umbenennen').onclick = async () => {
  const f = S.d.fotos[bListe[bIndex]];
  const n = await textFrage('Foto umbenennen', f.n, 'Umbenennen');
  if (!n || !S) return;
  aendern('fotos', f.id, { n });
  sichern(); zeichnen();
  $('b-name').textContent = n;
};
$('b-weg').onclick = async () => {
  if (!await loeschen([bListe[bIndex]])) return;
  nachAktion(true);
};
function nachAktion(geloescht) {
  if (!geloescht) return bildZeigen();
  bListe.splice(bIndex, 1);
  if (!bListe.length) return betrachterZu();
  bIndex = Math.min(bIndex, bListe.length - 1);
  bildZeigen();
}

addEventListener('keydown', e => {
  if (!S || $('dlg').open) return;
  if (!$('betrachter').hidden) {
    if (e.key === 'ArrowLeft') blaettern(-1);
    else if (e.key === 'ArrowRight') blaettern(1);
    else if (e.key === 'Escape') betrachterZu();
    else if (e.key === 'Delete') $('b-weg').click();
    else return;
    e.preventDefault();
  } else if (e.key === 'f' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sucheOeffnen(); }
  else if (e.key === 'Escape' && auswahlModus) auswahlEnde();
  else if (e.key === 'Escape' && ansicht.s) { e.preventDefault(); history.back(); }
  else if (e.target === $('suche')) return; // Entf und Strg+A gelten im Suchfeld dem Text, nicht den Fotos
  else if (e.key === 'Delete' && auswahl.size) $('a-weg').click();
  else if (e.key === 'a' && (e.ctrlKey || e.metaKey) && sichtbar.length) { e.preventDefault(); auswahlModus = true; $('a-alle').click(); }
});

// ---------- Menü ----------

$('menue').onclick = async () => {
  const o = ansicht.o, f = alleFotos();
  const w = await dialog(o ? ordner(o).n : 'Menü', fertig => {
    const z = (was, text, klein) => el('button', { type: 'button', onclick: () => fertig(was) }, text, klein && el('small', { textContent: klein }));
    return [el('div', { className: 'liste' },
      o && z('o-neu', 'Unterordner anlegen'), o && z('o-name', 'Ordner umbenennen'), o && z('o-weg', 'Ordner löschen'),
      sichtbar.length > 0 && z('waehlen', 'Fotos auswählen'),
      z('raster', 'Größe der Vorschau', { klein: 'Klein', mittel: 'Mittel', gross: 'Groß' }[document.body.dataset.raster]),
      z('abgleich', 'Jetzt abgleichen', `${fotosText(f.length)}, ${groesse(f.reduce((a, x) => a + x.g, 0))} belegt`),
      z('koppeln', 'Weiteres Gerät verbinden'), z('passwort', 'Passwort ändern'), z('code', 'Neuer Wiederherstellungsschlüssel'),
      z('trennen', 'Tresor von diesem Gerät entfernen')),
    el('p', { className: 'hinweis', textContent: `Version ${VERSION}` }),
    el('div', { className: 'knoepfe' }, el('button', { type: 'button', className: 'leise', textContent: 'Schließen', onclick: () => fertig(null) }))];
  });
  if (w && S) AKTIONEN[w](o);
};

const AKTIONEN = {
  'o-neu': ordnerNeu,
  'o-name': ordnerUmbenennen,
  'o-weg': ordnerLoeschen,
  waehlen() { auswahlModus = true; auswahlZeigen(); },
  raster() { rasterSetzen(RASTER[(RASTER.indexOf(document.body.dataset.raster) + 1) % 3]); },
  abgleich() { abgleichen(S); },
  async passwort() {
    const s = S;
    let r = null;
    await pwDialog('Passwort ändern', 'Das neue Passwort gilt für alle Geräte, sobald sie das nächste Mal online entsperrt wurden.', [['f-alt', 'Bisheriges Passwort'], ['f-neu', 'Neues Passwort'], ['f-neu2', 'Neues Passwort wiederholen']], 'Ändern', async w => {
      const m = pwPruefen(w['f-neu'], w['f-neu2']);
      if (m) return m;
      r = await K.passwortNeu(geraet.kopf, { passwort: w['f-alt'] }, w['f-neu']);
      if (!r) return 'Das bisherige Passwort ist falsch.';
      return true;
    });
    if (!r) return;
    geraet.kopf = r.kopf;
    await geraetSpeichern();
    toast('Passwort geändert.');
    if (!s.tot) abgleichen(s);
  },
  async code() {
    const s = S;
    let r = null;
    await pwDialog('Neuer Wiederherstellungsschlüssel', 'Der bisherige Schlüssel wird damit ungültig.', [['f-pw', 'Passwort']], 'Erzeugen', async w => {
      r = await K.codeNeu(geraet.kopf, w['f-pw']);
      return r ? true : 'Das Passwort ist falsch.';
    });
    if (!r || s.tot) return;
    // Erst speichern, wenn der neue Schlüssel notiert ist. Sonst bleibt der alte gültig.
    const ok = await dialog('Bitte jetzt notieren', fertig => [el('p', { className: 'code', textContent: r.wiederherstellung }),
      el('p', { className: 'hinweis', textContent: 'Wenn du die App jetzt verlässt, bleibt der alte Schlüssel gültig.' }),
      el('div', { className: 'knoepfe' }, abbrechen(fertig), el('button', { type: 'button', className: 'haupt', textContent: 'Ich habe ihn notiert', onclick: () => fertig(true) }))]);
    if (!ok || s.tot) return;
    geraet.kopf = r.kopf;
    await geraetSpeichern();
    abgleichen(s);
  },
  async koppeln() {
    const code = 'TRESOR1.' + btoa(JSON.stringify({ kopf: geraet.kopf, zugang: K.b64(geraet.zugang) }));
    await dialog('Weiteres Gerät verbinden', fertig => [
      el('p', { className: 'hinweis', textContent: 'Öffne die App auf dem anderen Gerät, wähle „Mit Verbindungscode“ und füge diesen Code ein. Er ist mit deinem Passwort verschlüsselt. Schicke ihn am besten nur dir selbst.' }),
      el('textarea', { readOnly: true, value: code, onfocus: e => e.target.select(), 'aria-label': 'Verbindungscode' }),
      el('div', { className: 'knoepfe' }, el('button', { type: 'button', className: 'leise', textContent: 'Schließen', onclick: () => fertig(null) }),
        el('button', { type: 'button', className: 'haupt', textContent: 'Kopieren', onclick: async () => { await navigator.clipboard.writeText(code); fertig(true); toast('Verbindungscode kopiert.'); } }))]);
  },
  async trennen() {
    if (S.d.offen || warte.length) return toast('Es sind noch nicht alle Änderungen hochgeladen. Warte kurz und versuche es dann noch einmal.');
    if (!await fragen('Tresor von diesem Gerät entfernen?', 'Deine Fotos bleiben im Cloud-Speicher. Um sie hier wieder zu sehen, brauchst du den Zugangsschlüssel oder einen Verbindungscode.', 'Entfernen', true) || !S) return;
    await lokal.leeren();
    localStorage.clear();
    geraet = null;
    S.tot = true; S = null;
    location.reload();
  },
};

// ---------- Einrichtung ----------

function schritt(titel, inhalt, senden) {
  zeigen('einrichten');
  const meldung = el('p', { className: 'meldung', role: 'alert' });
  const f = el('form', {}, el('h1', { textContent: titel }), ...inhalt.filter(Boolean));
  const b = f.querySelector('button.haupt');
  b.before(meldung);
  f.addEventListener('submit', async e => {
    e.preventDefault();
    if (b.disabled) return;
    const t = b.textContent;
    b.disabled = true; b.textContent = 'Einen Moment …'; meldung.textContent = '';
    try { const m = await senden(id => f.querySelector('#' + id).value); if (m) meldung.textContent = m; } catch (err) { meldung.textContent = fehlertext(err); }
    b.disabled = false; b.textContent = t;
  });
  $('einrichten').replaceChildren(f);
  scrollTo(0, 0);
}
const hinweis = t => el('p', { className: 'hinweis', textContent: t });
const knopf = t => el('button', { className: 'haupt', textContent: t });

function einrichten() {
  schritt('Tresor einrichten', [
    hinweis('Verbinde die App mit deinem Speicher bei Backblaze. Die Angaben bleiben auf diesem Gerät und werden mit deinem Passwort verschlüsselt.'),
    ...feld('e-end', 'Endpoint', { value: 's3.eu-central-003.backblazeb2.com', inputMode: 'url' }), ...feld('e-bucket', 'Bucket-Name', { placeholder: 'tresor-…', autocapitalize: 'none' }),
    ...feld('e-id', 'keyID', { autocapitalize: 'none' }), ...feld('e-key', 'applicationKey', { type: 'password' }),
    knopf('Verbinden'), el('button', { type: 'button', className: 'leise', textContent: 'Mit Verbindungscode', onclick: mitCode }),
  ], async w => {
    const zugang = { endpoint: w('e-end').trim(), bucket: w('e-bucket').trim(), keyId: w('e-id').trim(), appKey: w('e-key').trim() };
    const cloud = new Cloud(zugang);
    const roh = await kopfHolen(cloud);
    if (roh) return beitreten(zugang, JSON.parse(new TextDecoder().decode(roh)));
    if ((await cloud.liste('index/')).length) return 'In diesem Bucket liegen Tresor-Daten, aber die Schlüsseldatei tresor.json fehlt. Stelle sie bei Backblaze aus einer alten Version wieder her.';
    neuAnlegen(zugang, cloud);
  });
}

function beitreten(zugang, kopf) {
  schritt('Tresor gefunden', [hinweis('In diesem Speicher gibt es schon deinen Tresor. Gib sein Passwort ein, dann siehst du hier dieselben Fotos.'),
    ...feld('e-pw', 'Passwort', { type: 'password', autocomplete: 'current-password' }), knopf('Öffnen'), el('button', { type: 'button', className: 'leise', textContent: 'Zurück', onclick: einrichten })],
  async w => {
    const hs = await K.oeffnen(kopf, w('e-pw'));
    if (!hs) return 'Das Passwort ist falsch.';
    await geraetAnlegen(kopf, await K.jsonZu(hs, zugang, 'zugang'), hs);
  });
}

function mitCode() {
  schritt('Mit Verbindungscode', [hinweis('Den Code findest du auf deinem anderen Gerät im Menü unter „Weiteres Gerät verbinden“.'),
    el('label', { htmlFor: 'e-code', textContent: 'Verbindungscode' }), el('textarea', { id: 'e-code', required: true, spellcheck: 'false', autocomplete: 'off' }),
    ...feld('e-pw', 'Passwort', { type: 'password', autocomplete: 'current-password' }), knopf('Verbinden'), el('button', { type: 'button', className: 'leise', textContent: 'Zurück', onclick: einrichten })],
  async w => {
    let c;
    try { c = JSON.parse(atob(/TRESOR1\.([A-Za-z0-9+/=]+)/.exec(w('e-code').replace(/\s/g, ''))[1])); } catch { return 'Der Code ist unvollständig. Kopiere ihn noch einmal ganz.'; }
    const hs = await K.oeffnen(c.kopf, w('e-pw'));
    if (!hs) return 'Das Passwort ist falsch.';
    await geraetAnlegen(c.kopf, K.unb64(c.zugang), hs);
  });
}

function neuAnlegen(zugang, cloud) {
  schritt('Passwort festlegen', [hinweis('Damit werden deine Fotos verschlüsselt. Nimm mindestens 10 Zeichen, am besten mehrere zufällige Wörter.'),
    ...feld('e-pw', 'Passwort', { type: 'password', autocomplete: 'new-password' }), ...feld('e-pw2', 'Passwort wiederholen', { type: 'password', autocomplete: 'new-password' }), knopf('Weiter')],
  async w => {
    const m = pwPruefen(w('e-pw'), w('e-pw2'));
    if (m) return m;
    const { kopf, hs, wiederherstellung } = await K.neuerTresor(w('e-pw'));
    schritt('Wiederherstellungsschlüssel', [hinweis('Schreib ihn auf oder drucke ihn aus und bewahre ihn sicher auf. Vergisst du dein Passwort, ist er der einzige Weg zu deinen Fotos. Er wird nur jetzt angezeigt.'),
      el('p', { className: 'code', textContent: wiederherstellung }),
      el('label', { className: 'haken' }, el('input', { type: 'checkbox', required: true }), 'Ich habe den Schlüssel sicher aufbewahrt.'), knopf('Tresor öffnen')],
    async () => {
      if (await kopfHolen(cloud)) return 'Inzwischen wurde in diesem Speicher schon ein Tresor angelegt. Lade die Seite neu.';
      await cloud.legen('tresor.json', new TextEncoder().encode(JSON.stringify(kopf)));
      await geraetAnlegen(kopf, await K.jsonZu(hs, zugang, 'zugang'), hs);
    });
  });
}

async function geraetAnlegen(kopf, zugang, hs) {
  geraet = { id: K.neueId(), kopf, zugang };
  await geraetSpeichern();
  navigator.storage?.persist?.();
  $('einrichten').replaceChildren();
  await starten(hs);
}

// ---------- Updates ----------
// Liegt auf GitHub eine neue Version, holt sie der Service Worker. Übernommen wird sie nur am
// Sperrbildschirm und nie, solange ein Passwort eingetippt wird oder Fotos auf das Hochladen warten.

let updateDa = false;
function updateSuchen() { navigator.serviceWorker?.getRegistration().then(r => r?.update()).catch(() => {}); updateLaden(); }
function updateLaden() {
  if (!updateDa || S || !geraet || document.hidden || $('sperre').hidden || $('pw').value || $('auf').disabled || $('dlg').open) return;
  if (dateiwahl || laufend || warte.length || wahl.length) return;
  updateDa = false;
  location.reload();
}
if (navigator.serviceWorker?.controller) navigator.serviceWorker.addEventListener('controllerchange', () => { updateDa = true; updateLaden(); });

// ---------- Start ----------

history.replaceState(ansicht, '');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
$('schleier').hidden = !document.hidden;
if (!window.crypto?.subtle || !window.indexedDB) document.body.textContent = 'Dieser Browser ist zu alt für den Tresor. Nutze eine aktuelle Version von Chrome oder Edge.';
else {
  geraet = await lokal.lesen('kv', 'geraet') || null;
  if (geraet && ('finger' in geraet || 'letztesPw' in geraet)) { delete geraet.finger; delete geraet.letztesPw; await geraetSpeichern(); } // Reste aus v01
  if (geraet) sperreZeigen(); else einrichten();
}
