// Cloudflare Worker: aplikacija (statički fajlovi iz /public), javni API za porudžbine
// i admin panel zaštićen lozinkom.
//
// Potrebna podešavanja (vidi README):
//   D1  binding  DB      -> baza "orders"
//   R2  binding  PHOTOS  -> privatni bucket za fotografije
//   tajne: ADMIN_PASSWORD, SESSION_SECRET

import { PRODUCTS, PACKAGES } from './catalog.js';
import ADMIN_HTML from './admin.html';

const MAX_FILE = 50 * 1024 * 1024;     // 50 MB po fotografiji
const PART_SIZE = 8 * 1024 * 1024;     // delovi od 8 MB
const MAX_PHOTOS = 600;                // po porudžbini
const MAX_ITEMS = 60;
const SESSION_DAYS = 7;
const COOKIE = 'im_admin';
const STATUSES = ['slanje', 'nova', 'u_obradi', 'spremno', 'zavrseno', 'otkazano'];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path.startsWith('/api/')) return await publicApi(request, env, url);
      if (path === '/admin' || path === '/admin/') return html(ADMIN_HTML);
      if (path.startsWith('/admin/api/')) return await adminApi(request, env, url);
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response('Not found', { status: 404 });
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Greška na serveru. Pokušajte ponovo.' }, 500);
    }
  }
};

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
function html(body) {
  return new Response(body, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow'
    }
  });
}
const now = () => new Date().toISOString();
const enc = new TextEncoder();

function hex(buf) { return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join(''); }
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
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'dj').replace(/Đ/g, 'Dj')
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

async function publicApi(request, env, url) {
  const m = request.method;
  const p = url.pathname;
  let r;

  if (m === 'POST' && p === '/api/orders') return createOrder(request, env);

  if ((r = p.match(/^\/api\/uploads\/(\d+)\/(start|thumb|complete)$/)) || (r = p.match(/^\/api\/uploads\/(\d+)\/(part)\/(\d+)$/))) {
    const photo = await photoForUpload(request, env, Number(r[1]));
    if (r[2] === 'start' && m === 'POST') return uploadStart(env, photo);
    if (r[2] === 'thumb' && m === 'PUT') return uploadThumb(request, env, photo);
    if (r[2] === 'part' && m === 'PUT') return uploadPart(request, env, photo, Number(r[3]));
    if (r[2] === 'complete' && m === 'POST') return uploadComplete(env, photo);
  }

  if (m === 'POST' && (r = p.match(/^\/api\/orders\/(\d+)\/finalize$/))) {
    const order = await orderForUpload(request, env, Number(r[1]));
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM app_photos WHERE order_id = ? AND status != 'primljeno'").bind(order.id).first();
    if (left.n > 0) fail(409, 'Nisu sve fotografije poslate. Pritisnite „Nastavi slanje“.');
    if (order.status === 'slanje') {
      const t = now();
      await env.DB.batch([
        env.DB.prepare("UPDATE app_orders SET status = 'nova', updated_at = ? WHERE id = ?").bind(t, order.id),
        env.DB.prepare('INSERT INTO app_status_log (order_id, from_status, to_status, at) VALUES (?, ?, ?, ?)').bind(order.id, 'slanje', 'nova', t)
      ]);
    }
    return json({ ok: true, orderNo: order.order_no });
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

  const lines = [];
  let total = 0, photoCount = 0, totalBytes = 0;

  const checkPhoto = (ph) => {
    const size = int(ph && ph.size, 1, MAX_FILE);
    const mime = str(ph.type, 100) || 'image/jpeg';
    if (!/^image\//.test(mime)) fail(400, 'Dozvoljene su samo fotografije.');
    photoCount++;
    totalBytes += size;
    if (photoCount > MAX_PHOTOS) fail(400, 'Previše fotografija u jednoj porudžbini.');
    return {
      name: str(ph.name, 200) || 'fotografija.jpg',
      size, mime,
      copies: int(ph.copies || 1, 1, 999)
    };
  };

  for (const it of items) {
    const qty = int(it.qty, 1, 999);

    if (it.kind === 'product') {
      const pr = PRODUCTS[it.productId];
      if (!pr) fail(400, 'Nepostojeći proizvod.');

      const o1 = pr.o1.length ? int(it.o1 || 0, 0, pr.o1.length - 1) : 0;
      const o2 = pr.o2.length ? int(it.o2 || 0, 0, pr.o2.length - 1) : 0;
      const unit = pr.prices[o1] ?? pr.prices[0];
      const options = [];

      if (pr.o1.length) options.push(pr.o1Label + ': ' + pr.o1[o1]);
      if (pr.o2.length) options.push(pr.o2Label + ': ' + pr.o2[o2]);

      const photos = (Array.isArray(it.photos) ? it.photos : []).map(checkPhoto);
      lines.push({
        kind: 'product', ref: it.productId, title: pr.name,
        options, qty, unit,
        groups: [{ label: pr.name, photos }]
      });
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

        return {
          label,
          photos: (Array.isArray(s.photos) ? s.photos : []).map(checkPhoto)
        };
      });

      lines.push({
        kind: 'package', ref: String(idx),
        title: 'Novogodišnji paket „' + pk.name + '“',
        options, qty, unit: pk.price, groups
      });
      total += pk.price * qty;

    } else {
      fail(400, 'Neispravna stavka porudžbine.');
    }
  }

  const token = randomHex(32);
  const t = now();

  const ins = await env.DB.prepare(
    'INSERT INTO app_orders (created_at, updated_at, customer_name, phone, note, status, total, photo_count, total_bytes, upload_token_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id'
  ).bind(
    t, t, name, phone, note, 'slanje',
    total, photoCount, totalBytes, await sha256hex(token)
  ).first();

  const orderId = ins.id;
  const orderNo = 'IM-' + t.slice(0, 4) + '-' + String(orderId).padStart(4, '0');

  const stmts = [
    env.DB.prepare('UPDATE app_orders SET order_no = ? WHERE id = ?')
      .bind(orderNo, orderId),
    env.DB.prepare('INSERT INTO app_status_log (order_id, from_status, to_status, at) VALUES (?, ?, ?, ?)')
      .bind(orderId, null, 'slanje', t)
  ];

  const photoIds = [];

  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];

    stmts.push(
      env.DB.prepare(
        'INSERT INTO app_order_items (order_id, position, kind, ref, title, options, qty, unit_price, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id'
      ).bind(
        orderId, i + 1, L.kind, L.ref, L.title,
        JSON.stringify(L.options), L.qty, L.unit, L.unit * L.qty
      )
    );
  }

  const itemResults = await env.DB.batch(stmts);
  const photoStmts = [];
  const photoInfo = [];

  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    const itemId = itemResults[i + 2].results[0].id;
    const folder = `orders/${orderNo}/${String(i + 1).padStart(2, '0')}-${slug(L.title)}`;
    let pos = 0;

    for (const g of L.groups) {
      for (const ph of g.photos) {
        pos++;
        photoStmts.push(
          env.DB.prepare(
            'INSERT INTO app_photos (order_id, item_id, group_label, position, original_name, mime, size, copies, r2_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id'
          ).bind(
            orderId, itemId, g.label, pos,
            ph.name, ph.mime, ph.size, ph.copies,
            folder + '/' + slug(g.label), t
          )
        );
        photoInfo.push(ph);
      }
    }
  }

  for (let k = 0; k < photoStmts.length; k += 50) {
    const res = await env.DB.batch(photoStmts.slice(k, k + 50));
    const fixes = [];

    res.forEach((r, j) => {
      const index = k + j;
      const id = r.results[0].id;
      const ph = photoInfo[index];

      photoIds.push(id);
      fixes.push(
        env.DB.prepare(
          "UPDATE app_photos SET r2_key = r2_key || '/' || ? || '-' || ?, thumb_key = 'thumbs/' || ? || '.jpg' WHERE id = ?"
        ).bind(id, slug(ph.name), id, id)
      );
    });

    if (fixes.length) await env.DB.batch(fixes);
  }

  return json({ orderId, orderNo, token, photoIds, partSize: PART_SIZE }, 201);
}

  for (const it of items) {
    const qty = int(it.qty, 1, 999);
    if (it.kind === 'product') {
      const pr = PRODUCTS[it.productId];
      if (!pr) fail(400, 'Nepostojeći proizvod.');
      const o1 = pr.o1.length ? int(it.o1 || 0, 0, pr.o1.length - 1) : 0;
      const o2 = pr.o2.length ? int(it.o2 || 0, 0, pr.o2.length - 1) : 0;
      const unit = pr.prices[o1] ?? pr.prices[0];
      const options = [];
      if (pr.o1.length) options.push(pr.o1Label + ': ' + pr.o1[o1]);
      if (pr.o2.length) options.push(pr.o2Label + ': ' + pr.o2[o2]);
      const photos = (Array.isArray(it.photos) ? it.photos : []).map(checkPhoto);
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
        return { label, photos: (Array.isArray(s.photos) ? s.photos : []).map(checkPhoto) };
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
  await env.DB.prepare('UPDATE app_orders SET order_no = ? WHERE id = ?').bind(orderNo, orderId).run();
  await env.DB.prepare('INSERT INTO app_status_log (order_id, from_status, to_status, at) VALUES (?, ?, ?, ?)').bind(orderId, null, 'slanje', t).run();

  const photoIds = [];
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    const item = await env.DB.prepare(
      'INSERT INTO app_order_items (order_id, position, kind, ref, title, options, qty, unit_price, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id'
    ).bind(orderId, i + 1, L.kind, L.ref, L.title, JSON.stringify(L.options), L.qty, L.unit, L.unit * L.qty).first();
    const folder = `orders/${orderNo}/${String(i + 1).padStart(2, '0')}-${slug(L.title)}`;
    let pos = 0;
    const stmts = [];
    const pending = [];
    for (const g of L.groups) {
      for (const ph of g.photos) {
        pos++;
        pending.push(ph);
        stmts.push(env.DB.prepare(
          'INSERT INTO app_photos (order_id, item_id, group_label, position, original_name, mime, size, copies, r2_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id'
        ).bind(orderId, item.id, g.label, pos, ph.name, ph.mime, ph.size, ph.copies, folder + '/' + slug(g.label), t));
      }
    }
    // D1 batch: najviše po 50 upita odjednom
    for (let k = 0; k < stmts.length; k += 50) {
      const res = await env.DB.batch(stmts.slice(k, k + 50));
      const fix = [];
      res.forEach((r) => {
        const id = r.results[0].id;
        photoIds.push(id);
        fix.push(env.DB.prepare("UPDATE app_photos SET r2_key = r2_key || '/' || ? || '-' || ?, thumb_key = 'thumbs/' || ? || '.jpg' WHERE id = ?")
          .bind(id, slug(pending.shift().name), id, id));
      });
      if (fix.length) await env.DB.batch(fix);
    }
  }

  return json({ orderId, orderNo, token, photoIds, partSize: PART_SIZE }, 201);
}

async function orderForUpload(request, env, orderId) {
  const token = request.headers.get('X-Upload-Token') || '';
  if (!/^[0-9a-f]{64}$/.test(token)) fail(401, 'Nedostaje dozvola za slanje.');
  const order = await env.DB.prepare('SELECT * FROM app_orders WHERE id = ?').bind(orderId).first();
  if (!order || !(await safeEqual(order.upload_token_hash, await sha256hex(token)))) fail(403, 'Nemate dozvolu za ovu porudžbinu.');
  return order;
}

async function photoForUpload(request, env, photoId) {
  const photo = await env.DB.prepare('SELECT * FROM app_photos WHERE id = ?').bind(photoId).first();
  if (!photo) fail(404, 'Fotografija ne postoji.');
  const order = await orderForUpload(request, env, photo.order_id);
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
  // ponovo pročitaj delove (zbog ponovljenih pokušaja) i upiši novi
  const fresh = await env.DB.prepare('SELECT parts FROM app_photos WHERE id = ?').bind(photo.id).first();
  const parts = JSON.parse(fresh.parts || '[]').filter((x) => x.partNumber !== partNumber);
  parts.push({ partNumber: part.partNumber, etag: part.etag });
  parts.sort((a, b) => a.partNumber - b.partNumber);
  await env.DB.prepare('UPDATE app_photos SET parts = ? WHERE id = ?').bind(JSON.stringify(parts), photo.id).run();
  return json({ ok: true, partNumber });
}

async function uploadComplete(env, photo) {
  if (photo.status === 'primljeno') return json({ ok: true });
  const count = Math.max(1, Math.ceil(photo.size / PART_SIZE));
  const parts = JSON.parse(photo.parts || '[]');
  if (parts.length !== count) fail(409, 'Nisu stigli svi delovi fotografije.');
  const mp = env.PHOTOS.resumeMultipartUpload(photo.r2_key, photo.upload_id);
  await mp.complete(parts);
  const head = await env.PHOTOS.head(photo.r2_key);
  if (!head || head.size !== photo.size) fail(500, 'Fotografija nije ispravno sačuvana. Pokušajte ponovo.');
  await env.DB.prepare("UPDATE app_photos SET status = 'primljeno', upload_id = NULL WHERE id = ?").bind(photo.id).run();
  return json({ ok: true });
}

/* ---------------- admin (samo prijavljeni) ---------------- */

async function adminApi(request, env, url) {
  const m = request.method;
  const p = url.pathname;
  let r;

  if (m === 'POST' && p === '/admin/api/login') return login(request, env);
  if (m === 'POST' && p === '/admin/api/logout') return json({ ok: true }, 200, { 'Set-Cookie': cookie('', 0) });

  await requireAdmin(request, env);
  // zaštita od lažnih zahteva sa drugih sajtova za sve izmene
  if (m !== 'GET' && request.headers.get('X-Requested-With') !== 'admin') fail(403, 'Zabranjeno.');

  if (m === 'GET' && p === '/admin/api/me') return json({ ok: true });
  if (m === 'GET' && p === '/admin/api/orders') return listOrders(env, url);
  if (m === 'GET' && (r = p.match(/^\/admin\/api\/orders\/(\d+)$/))) return orderDetail(env, Number(r[1]));
  if (m === 'PATCH' && (r = p.match(/^\/admin\/api\/orders\/(\d+)$/))) return setStatus(request, env, Number(r[1]));
  if (m === 'DELETE' && (r = p.match(/^\/admin\/api\/orders\/(\d+)\/photos$/))) return deletePhotos(env, Number(r[1]));
  if (m === 'GET' && (r = p.match(/^\/admin\/api\/photos\/(\d+)\/(file|thumb)$/))) return servePhoto(env, Number(r[1]), r[2], url.searchParams.get('dl') === '1');
  return json({ error: 'Nepostojeća adresa.' }, 404);
}

function cookie(value, maxAge) {
  return `${COOKIE}=${value}; Path=/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}
async function sign(env, data) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) fail(500, 'SESSION_SECRET nije podešen (najmanje 32 znaka).');
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
async function requireAdmin(request, env) {
  const c = request.headers.get('Cookie') || '';
  const m = c.match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([0-9]+)\\.([0-9a-f]{64})'));
  if (!m) fail(401, 'Potrebna je prijava.');
  if (Number(m[1]) < Date.now()) fail(401, 'Prijava je istekla.');
  if (!(await safeEqual(m[2], await sign(env, 'admin.' + m[1])))) fail(401, 'Potrebna je prijava.');
}
async function login(request, env) {
  if (!env.ADMIN_PASSWORD) fail(500, 'ADMIN_PASSWORD nije podešen.');
  const ip = request.headers.get('CF-Connecting-IP') || 'nepoznato';
  const since = Date.now() - 15 * 60 * 1000;
  const tries = await env.DB.prepare('SELECT COUNT(*) AS n FROM app_login_attempts WHERE ip = ? AND at > ?').bind(ip, since).first();
  if (tries.n >= 5) fail(429, 'Previše neuspešnih pokušaja. Pokušajte ponovo za 15 minuta.');
  const body = await readJson(request, 4096);
  const ok = await safeEqual(String(body && body.password || ''), env.ADMIN_PASSWORD);
  if (!ok) {
    await env.DB.prepare('INSERT INTO app_login_attempts (ip, at) VALUES (?, ?)').bind(ip, Date.now()).run();
    await env.DB.prepare('DELETE FROM app_login_attempts WHERE at < ?').bind(Date.now() - 24 * 3600 * 1000).run();
    fail(401, 'Pogrešna lozinka.');
  }
  await env.DB.prepare('DELETE FROM app_login_attempts WHERE ip = ?').bind(ip).run();
  const exp = Date.now() + SESSION_DAYS * 24 * 3600 * 1000;
  const token = exp + '.' + (await sign(env, 'admin.' + exp));
  return json({ ok: true }, 200, { 'Set-Cookie': cookie(token, SESSION_DAYS * 24 * 3600) });
}

async function listOrders(env, url) {
  const status = url.searchParams.get('status') || '';
  const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
  const page = Math.max(0, Number(url.searchParams.get('page') || 0) | 0);
  const where = [], binds = [];
  if (status && STATUSES.includes(status)) { where.push('o.status = ?'); binds.push(status); }
  if (q) { where.push('(o.customer_name LIKE ? OR o.phone LIKE ? OR o.order_no LIKE ?)'); binds.push('%' + q + '%', '%' + q + '%', '%' + q + '%'); }
  const sql = `SELECT o.id, o.order_no, o.created_at, o.customer_name, o.phone, o.status, o.total, o.photo_count, o.total_bytes, o.photos_deleted,
      (SELECT GROUP_CONCAT(i.title || CASE WHEN i.qty > 1 THEN ' ×' || i.qty ELSE '' END, ' · ') FROM app_order_items i WHERE i.order_id = o.id) AS products,
      (SELECT p.id FROM app_photos p WHERE p.order_id = o.id AND p.status = 'primljeno' ORDER BY p.id LIMIT 1) AS cover_id
    FROM app_orders o ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY o.created_at DESC, o.id DESC LIMIT 51 OFFSET ?`;
  const res = await env.DB.prepare(sql).bind(...binds, page * 50).all();
  const rows = res.results || [];
  const counts = await env.DB.prepare('SELECT status, COUNT(*) AS n FROM app_orders GROUP BY status').all();
  const storage = await env.DB.prepare("SELECT COALESCE(SUM(size), 0) AS bytes FROM app_photos WHERE status = 'primljeno'").first();
  return json({ orders: rows.slice(0, 50), more: rows.length > 50, counts: counts.results || [], storageBytes: storage.bytes });
}

async function orderDetail(env, id) {
  const order = await env.DB.prepare('SELECT * FROM app_orders WHERE id = ?').bind(id).first();
  if (!order) fail(404, 'Porudžbina ne postoji.');
  delete order.upload_token_hash;
  const items = (await env.DB.prepare('SELECT * FROM app_order_items WHERE order_id = ? ORDER BY position').bind(id).all()).results || [];
  const photos = (await env.DB.prepare('SELECT id, item_id, group_label, position, original_name, mime, size, copies, status FROM app_photos WHERE order_id = ? ORDER BY item_id, position').bind(id).all()).results || [];
  const log = (await env.DB.prepare('SELECT from_status, to_status, at FROM app_status_log WHERE order_id = ? ORDER BY id').bind(id).all()).results || [];
  items.forEach((it) => { try { it.options = JSON.parse(it.options); } catch { it.options = []; } });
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

async function servePhoto(env, id, kind, download) {
  const ph = await env.DB.prepare('SELECT * FROM app_photos WHERE id = ?').bind(id).first();
  if (!ph || ph.status !== 'primljeno') fail(404, 'Fotografija nije dostupna.');
  let obj = await env.PHOTOS.get(kind === 'thumb' ? ph.thumb_key : ph.r2_key);
  if (!obj && kind === 'thumb') { obj = await env.PHOTOS.get(ph.r2_key); kind = 'file'; }
  if (!obj) fail(404, 'Fotografija nije pronađena.');
  const name = ph.original_name.replace(/[\r\n"]/g, '');
  const headers = {
    'Content-Type': kind === 'thumb' ? 'image/jpeg' : ph.mime,
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${slug(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`
  };
  if (kind === 'file') headers['Content-Length'] = String(obj.size);
  return new Response(obj.body, { headers });
}
