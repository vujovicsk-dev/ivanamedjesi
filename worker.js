// Cloudflare Worker: javni API za porudžbine, admin API i (opciono) aplikacija iz /public.
//
// Radi u dva načina:
//   1) aplikacija i admin se otvaraju direktno sa Worker adrese (isti origin, preporučeno)
//   2) aplikacija i admin su na GitHub Pages, a pozivaju ovaj Worker (CORS, ALLOWED_ORIGINS)
//
// Veze (wrangler.toml):  D1 -> DB (baza "orders"),  R2 -> PHOTOS,  statički fajlovi -> ASSETS
// Tajne:                 ADMIN_PASSWORD, SESSION_SECRET (najmanje 32 znaka)
// Promenljiva:           ALLOWED_ORIGINS (npr. "https://vujovicsk-dev.github.io")

import { PRODUCTS, PACKAGES } from './catalog.js';

const MAX_FILE = 50 * 1024 * 1024;     // 50 MB po fotografiji
const PART_SIZE = 8 * 1024 * 1024;     // delovi od 8 MB (aplikacija koristi istu vrednost)
const MAX_PHOTOS = 600;                // po porudžbini
const MAX_ITEMS = 60;
const SESSION_DAYS = 7;
const PHOTO_LINK_HOURS = 6;            // koliko dugo važi potpisan link za sliku u adminu
const STATUSES = ['slanje', 'nova', 'u_obradi', 'spremno', 'zavrseno', 'otkazano'];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const isApi = path.startsWith('/api/') || path.startsWith('/admin/api/');

    if (isApi && request.method === 'OPTIONS') return withCors(new Response(null, { status: 204 }), request, env, true);

    let res;
    try {
      if (isApi) await ensureSchema(env);
      if (path.startsWith('/api/')) res = await publicApi(request, env, url, ctx);
      else if (path.startsWith('/admin/api/')) res = await adminApi(request, env, url, ctx);
      // sve ostalo (aplikacija, /admin -> public/admin.html) su statički fajlovi
      else res = env.ASSETS ? await env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
    } catch (e) {
      if (e instanceof HttpError) res = json({ error: e.message }, e.status);
      else { console.error(e && e.stack || e); res = json({ error: 'Greška na serveru. Pokušajte ponovo.' }, 500); }
    }
    return isApi ? withCors(res, request, env, false) : res;
  }
};

/* ---------------- baza: nove tabele se prave same (postojeći podaci ostaju) ---------------- */

let schemaReady = false;
async function ensureSchema(env) {
  if (schemaReady) return;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS app_photo_extra (photo_id INTEGER PRIMARY KEY, crc32 TEXT, downloaded_at TEXT)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS app_push_subs (id INTEGER PRIMARY KEY AUTOINCREMENT, endpoint TEXT UNIQUE NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at TEXT NOT NULL)')
  ]);
  schemaReady = true;
}

/* ---------------- CORS (za aplikaciju i admin na GitHub Pages) ---------------- */

function allowedOrigin(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return null;
  if (origin === new URL(request.url).origin) return origin;
  const list = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  return list.includes(origin) ? origin : null;
}

function withCors(res, request, env, preflight) {
  const origin = allowedOrigin(request, env);
  if (!origin) return res;
  const h = new Headers(res.headers);
  h.set('Access-Control-Allow-Origin', origin);
  h.append('Vary', 'Origin');
  h.set('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length');
  if (preflight) {
    h.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    h.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Upload-Token');
    h.set('Access-Control-Max-Age', '86400');
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

/* ---------------- pomoćne funkcije ---------------- */

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers)
  });
}
const now = () => new Date().toISOString();
const enc = new TextEncoder();

function hex(buf) { return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join(''); }
async function sha256hex(text) { return hex(await crypto.subtle.digest('SHA-256', enc.encode(text))); }
function randomHex(bytes) { const a = new Uint8Array(bytes); crypto.getRandomValues(a); return hex(a); }

async function safeEqual(a, b) {
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(String(a))), crypto.subtle.digest('SHA-256', enc.encode(String(b)))]);
  if (crypto.subtle.timingSafeEqual) return crypto.subtle.timingSafeEqual(x, y);
  const u = new Uint8Array(x), v = new Uint8Array(y); let d = 0;
  for (let i = 0; i < u.length; i++) d |= u[i] ^ v[i];
  return d === 0;
}

function slug(s) {
  return String(s || '').replace(/đ/g, 'dj').replace(/Đ/g, 'Dj').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'foto';
}
function str(v, max) { return typeof v === 'string' ? v.trim().slice(0, max) : ''; }
function int(v, min, max) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) fail(400, 'Neispravni podaci porudžbine.');
  return n;
}
async function readJson(request, maxBytes = 512 * 1024) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > maxBytes) fail(413, 'Zahtev je prevelik.');
  const text = await request.text();
  if (text.length > maxBytes) fail(413, 'Zahtev je prevelik.');
  try { return JSON.parse(text); } catch { fail(400, 'Neispravan zahtev.'); }
}

/* ---------------- javni API (kupci, bez prijave) ---------------- */

async function publicApi(request, env, url, ctx) {
  const m = request.method;
  const p = url.pathname;
  let r;

  if (m === 'GET' && p === '/api/health') return json({ ok: true, partSize: PART_SIZE });
  if (m === 'POST' && p === '/api/orders') return createOrder(request, env);

  if ((r = p.match(/^\/api\/uploads\/(\d+)\/(start|thumb|complete)$/)) || (r = p.match(/^\/api\/uploads\/(\d+)\/(part)\/(\d+)$/))) {
    const photo = await photoForUpload(request, env, url, Number(r[1]));
    if (r[2] === 'start' && m === 'POST') return uploadStart(env, photo);
    if (r[2] === 'thumb' && (m === 'PUT' || m === 'POST')) return uploadThumb(request, env, photo);
    if (r[2] === 'part' && (m === 'PUT' || m === 'POST')) return uploadPart(request, env, photo, Number(r[3]));
    if (r[2] === 'complete' && m === 'POST') return uploadComplete(env, photo, url.searchParams.get('crc'));
  }

  if (m === 'POST' && (r = p.match(/^\/api\/orders\/(\d+)\/finalize$/))) {
    const order = await orderForUpload(request, env, url, Number(r[1]));
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM app_photos WHERE order_id = ? AND status != 'primljeno'").bind(order.id).first();
    if (left.n > 0) fail(409, 'Nisu sve fotografije poslate. Pritisnite „Nastavi slanje“.');
    if (order.status === 'slanje') {
      const t = now();
      const res = await env.DB.batch([
        env.DB.prepare("UPDATE app_orders SET status = 'nova', updated_at = ? WHERE id = ? AND status = 'slanje'").bind(t, order.id),
        env.DB.prepare('INSERT INTO app_status_log (order_id, from_status, to_status, at) VALUES (?, ?, ?, ?)').bind(order.id, 'slanje', 'nova', t)
      ]);
      // obaveštenje na telefon (samo jednom, kad porudžbina zaista postane „nova“)
      if (res[0] && res[0].meta && res[0].meta.changes > 0) {
        const job = notifyNewOrder(env, order.id).catch((e) => console.log('push greška', e && e.message));
        if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
      }
    }
    const check = await env.DB.prepare('SELECT status, photo_count FROM app_orders WHERE id = ?').bind(order.id).first();
    return json({ ok: check.status !== 'slanje', orderNo: order.order_no, status: check.status, photos: check.photo_count });
  }

  return json({ error: 'Nepostojeća adresa.' }, 404);
}

async function createOrder(request, env) {
  const body = await readJson(request);
  const c = body && body.customer || {};
  const name = str(c.name, 120), phone = str(c.phone, 40), note = str(c.note, 2000);
  if (name.length < 2) fail(400, 'Unesite ime i prezime.');
  if (!/^[0-9+()\/\s.-]{6,40}$/.test(phone)) fail(400, 'Unesite ispravan broj telefona.');
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) fail(400, 'Korpa je prazna.');
  if (items.length > MAX_ITEMS) fail(400, 'Previše stavki u porudžbini.');

  // cene i nazive računa server iz cenovnika (src/catalog.js)
  const lines = [];
  let total = 0, photoCount = 0, totalBytes = 0;
  const checkPhotos = (list, rule, label) => {
    const photos = (Array.isArray(list) ? list : []).map((ph) => {
      const size = int(ph && ph.size, 1, MAX_FILE);
      const mime = str(ph.type, 100) || 'image/jpeg';
      if (!/^image\//.test(mime)) fail(400, 'Dozvoljene su samo fotografije.');
      photoCount++; totalBytes += size;
      if (photoCount > MAX_PHOTOS) fail(400, 'Previše fotografija u jednoj porudžbini.');
      const copies = int(ph.copies || 1, 1, 999);
      if (rule.maxCopies && copies > rule.maxCopies) fail(400, label + ': dozvoljena je jedna kopija fotografije.');
      return { name: str(ph.name, 200) || 'fotografija.jpg', size, mime, copies };
    });
    if (rule.maxPhotos && photos.length > rule.maxPhotos) fail(400, label + ': dozvoljena je ' + rule.maxPhotos + ' fotografija.');
    return photos;
  };

  for (const it of items) {
    let qty = int(it.qty, 1, 999);
    if (it.kind === 'product') {
      const pr = PRODUCTS[it.productId];
      if (!pr) fail(400, 'Nepostojeći proizvod.');
      const o1 = pr.o1.length ? int(it.o1 || 0, 0, pr.o1.length - 1) : 0;
      const o2 = pr.o2.length ? int(it.o2 || 0, 0, pr.o2.length - 1) : 0;
      const unit = pr.prices[o1] ?? pr.prices[0];
      const options = [];
      if (pr.o1.length) options.push(pr.o1Label + ': ' + pr.o1[o1]);
      if (pr.o2.length) options.push(pr.o2Label + ': ' + pr.o2[o2]);
      const photos = checkPhotos(it.photos, pr, pr.name);
      if (pr.perPhoto) {
        // magneti, privesci, platno: broj komada = zbir kopija svih fotografija
        qty = photos.reduce((a, ph) => a + ph.copies, 0);
        if (qty < 1) fail(400, pr.name + ': izaberite bar jednu fotografiju.');
      }
      lines.push({ kind: 'product', ref: it.productId, title: pr.name, options, qty, unit, groups: [{ label: pr.name, photos }] });
      total += unit * qty;
    } else if (it.kind === 'package') {
      const idx = int(it.pkgIdx, 0, PACKAGES.length - 1);
      const pk = PACKAGES[idx];
      const slots = Array.isArray(it.slots) ? it.slots : [];
      const options = [];
      const groups = pk.slots.map((sl, j) => {
        const s = slots[j] || {};
        let label = sl.label;
        if (sl.choices) {
          const ch = int(s.choice || 0, 0, sl.choices.length - 1);
          options.push(sl.choiceLabel + ': ' + sl.choices[ch]);
          label += ' (' + sl.choices[ch] + ')';
        }
        return { label, photos: checkPhotos(s.photos, sl, sl.label) };
      });
      lines.push({ kind: 'package', ref: String(idx), title: 'Novogodišnji paket „' + pk.name + '“', options, qty, unit: pk.price, groups });
      total += pk.price * qty;
    } else {
      fail(400, 'Neispravna stavka porudžbine.');
    }
  }

  const token = randomHex(32);
  const t = now();
  const ins = await env.DB.prepare(
    'INSERT INTO app_orders (created_at, updated_at, customer_name, phone, note, status, total, photo_count, total_bytes, upload_token_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id'
  ).bind(t, t, name, phone, note, 'slanje', total, photoCount, totalBytes, await sha256hex(token)).first();
  const orderId = ins.id;
  const orderNo = 'IM-' + t.slice(0, 4) + '-' + String(orderId).padStart(4, '0');

  // broj porudžbine, istorija i sve stavke u jednom odlasku do baze
  const head = [
    env.DB.prepare('UPDATE app_orders SET order_no = ? WHERE id = ?').bind(orderNo, orderId),
    env.DB.prepare('INSERT INTO app_status_log (order_id, from_status, to_status, at) VALUES (?, ?, ?, ?)').bind(orderId, null, 'slanje', t)
  ];
  lines.forEach((L, i) => head.push(env.DB.prepare(
    'INSERT INTO app_order_items (order_id, position, kind, ref, title, options, qty, unit_price, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id'
  ).bind(orderId, i + 1, L.kind, L.ref, L.title, JSON.stringify(L.options), L.qty, L.unit, L.unit * L.qty)));
  const headRes = await env.DB.batch(head);

  // fotografije: putanja u R2 se pravi odmah (nasumičan deo), pa nema dodatnih upisa
  const photoStmts = [];
  lines.forEach((L, i) => {
    const itemId = headRes[i + 2].results[0].id;
    const folder = `orders/${orderNo}/${String(i + 1).padStart(2, '0')}-${slug(L.title)}`;
    let pos = 0;
    for (const g of L.groups) {
      for (const ph of g.photos) {
        pos++;
        const rnd = randomHex(6);
        const key = `${folder}/${slug(g.label)}/${String(pos).padStart(3, '0')}-${rnd}-${slug(ph.name)}`;
        photoStmts.push(env.DB.prepare(
          'INSERT INTO app_photos (order_id, item_id, group_label, position, original_name, mime, size, copies, r2_key, thumb_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id'
        ).bind(orderId, itemId, g.label, pos, ph.name, ph.mime, ph.size, ph.copies, key, `thumbs/${orderNo}/${rnd}.jpg`, t));
      }
    }
  });
  const photoIds = [];
  for (let k = 0; k < photoStmts.length; k += 80) {
    const res = await env.DB.batch(photoStmts.slice(k, k + 80));
    res.forEach((r) => photoIds.push(r.results[0].id));
  }

  return json({ orderId, orderNo, token, photoIds, partSize: PART_SIZE }, 201);
}

function uploadToken(request, url) {
  return request.headers.get('X-Upload-Token') || url.searchParams.get('t') || '';
}

async function orderForUpload(request, env, url, orderId) {
  const token = uploadToken(request, url);
  if (!/^[0-9a-f]{64}$/.test(token)) fail(401, 'Nedostaje dozvola za slanje.');
  const order = await env.DB.prepare('SELECT * FROM app_orders WHERE id = ?').bind(orderId).first();
  if (!order || !(await safeEqual(order.upload_token_hash, await sha256hex(token)))) fail(403, 'Nemate dozvolu za ovu porudžbinu.');
  return order;
}

async function photoForUpload(request, env, url, photoId) {
  const photo = await env.DB.prepare('SELECT * FROM app_photos WHERE id = ?').bind(photoId).first();
  if (!photo) fail(404, 'Fotografija ne postoji.');
  const order = await orderForUpload(request, env, url, photo.order_id);
  if (order.status !== 'slanje') fail(409, 'Porudžbina je već poslata.');
  if (photo.status === 'obrisano') fail(409, 'Fotografija je obrisana.');
  return photo;
}

async function uploadStart(env, photo) {
  if (photo.status === 'primljeno') return json({ status: 'primljeno', parts: [], hasThumb: true });
  let uploadId = photo.upload_id;
  if (!uploadId) {
    const mp = await env.PHOTOS.createMultipartUpload(photo.r2_key, {
      httpMetadata: { contentType: photo.mime },
      customMetadata: { originalName: encodeURIComponent(photo.original_name) }
    });
    uploadId = mp.uploadId;
    await env.DB.prepare('UPDATE app_photos SET upload_id = ? WHERE id = ?').bind(uploadId, photo.id).run();
  }
  const hasThumb = photo.thumb_key ? !!(await env.PHOTOS.head(photo.thumb_key)) : true;
  return json({ status: photo.status, parts: JSON.parse(photo.parts || '[]'), partSize: PART_SIZE, hasThumb });
}

async function uploadThumb(request, env, photo) {
  const buf = await request.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > 2 * 1024 * 1024) fail(400, 'Neispravna sličica.');
  await env.PHOTOS.put(photo.thumb_key, buf, { httpMetadata: { contentType: 'image/jpeg' } });
  return json({ ok: true });
}

async function uploadPart(request, env, photo, partNumber) {
  if (!photo.upload_id) fail(409, 'Slanje nije započeto.');
  const count = Math.max(1, Math.ceil(photo.size / PART_SIZE));
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > count) fail(400, 'Neispravan deo fajla.');
  const expected = partNumber < count ? PART_SIZE : photo.size - PART_SIZE * (count - 1);
  const buf = await request.arrayBuffer();
  if (buf.byteLength !== expected) fail(400, 'Deo fajla nije stigao ceo. Pokušajte ponovo.');
  const mp = env.PHOTOS.resumeMultipartUpload(photo.r2_key, photo.upload_id);
  const part = await mp.uploadPart(partNumber, buf);
  // delove jedne fotografije aplikacija šalje redom, pa ovde nema istovremenih upisa
  const fresh = await env.DB.prepare('SELECT parts FROM app_photos WHERE id = ?').bind(photo.id).first();
  const parts = JSON.parse(fresh.parts || '[]').filter((x) => x.partNumber !== partNumber);
  parts.push({ partNumber: part.partNumber, etag: part.etag });
  parts.sort((a, b) => a.partNumber - b.partNumber);
  await env.DB.prepare('UPDATE app_photos SET parts = ? WHERE id = ?').bind(JSON.stringify(parts), photo.id).run();
  return json({ ok: true, partNumber });
}

async function uploadComplete(env, photo, crc) {
  // CRC32 fotografije (računa ga aplikacija pri slanju) treba za brzo pravljenje ZIP-a
  if (crc && /^[0-9a-f]{8}$/.test(crc)) {
    await env.DB.prepare('INSERT INTO app_photo_extra (photo_id, crc32) VALUES (?, ?) ON CONFLICT(photo_id) DO UPDATE SET crc32 = excluded.crc32').bind(photo.id, crc).run();
  }
  if (photo.status === 'primljeno') return json({ ok: true, size: photo.size });
  const count = Math.max(1, Math.ceil(photo.size / PART_SIZE));
  const parts = JSON.parse(photo.parts || '[]');
  if (parts.length !== count) fail(409, 'Nisu stigli svi delovi fotografije.');
  const mp = env.PHOTOS.resumeMultipartUpload(photo.r2_key, photo.upload_id);
  try {
    await mp.complete(parts);
  } catch (e) {
    // ako je spajanje već uspelo u prethodnom pokušaju, fajl postoji
    const exists = await env.PHOTOS.head(photo.r2_key);
    if (!exists) throw e;
  }
  const head = await env.PHOTOS.head(photo.r2_key);
  if (!head || head.size !== photo.size) fail(500, 'Fotografija nije ispravno sačuvana. Pokušajte ponovo.');
  await env.DB.prepare("UPDATE app_photos SET status = 'primljeno', upload_id = NULL WHERE id = ?").bind(photo.id).run();
  return json({ ok: true, size: head.size });
}

/* ---------------- admin (samo prijavljeni) ---------------- */

async function adminApi(request, env, url, ctx) {
  const m = request.method;
  const p = url.pathname;
  let r;

  if (m === 'POST' && p === '/admin/api/login') return login(request, env);
  if (m === 'POST' && p === '/admin/api/logout') return json({ ok: true });

  // fotografije: <img> i preuzimanje ne mogu da pošalju zaglavlje, pa koriste kratko potpisan link
  if (m === 'GET' && (r = p.match(/^\/admin\/api\/photos\/(\d+)\/(file|thumb)$/))) {
    const id = Number(r[1]), kind = r[2];
    const exp = Number(url.searchParams.get('exp') || 0);
    const sig = url.searchParams.get('sig') || '';
    const signed = exp > Date.now() && /^[0-9a-f]{64}$/.test(sig) && (await safeEqual(sig, await sign(env, `photo.${id}.${kind}.${exp}`)));
    if (!signed) await requireAdmin(request, env);
    return servePhoto(env, ctx, id, kind, url.searchParams.get('dl') === '1');
  }

  // ZIP preuzimanje (potpisan link, jer ga otvara sam pregledač)
  if (m === 'GET' && p === '/admin/api/zip') {
    const order = Number(url.searchParams.get('order') || 0);
    const item = Number(url.searchParams.get('item') || 0);
    const group = url.searchParams.get('group') || '';
    const exp = Number(url.searchParams.get('exp') || 0);
    const sig = url.searchParams.get('sig') || '';
    const ok = exp > Date.now() && /^[0-9a-f]{64}$/.test(sig) && (await safeEqual(sig, await sign(env, `zip.${order}.${item}.${group}.${exp}`)));
    if (!ok) fail(403, 'Link za preuzimanje je istekao. Osvežite stranicu i pokušajte ponovo.');
    return zipDownload(env, ctx, order, item, group);
  }

  await requireAdmin(request, env);

  if (m === 'GET' && p === '/admin/api/me') return json({ ok: true });
  // obaveštenja na telefon
  if (m === 'GET' && p === '/admin/api/push/key') return json({ publicKey: env.VAPID_PUBLIC_KEY || '', ready: !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) });
  if (m === 'POST' && p === '/admin/api/push/subscribe') return pushSubscribe(request, env);
  if (m === 'POST' && p === '/admin/api/push/unsubscribe') return pushUnsubscribe(request, env);
  if (m === 'POST' && p === '/admin/api/push/test') {
    const n = await sendPushAll(env, { title: 'Probno obaveštenje', body: 'Obaveštenja za nove porudžbine rade.', id: 0 });
    return json({ ok: true, sent: n });
  }
  if (m === 'GET' && p === '/admin/api/poll') return poll(env);
  if (m === 'GET' && (r = p.match(/^\/admin\/api\/orders\/(\d+)\/zip-link$/))) return zipLink(env, Number(r[1]), url);
  if (m === 'GET' && p === '/admin/api/orders') return listOrders(env, url);
  if (m === 'GET' && (r = p.match(/^\/admin\/api\/orders\/(\d+)$/))) return orderDetail(env, Number(r[1]));
  if (m === 'PATCH' && (r = p.match(/^\/admin\/api\/orders\/(\d+)$/))) return setStatus(request, env, Number(r[1]));
  if (m === 'DELETE' && (r = p.match(/^\/admin\/api\/orders\/(\d+)\/photos$/))) return deletePhotos(env, Number(r[1]));
  if (m === 'DELETE' && (r = p.match(/^\/admin\/api\/orders\/(\d+)$/))) return deleteOrder(env, Number(r[1]));
  return json({ error: 'Nepostojeća adresa.' }, 404);
}

async function sign(env, data) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) fail(500, 'SESSION_SECRET nije podešen (najmanje 32 znaka).');
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

// prijava se šalje u zaglavlju "Authorization: Bearer <token>" (radi i sa GitHub Pages i sa Worker adrese)
async function requireAdmin(request, env) {
  const a = request.headers.get('Authorization') || '';
  const m = a.match(/^Bearer\s+([0-9]+)\.([0-9a-f]{64})$/);
  if (!m) fail(401, 'Potrebna je prijava.');
  if (Number(m[1]) < Date.now()) fail(401, 'Prijava je istekla. Prijavite se ponovo.');
  if (!(await safeEqual(m[2], await sign(env, 'admin.' + m[1])))) fail(401, 'Potrebna je prijava.');
}

async function login(request, env) {
  if (!env.ADMIN_PASSWORD) fail(500, 'ADMIN_PASSWORD nije podešen u Cloudflare-u.');
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) fail(500, 'SESSION_SECRET nije podešen u Cloudflare-u (najmanje 32 znaka).');
  const ip = request.headers.get('CF-Connecting-IP') || 'nepoznato';
  const since = Date.now() - 15 * 60 * 1000;
  const tries = await env.DB.prepare('SELECT COUNT(*) AS n FROM app_login_attempts WHERE ip = ? AND at > ?').bind(ip, since).first();
  if (tries.n >= 5) fail(429, 'Previše neuspešnih pokušaja. Pokušajte ponovo za 15 minuta.');
  const body = await readJson(request, 4096);
  const ok = await safeEqual(String(body && body.password || ''), env.ADMIN_PASSWORD);
  if (!ok) {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO app_login_attempts (ip, at) VALUES (?, ?)').bind(ip, Date.now()),
      env.DB.prepare('DELETE FROM app_login_attempts WHERE at < ?').bind(Date.now() - 24 * 3600 * 1000)
    ]);
    fail(401, 'Pogrešna lozinka.');
  }
  await env.DB.prepare('DELETE FROM app_login_attempts WHERE ip = ?').bind(ip).run();
  const exp = Date.now() + SESSION_DAYS * 24 * 3600 * 1000;
  const token = exp + '.' + (await sign(env, 'admin.' + exp));
  return json({ ok: true, token, expires: exp });
}

async function photoLinks(env, id) {
  const exp = Date.now() + PHOTO_LINK_HOURS * 3600 * 1000;
  const [t, f] = await Promise.all([sign(env, `photo.${id}.thumb.${exp}`), sign(env, `photo.${id}.file.${exp}`)]);
  return {
    thumbUrl: `/admin/api/photos/${id}/thumb?exp=${exp}&sig=${t}`,
    fileUrl: `/admin/api/photos/${id}/file?exp=${exp}&sig=${f}`,
    downloadUrl: `/admin/api/photos/${id}/file?exp=${exp}&sig=${f}&dl=1`
  };
}

async function listOrders(env, url) {
  const status = url.searchParams.get('status') || '';
  const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
  const page = Math.max(0, Number(url.searchParams.get('page') || 0) | 0);
  const where = ["o.status != 'slanje'"], binds = [];
  if (status && STATUSES.includes(status)) { where.push('o.status = ?'); binds.push(status); }
  if (q) { where.push('(o.customer_name LIKE ? OR o.phone LIKE ? OR o.order_no LIKE ?)'); binds.push('%' + q + '%', '%' + q + '%', '%' + q + '%'); }
  const sql = `SELECT o.id, o.order_no, o.created_at, o.customer_name, o.phone, o.status, o.total, o.photo_count, o.total_bytes, o.photos_deleted,
      (SELECT GROUP_CONCAT(i.title || CASE WHEN i.qty > 1 THEN ' ×' || i.qty ELSE '' END, ' · ') FROM app_order_items i WHERE i.order_id = o.id) AS products,
      (SELECT p.id FROM app_photos p WHERE p.order_id = o.id AND p.status = 'primljeno' ORDER BY p.id LIMIT 1) AS cover_id
    FROM app_orders o ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY o.created_at DESC, o.id DESC LIMIT 51 OFFSET ?`;
  const res = await env.DB.prepare(sql).bind(...binds, page * 50).all();
  const rows = (res.results || []).slice(0, 50);
  for (const o of rows) o.cover = o.cover_id ? (await photoLinks(env, o.cover_id)).thumbUrl : null;
  const counts = await env.DB.prepare("SELECT status, COUNT(*) AS n FROM app_orders WHERE status != 'slanje' GROUP BY status").all();
  const storage = await env.DB.prepare("SELECT COALESCE(SUM(size), 0) AS bytes FROM app_photos WHERE status = 'primljeno'").first();
  return json({ orders: rows, more: (res.results || []).length > 50, counts: counts.results || [], storageBytes: storage.bytes });
}

async function orderDetail(env, id) {
  const order = await env.DB.prepare('SELECT * FROM app_orders WHERE id = ?').bind(id).first();
  if (!order) fail(404, 'Porudžbina ne postoji.');
  delete order.upload_token_hash;
  const items = (await env.DB.prepare('SELECT * FROM app_order_items WHERE order_id = ? ORDER BY position').bind(id).all()).results || [];
  const photos = (await env.DB.prepare('SELECT p.id, p.item_id, p.group_label, p.position, p.original_name, p.mime, p.size, p.copies, p.status, x.downloaded_at FROM app_photos p LEFT JOIN app_photo_extra x ON x.photo_id = p.id WHERE p.order_id = ? ORDER BY p.item_id, p.position').bind(id).all()).results || [];
  const log = (await env.DB.prepare('SELECT from_status, to_status, at FROM app_status_log WHERE order_id = ? ORDER BY id').bind(id).all()).results || [];
  items.forEach((it) => { try { it.options = JSON.parse(it.options); } catch { it.options = []; } });
  for (const ph of photos) if (ph.status === 'primljeno') Object.assign(ph, await photoLinks(env, ph.id));
  return json({ order, items, photos, log });
}

async function setStatus(request, env, id) {
  const body = await readJson(request, 4096);
  const to = String(body && body.status || '');
  if (!STATUSES.includes(to) || to === 'slanje') fail(400, 'Nepoznat status.');
  const order = await env.DB.prepare('SELECT status FROM app_orders WHERE id = ?').bind(id).first();
  if (!order) fail(404, 'Porudžbina ne postoji.');
  if (order.status !== to) {
    const t = now();
    await env.DB.batch([
      env.DB.prepare('UPDATE app_orders SET status = ?, updated_at = ? WHERE id = ?').bind(to, t, id),
      env.DB.prepare('INSERT INTO app_status_log (order_id, from_status, to_status, at) VALUES (?, ?, ?, ?)').bind(id, order.status, to, t)
    ]);
  }
  return json({ ok: true, status: to });
}

async function deletePhotos(env, id) {
  const photos = (await env.DB.prepare("SELECT id, r2_key, thumb_key, upload_id FROM app_photos WHERE order_id = ? AND status != 'obrisano'").bind(id).all()).results || [];
  for (const ph of photos) {
    if (ph.upload_id) { try { await env.PHOTOS.resumeMultipartUpload(ph.r2_key, ph.upload_id).abort(); } catch {} }
  }
  const keys = photos.flatMap((ph) => [ph.r2_key, ph.thumb_key].filter(Boolean));
  for (let i = 0; i < keys.length; i += 500) await env.PHOTOS.delete(keys.slice(i, i + 500));
  await env.DB.batch([
    env.DB.prepare("UPDATE app_photos SET status = 'obrisano', upload_id = NULL WHERE order_id = ?").bind(id),
    env.DB.prepare('UPDATE app_orders SET photos_deleted = 1, updated_at = ? WHERE id = ?').bind(now(), id)
  ]);
  return json({ ok: true, deleted: photos.length });
}

async function servePhoto(env, ctx, id, kind, download) {
  const ph = await env.DB.prepare('SELECT * FROM app_photos WHERE id = ?').bind(id).first();
  if (!ph || ph.status !== 'primljeno') fail(404, 'Fotografija nije dostupna.');
  let obj = kind === 'thumb' && ph.thumb_key ? await env.PHOTOS.get(ph.thumb_key) : null;
  if (!obj) { obj = await env.PHOTOS.get(ph.r2_key); kind = 'file'; }
  if (!obj) fail(404, 'Fotografija nije pronađena u skladištu.');
  const name = ph.original_name.replace(/[\r\n"]/g, '');
  const headers = {
    'Content-Type': kind === 'thumb' ? 'image/jpeg' : ph.mime,
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${slug(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    'Content-Length': String(obj.size)
  };
  if (download && kind === 'file') {
    const job = markDownloaded(env, ph.order_id, [ph.id]);
    if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
  }
  return new Response(obj.body, { headers });
}

/* ---------------- automatski statusi ---------------- */

// Preuzimanje fotografija: Nova -> U obradi; kad su preuzete sve fotografije -> Završeno
async function markDownloaded(env, orderId, photoIds) {
  const t = now();
  const stmts = photoIds.map((pid) => env.DB.prepare(
    'INSERT INTO app_photo_extra (photo_id, downloaded_at) VALUES (?, ?) ON CONFLICT(photo_id) DO UPDATE SET downloaded_at = COALESCE(downloaded_at, excluded.downloaded_at)'
  ).bind(pid, t));
  for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
  const order = await env.DB.prepare('SELECT status FROM app_orders WHERE id = ?').bind(orderId).first();
  if (!order || order.status === 'slanje' || order.status === 'zavrseno' || order.status === 'otkazano') return;
  const left = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM app_photos p LEFT JOIN app_photo_extra x ON x.photo_id = p.id WHERE p.order_id = ? AND p.status = 'primljeno' AND x.downloaded_at IS NULL"
  ).bind(orderId).first();
  const to = left.n === 0 ? 'zavrseno' : 'u_obradi';
  if (to === order.status) return;
  await env.DB.batch([
    env.DB.prepare('UPDATE app_orders SET status = ?, updated_at = ? WHERE id = ? AND status = ?').bind(to, t, orderId, order.status),
    env.DB.prepare('INSERT INTO app_status_log (order_id, from_status, to_status, at) VALUES (?, ?, ?, ?)').bind(orderId, order.status, to, t)
  ]);
}

// Admin proverava nove porudžbine (za zvuk)
async function poll(env) {
  const r = await env.DB.prepare("SELECT id, order_no, customer_name FROM app_orders WHERE status != 'slanje' ORDER BY id DESC LIMIT 30").all();
  const c = await env.DB.prepare("SELECT COUNT(*) AS n FROM app_orders WHERE status = 'nova'").first();
  return json({ latest: r.results || [], nova: c.n });
}

/* ---------------- ZIP preuzimanje ---------------- */

function cleanName(s) {
  return String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'fotografije';
}
function itemShortName(it) {
  const m = String(it.title).match(/„(.+)“/);
  if (it.kind === 'package') return m ? m[1] : it.title;
  let opts = [];
  try { opts = JSON.parse(it.options || '[]'); } catch {}
  const vals = opts.map((o) => String(o).split(': ').pop());
  return [it.title].concat(vals).join(' ');
}

async function zipLink(env, orderId, url) {
  const item = Number(url.searchParams.get('item') || 0);
  const group = url.searchParams.get('group') || '';
  const exp = Date.now() + 2 * 3600 * 1000;
  const sig = await sign(env, `zip.${orderId}.${item}.${group}.${exp}`);
  const q = new URLSearchParams({ order: String(orderId), item: String(item), group, exp: String(exp), sig });
  return json({ url: '/admin/api/zip?' + q.toString() });
}

let CRC_TABLE = null;
function crc32(buf, crc = 0) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_TABLE[n] = c >>> 0; }
  }
  const b = new Uint8Array(buf);
  let c = (crc ^ 0xFFFFFFFF) >>> 0;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

async function zipDownload(env, ctx, orderId, itemId, group) {
  const order = await env.DB.prepare('SELECT id, order_no, customer_name, created_at FROM app_orders WHERE id = ?').bind(orderId).first();
  if (!order) fail(404, 'Porudžbina ne postoji.');
  const items = (await env.DB.prepare('SELECT id, position, kind, title, options FROM app_order_items WHERE order_id = ? ORDER BY position').bind(orderId).all()).results || [];
  const photos = (await env.DB.prepare(
    "SELECT p.id, p.item_id, p.group_label, p.position, p.original_name, p.size, p.copies, p.r2_key, x.crc32 FROM app_photos p LEFT JOIN app_photo_extra x ON x.photo_id = p.id WHERE p.order_id = ? AND p.status = 'primljeno' ORDER BY p.item_id, p.position"
  ).bind(orderId).all()).results || [];

  const item = itemId ? items.find((i) => i.id === itemId) : null;
  if (itemId && !item) fail(404, 'Stavka ne postoji.');
  let list = photos.filter((ph) => (!item || ph.item_id === item.id) && (!group || ph.group_label === group));
  if (!list.length) fail(404, 'Nema fotografija za preuzimanje.');

  // ime ZIP-a: kupac + proizvod / paket (+ deo paketa)
  const customer = cleanName(order.customer_name);
  let zipName;
  if (item && group && item.kind === 'package') zipName = `${customer} - ${itemShortName(item)} - ${group}`;
  else if (item) zipName = `${customer} - ${itemShortName(item)}`;
  else zipName = `${customer} - porudžbina ${order.order_no}`;
  zipName = cleanName(zipName) + '.zip';

  // putanje u ZIP-u: folder po delu paketa / stavci; broj kopija u imenu fajla
  const used = new Set();
  const entries = list.map((ph) => {
    const it = items.find((i) => i.id === ph.item_id);
    let folder = '';
    if (!item) folder = cleanName(`${String(it.position).padStart(2, '0')} ${itemShortName(it)}`) + '/' + (it.kind === 'package' ? cleanName(ph.group_label) + '/' : '');
    else if (!group && it.kind === 'package') folder = cleanName(ph.group_label) + '/';
    let base = cleanName(ph.original_name);
    if (ph.copies > 1) base = `${ph.copies}x - ${base}`;
    let path = folder + base, n = 2;
    while (used.has(path.toLowerCase())) { const dot = base.lastIndexOf('.'); path = folder + (dot > 0 ? `${base.slice(0, dot)} (${n})${base.slice(dot)}` : `${base} (${n})`); n++; }
    used.add(path.toLowerCase());
    return { id: ph.id, path, size: ph.size, key: ph.r2_key, crc: ph.crc32 ? parseInt(ph.crc32, 16) >>> 0 : null };
  });

  // fotografije bez sačuvanog CRC-a (starije porudžbine): izračunaj jednom i sačuvaj
  for (const e of entries) {
    if (e.crc !== null) continue;
    const obj = await env.PHOTOS.get(e.key);
    if (!obj) fail(404, 'Fotografija nije pronađena u skladištu.');
    e.crc = crc32(await obj.arrayBuffer());
    await env.DB.prepare('INSERT INTO app_photo_extra (photo_id, crc32) VALUES (?, ?) ON CONFLICT(photo_id) DO UPDATE SET crc32 = excluded.crc32').bind(e.id, e.crc.toString(16).padStart(8, '0')).run();
  }

  const zip = buildZipPlan(entries, env.ZIP_FORCE64 === '1');
  const { readable, writable } = new FixedLengthStream(zip.total);
  const pump = (async () => {
    let writer = writable.getWriter();
    try {
      for (let i = 0; i < entries.length; i++) {
        await writer.write(zip.local[i]);
        const obj = await env.PHOTOS.get(entries[i].key);
        if (!obj || obj.size !== entries[i].size) throw new Error('missing ' + entries[i].key);
        writer.releaseLock();
        await obj.body.pipeTo(writable, { preventClose: true });
        writer = writable.getWriter();
      }
      await writer.write(zip.tail);
      await writer.close();
      await markDownloaded(env, orderId, entries.map((e) => e.id));
    } catch (e) {
      console.error('zip', e && e.stack || e);
      try { await writer.abort(e); } catch {}
    }
  })();
  ctx.waitUntil(pump);
  const ascii = zipName.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'dj').replace(/Đ/g, 'Dj').replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
  return new Response(readable, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Length': String(zip.total),
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(zipName)}`,
      'Cache-Control': 'no-store'
    }
  });
}

// Plan ZIP arhive bez sažimanja (store); ZIP64 se uključuje automatski za velike arhive
function buildZipPlan(entries, force64) {
  const d = new Date();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const MAX32 = 0xFFFFFFFF;
  const local = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.path);
    const big = force64 || e.size >= MAX32 || offset >= MAX32;
    const lh = new DataView(new ArrayBuffer(30 + name.length + (big ? 20 : 0)));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(4, big ? 45 : 20, true);
    lh.setUint16(6, 0x0800, true);
    lh.setUint16(8, 0, true);
    lh.setUint16(10, dosTime, true);
    lh.setUint16(12, dosDate, true);
    lh.setUint32(14, e.crc, true);
    lh.setUint32(18, big ? MAX32 : e.size, true);
    lh.setUint32(22, big ? MAX32 : e.size, true);
    lh.setUint16(26, name.length, true);
    lh.setUint16(28, big ? 20 : 0, true);
    new Uint8Array(lh.buffer).set(name, 30);
    if (big) {
      const x = 30 + name.length;
      lh.setUint16(x, 0x0001, true); lh.setUint16(x + 2, 16, true);
      lh.setBigUint64(x + 4, BigInt(e.size), true); lh.setBigUint64(x + 12, BigInt(e.size), true);
    }
    local.push(new Uint8Array(lh.buffer));

    const extraLen = big ? 4 + 24 : 0;
    const ch = new DataView(new ArrayBuffer(46 + name.length + extraLen));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 45, true);
    ch.setUint16(6, big ? 45 : 20, true);
    ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, 0, true);
    ch.setUint16(12, dosTime, true);
    ch.setUint16(14, dosDate, true);
    ch.setUint32(16, e.crc, true);
    ch.setUint32(20, big ? MAX32 : e.size, true);
    ch.setUint32(24, big ? MAX32 : e.size, true);
    ch.setUint16(28, name.length, true);
    ch.setUint16(30, extraLen, true);
    ch.setUint32(42, big ? MAX32 : offset, true);
    new Uint8Array(ch.buffer).set(name, 46);
    if (big) {
      const x = 46 + name.length;
      ch.setUint16(x, 0x0001, true); ch.setUint16(x + 2, 24, true);
      ch.setBigUint64(x + 4, BigInt(e.size), true); ch.setBigUint64(x + 12, BigInt(e.size), true); ch.setBigUint64(x + 20, BigInt(offset), true);
    }
    central.push(new Uint8Array(ch.buffer));
    offset += local[local.length - 1].length + e.size;
  }
  const cdOffset = offset;
  const cdSize = central.reduce((a, c) => a + c.length, 0);
  const need64 = force64 || cdOffset >= MAX32 || cdSize >= MAX32 || entries.length >= 0xFFFF || local.some((l) => l.length > 30 && new DataView(l.buffer).getUint32(18, true) === MAX32);
  const parts = central.slice();
  if (need64) {
    const z = new DataView(new ArrayBuffer(56 + 20));
    z.setUint32(0, 0x06064b50, true);
    z.setBigUint64(4, 44n, true);
    z.setUint16(12, 45, true); z.setUint16(14, 45, true);
    z.setUint32(16, 0, true); z.setUint32(20, 0, true);
    z.setBigUint64(24, BigInt(entries.length), true); z.setBigUint64(32, BigInt(entries.length), true);
    z.setBigUint64(40, BigInt(cdSize), true); z.setBigUint64(48, BigInt(cdOffset), true);
    z.setUint32(56, 0x07064b50, true); z.setUint32(60, 0, true);
    z.setBigUint64(64, BigInt(cdOffset + cdSize), true); z.setUint32(72, 1, true);
    parts.push(new Uint8Array(z.buffer));
  }
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, need64 ? 0xFFFF : entries.length, true);
  eocd.setUint16(10, need64 ? 0xFFFF : entries.length, true);
  eocd.setUint32(12, need64 ? MAX32 : cdSize, true);
  eocd.setUint32(16, need64 ? MAX32 : cdOffset, true);
  parts.push(new Uint8Array(eocd.buffer));
  const tailLen = parts.reduce((a, p) => a + p.length, 0);
  const tail = new Uint8Array(tailLen);
  let k = 0; for (const p of parts) { tail.set(p, k); k += p.length; }
  return { local, tail, total: cdOffset + tailLen };
}

// Brisanje cele porudžbine: fotografije iz R2 i svi zapisi iz D1
async function deleteOrder(env, id) {
  const order = await env.DB.prepare('SELECT id FROM app_orders WHERE id = ?').bind(id).first();
  if (!order) fail(404, 'Porudžbina ne postoji.');
  await deletePhotos(env, id);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM app_photo_extra WHERE photo_id IN (SELECT id FROM app_photos WHERE order_id = ?)').bind(id),
    env.DB.prepare('DELETE FROM app_photos WHERE order_id = ?').bind(id),
    env.DB.prepare('DELETE FROM app_order_items WHERE order_id = ?').bind(id),
    env.DB.prepare('DELETE FROM app_status_log WHERE order_id = ?').bind(id),
    env.DB.prepare('DELETE FROM app_orders WHERE id = ?').bind(id)
  ]);
  return json({ ok: true });
}


/* ---------------- obaveštenja na telefon (Web Push, VAPID + aes128gcm) ---------------- */
// Potrebno u Cloudflare-u: VAPID_PUBLIC_KEY (wrangler.toml) i tajna VAPID_PRIVATE_KEY.

async function pushSubscribe(request, env) {
  const b = await readJson(request, 8 * 1024);
  const endpoint = str(b && b.endpoint, 1000);
  const p256dh = str(b && b.keys && b.keys.p256dh, 200);
  const auth = str(b && b.keys && b.keys.auth, 100);
  if (!/^https?:\/\//.test(endpoint) || !p256dh || !auth) fail(400, 'Neispravna prijava za obaveštenja.');
  await env.DB.prepare('INSERT INTO app_push_subs (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth')
    .bind(endpoint, p256dh, auth, now()).run();
  return json({ ok: true });
}

async function pushUnsubscribe(request, env) {
  const b = await readJson(request, 8 * 1024);
  await env.DB.prepare('DELETE FROM app_push_subs WHERE endpoint = ?').bind(str(b && b.endpoint, 1000)).run();
  return json({ ok: true });
}

async function notifyNewOrder(env, orderId) {
  const o = await env.DB.prepare('SELECT id, order_no, customer_name, total, photo_count FROM app_orders WHERE id = ?').bind(orderId).first();
  if (!o) return 0;
  const money = Number(o.total || 0).toLocaleString('sr-RS') + ' RSD';
  return sendPushAll(env, {
    title: 'Nova porudžbina – ' + o.customer_name,
    body: money + ' · ' + o.photo_count + ' fot. · ' + o.order_no,
    id: o.id
  });
}

async function sendPushAll(env, payload) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return 0;
  const subs = (await env.DB.prepare('SELECT id, endpoint, p256dh, auth FROM app_push_subs').all()).results || [];
  let sent = 0;
  await Promise.all(subs.map(async (sub) => {
    try {
      const res = await sendPush(env, sub, JSON.stringify(payload));
      if (res.status === 404 || res.status === 410) await env.DB.prepare('DELETE FROM app_push_subs WHERE id = ?').bind(sub.id).run();
      else if (res.ok) sent++;
      else console.log('push', res.status, await res.text().catch(() => ''));
    } catch (e) { console.log('push greška', e && e.message); }
  }));
  return sent;
}

const b64u = {
  enc(buf) { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
  dec(str) { str = String(str).replace(/-/g, '+').replace(/_/g, '/'); while (str.length % 4) str += '='; const b = atob(str); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
};
function concat(...parts) { const n = parts.reduce((a, p) => a + p.length, 0); const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; }
const enc8 = (t) => new TextEncoder().encode(t);

async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

let vapidKeyCache = null;
async function vapidKey(env) {
  if (vapidKeyCache && vapidKeyCache.pub === env.VAPID_PUBLIC_KEY) return vapidKeyCache.key;
  const pub = b64u.dec(env.VAPID_PUBLIC_KEY);
  const jwk = { kty: 'EC', crv: 'P-256', d: String(env.VAPID_PRIVATE_KEY).trim(), x: b64u.enc(pub.slice(1, 33)), y: b64u.enc(pub.slice(33, 65)), ext: true };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  vapidKeyCache = { pub: env.VAPID_PUBLIC_KEY, key };
  return key;
}

async function vapidJwt(env, endpoint) {
  const aud = new URL(endpoint).origin;
  const head = b64u.enc(enc8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u.enc(enc8(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT || 'https://ivanamedjesi.com' })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await vapidKey(env), enc8(head + '.' + body));
  return head + '.' + body + '.' + b64u.enc(sig);
}

async function sendPush(env, sub, text) {
  const uaPublic = b64u.dec(sub.p256dh);
  const authSecret = b64u.dec(sub.auth);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc8('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc8('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(enc8(text), new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  const bodyBytes = concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
  return fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      'Authorization': 'vapid t=' + (await vapidJwt(env, sub.endpoint)) + ', k=' + env.VAPID_PUBLIC_KEY,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'TTL': '86400',
      'Urgency': 'high'
    },
    body: bodyBytes
  });
}
