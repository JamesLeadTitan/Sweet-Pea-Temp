// Shared by the calendar and login functions.

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });

// ---------- login cookie ----------
const COOKIE = 'sp_admin';
const DAYS = 30;

async function sign(secret, msg) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function checkPassword(env, given) {
  if (!env.ADMIN_PASSWORD || typeof given !== 'string') return false;
  // compare hashes so the check takes the same time whatever is typed
  return same(await sign('pw', given), await sign('pw', env.ADMIN_PASSWORD));
}

export async function loginCookie(env) {
  const exp = Date.now() + DAYS * 864e5;
  const v = exp + '.' + (await sign(env.ADMIN_PASSWORD, 'sp-admin|' + exp));
  return `${COOKIE}=${v}; Path=/; Max-Age=${DAYS * 86400}; HttpOnly; Secure; SameSite=Strict`;
}
export const logoutCookie = () => `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;

export async function isAdmin(env, request) {
  if (!env.ADMIN_PASSWORD) return false;
  const m = (request.headers.get('cookie') || '').match(/(?:^|;\s*)sp_admin=(\d+)\.([0-9a-f]{64})/);
  if (!m || Number(m[1]) < Date.now()) return false;
  return same(m[2], await sign(env.ADMIN_PASSWORD, 'sp-admin|' + m[1]));
}

// ---------- calendar data ----------

// Dec 2026: the first pins came from postcodes, so some sat in the wrong spot.
// Lucy sent the exact Google Maps links. A place still on its old postcode pin
// gets the exact one. A place she has changed since is left alone.
const PIN_FIX = {
  hq: { was: [51.99235, -2.1599], to: [51.99428, -2.15702], maps: 'https://maps.app.goo.gl/KvamGosVnaQugQnm9' },
  bwb: { was: [52.1759, -2.237], to: [52.17175, -2.23402], maps: 'https://maps.app.goo.gl/rDrPsmf4KXaVKyDn6' },
  tm: { was: [51.9942, -2.1619], to: [51.99491, -2.15444], maps: 'https://maps.app.goo.gl/VL43J33PLqZnanSZ6',
    addrWas: 'Spring Gardens car park, Tewkesbury', addr: 'Spring Gardens car park, Oldbury Road, Tewkesbury GL20 5LZ' },
  boat: { was: [51.9127, -2.0697], to: [51.91008, -2.07037], maps: 'https://maps.app.goo.gl/Y9QcJvxK1hmgHX199',
    addrWas: 'Pittville Park boating lake, Cheltenham', addr: 'The Boathouse, Pittville Park, Cheltenham GL52 2AP' },
  cfm: { was: [51.8987, -2.0783], to: [51.90026, -2.07589], maps: 'https://maps.app.goo.gl/EXnkNUNLgqgduoLC6' },
  cdo: { was: [51.998, -2.114], to: [51.99645, -2.11299], maps: 'https://maps.app.goo.gl/PtM2nb5bwnXb6mca6' },
  ffm: { was: [51.9935, -2.1593], to: [51.99479, -2.15668], maps: 'https://maps.app.goo.gl/hvxxhrYhnmxKc5tSA' },
};
export function fixOldPins(cal) {
  for (const [k, f] of Object.entries(PIN_FIX)) {
    const l = cal && cal.locs && cal.locs[k];
    if (!l || l.maps || l.lat !== f.was[0] || l.lng !== f.was[1]) continue;
    l.lat = f.to[0];
    l.lng = f.to[1];
    l.maps = f.maps;
    if (f.addr && l.addr === f.addrWas) l.addr = f.addr;
  }
  return cal;
}

// A Google Maps link pasted in the editor. Only Google addresses are kept.
const MAPS_HOSTS = /^(maps\.app\.goo\.gl|goo\.gl|(www\.|maps\.)?google\.(com|co\.uk))$/;
export function mapsLink(v) {
  try {
    const u = new URL(String(v || '').trim());
    return u.protocol === 'https:' && MAPS_HOSTS.test(u.hostname) && u.href.length <= 600 ? u.href : null;
  } catch {
    return null;
  }
}
export const isMapsHost = (h) => MAPS_HOSTS.test(h);

// Finds the pin in a long Google Maps address.
export function pinFromUrl(href) {
  let s = String(href || '');
  try {
    const u = new URL(s);
    const c = u.searchParams.get('continue');
    if (c) s += ' ' + c;
  } catch {}
  try { s = decodeURIComponent(s); } catch {}
  const ok = (a, b) => {
    const lat = Number(a), lng = Number(b);
    return lat >= 49 && lat <= 61 && lng >= -9 && lng <= 3 ? { lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5 } : null;
  };
  const n = '(-?\\d{1,3}\\.\\d+)';
  const tries = [
    new RegExp('!3d' + n + '!4d' + n, 'g'), // the place's own pin
    new RegExp('/(?:place|search|dir/[^/]*)/' + n + ',\\+?' + n),
    new RegExp('[?&](?:q|ll|query|destination|daddr)=' + n + ',\\+?' + n),
    new RegExp('@' + n + ',' + n),
  ];
  for (const re of tries) {
    let m, last = null;
    if (re.global) { while ((m = re.exec(s))) last = m; } else last = re.exec(s);
    if (last) { const p = ok(last[1], last[2]); if (p) return p; }
  }
  return null;
}
export async function loadCalendar(env, request) {
  if (env.CAL) {
    const saved = await env.CAL.get('calendar', 'json');
    if (saved) return fixOldPins(saved);
  }
  const r = await env.ASSETS.fetch(new URL('/calendar-default.json', request.url));
  return r.json();
}

const str = (v, n) => String(v == null ? '' : v).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, n);
const time = (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null);
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const num = (v, lo, hi) => (typeof v === 'number' && v >= lo && v <= hi ? Math.round(v * 1e5) / 1e5 : null);
const poster = (v) => (/^[a-f0-9]{32}$/.test(v) ? v : null);
const colour = (v) => (/^#[0-9a-fA-F]{6}$/.test(v) ? v : '#622A3C');

// Checks everything sent from the editor. Anything odd is dropped rather than saved.
export function cleanCalendar(sp) {
  if (!sp || typeof sp !== 'object') throw new Error('bad data');
  const out = { locs: {}, order: [], weekly: {}, monthly: [], events: [], changes: [] };

  const keys = Object.keys(sp.locs || {}).filter((k) => /^[a-z0-9-]{1,30}$/.test(k)).slice(0, 40);
  for (const k of keys) {
    const l = sp.locs[k] || {};
    const name = str(l.name, 80);
    if (!name) continue;
    out.locs[k] = {
      name,
      short: str(l.short, 30) || name.slice(0, 30),
      addr: str(l.addr, 150),
      lat: num(l.lat, 49, 61),
      lng: num(l.lng, -9, 3),
      col: colour(l.col),
      regular: str(l.regular, 200),
    };
    const note = str(l.note, 150);
    if (note) out.locs[k].note = note;
    if (poster(l.poster)) out.locs[k].poster = l.poster;
    if (mapsLink(l.maps)) out.locs[k].maps = mapsLink(l.maps);
  }
  const has = (k) => Object.prototype.hasOwnProperty.call(out.locs, k);
  out.order = (Array.isArray(sp.order) ? sp.order : []).filter(has);
  for (const k of Object.keys(out.locs)) if (!out.order.includes(k)) out.order.push(k);

  for (let d = 0; d < 7; d++) {
    const rows = ((sp.weekly || {})[d] || [])
      .filter((r) => Array.isArray(r) && has(r[0]) && time(r[1]) && time(r[2]))
      .slice(0, 10)
      .map((r) => [r[0], r[1], r[2]]);
    if (rows.length) out.weekly[d] = rows;
  }

  out.monthly = (sp.monthly || [])
    .filter((m) => m && has(m.loc) && [1, 2, 3, 4, -1].includes(m.n) && m.dow >= 0 && m.dow <= 6 && time(m.from) && time(m.to))
    .slice(0, 20)
    .map((m) => ({ loc: m.loc, n: m.n, dow: m.dow, from: m.from, to: m.to }));

  // dated items: keep the last 60 days and everything ahead
  const cutoff = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  out.events = (sp.events || [])
    .filter((e) => e && day(e.date) && e.date >= cutoff && time(e.from) && time(e.to) && (has(e.loc) || str(e.name, 80)))
    .slice(0, 300)
    .map((e) => {
      const o = { date: e.date, from: e.from, to: e.to };
      if (has(e.loc)) o.loc = e.loc;
      else {
        o.name = str(e.name, 80);
        o.addr = str(e.addr, 150);
        const lat = num(e.lat, 49, 61), lng = num(e.lng, -9, 3);
        if (lat != null && lng != null) { o.lat = lat; o.lng = lng; }
        if (mapsLink(e.maps)) o.maps = mapsLink(e.maps);
      }
      const note = str(e.note, 150);
      if (note) o.note = note;
      if (poster(e.poster)) o.poster = e.poster;
      return o;
    })
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  out.changes = (sp.changes || [])
    .filter((c) => c && day(c.date) && c.date >= cutoff && has(c.loc))
    .slice(0, 300)
    .map((c) => {
      const o = { date: c.date, loc: c.loc };
      if (c.closed) o.closed = true;
      else {
        if (time(c.from)) o.from = c.from;
        if (time(c.to)) o.to = c.to;
      }
      const note = str(c.note, 150);
      if (note) o.note = note;
      return o;
    })
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  return out;
}

// Posters used by a calendar (places and days out).
export function postersIn(cal) {
  const ids = new Set();
  if (!cal) return ids;
  Object.values(cal.locs || {}).forEach((l) => l && l.poster && ids.add(l.poster));
  (cal.events || []).forEach((e) => e && e.poster && ids.add(e.poster));
  return ids;
}
