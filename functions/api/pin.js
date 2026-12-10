// GET /api/pin?u=<Google Maps link>  ->  { lat, lng }
// Used by the calendar editor so a pasted Google Maps link gives an exact pin.
// Short links (maps.app.goo.gl) are followed here, as the browser cannot.
import { json, mapsLink, isMapsHost, pinFromUrl } from '../_lib/cal.js';

export async function onRequestGet({ request }) {
  let url = mapsLink(new URL(request.url).searchParams.get('u'));
  if (!url) return json({ error: 'not-google' }, 400);
  for (let hop = 0; hop < 6; hop++) {
    const pin = pinFromUrl(url);
    if (pin) return json(pin);
    let next = null;
    try {
      const r = await fetch(url, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0', 'accept-language': 'en-GB' } });
      const loc = r.headers.get('location');
      if (loc) next = new URL(loc, url).href;
      else if (r.ok) {
        // some Google pages put the full address in the page instead of a redirect
        const body = (await r.text()).slice(0, 300000);
        const pin2 = pinFromUrl(body.replace(/\\u0026/g, '&').replace(/&amp;/g, '&'));
        if (pin2) return json(pin2);
      }
    } catch {}
    if (!next) break;
    const host = new URL(next).hostname;
    if (!isMapsHost(host) && host !== 'consent.google.com') return json(pinFromUrl(next) || { error: 'no-pin' }, pinFromUrl(next) ? 200 : 404);
    url = next;
  }
  return json({ error: 'no-pin' }, 404);
}
