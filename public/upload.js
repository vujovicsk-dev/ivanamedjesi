/*
 * upload.js — slanje porudžbine i fotografija na Cloudflare Worker (/api).
 * Fotografije se šalju u delovima od 8 MB; posle prekida slanje se nastavlja
 * od poslednjeg potvrđenog dela (dok je stranica otvorena).
 */
(function () {
  'use strict';

  var PART_SIZE = 8 * 1024 * 1024;
  var MAX_FILE = 50 * 1024 * 1024;
  var API = 'https://ivanamedjesi.ivanamedjesiapp.workers.dev/api';

  function http(method, url, opts) {
    opts = opts || {};
    return fetch(url, { method: method, headers: opts.headers || {}, body: opts.body }).then(function (res) {
      return res.text().then(function (t) {
        var data = null;
        try { data = t ? JSON.parse(t) : null; } catch (e) {}
        if (!res.ok) {
          var err = new Error((data && data.error) || ('Greška servera (' + res.status + ')'));
          err.status = res.status;
          err.fatal = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
          throw err;
        }
        return data;
      });
    });
  }

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // pravi malu JPEG sličicu (do 480 px) za brz pregled u admin panelu
  function makeThumb(file) {
    if (!window.createImageBitmap) return Promise.resolve(null);
    return createImageBitmap(file).then(function (bmp) {
      var max = 480, r = Math.min(1, max / Math.max(bmp.width, bmp.height));
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * r));
      c.height = Math.max(1, Math.round(bmp.height * r));
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      if (bmp.close) bmp.close();
      return new Promise(function (res) { c.toBlob(function (b) { res(b); }, 'image/jpeg', 0.8); });
    }).catch(function () { return null; });
  }

  function create(order, cb) {
    // spisak fotografija istim redosledom kojim ih server vraća
    var files = [];
    var payload = {
      customer: order.customer,
      items: order.items.map(function (it) {
        function photosOf(list) {
          return (list || []).map(function (p) {
            files.push({ file: p.file, size: p.file ? p.file.size : 0 });
            return { name: p.name, size: p.file ? p.file.size : p.size, type: (p.file && p.file.type) || 'image/jpeg', copies: p.copies || 1 };
          });
        }
        if (it.kind === 'package') {
          return { kind: 'package', pkgIdx: it.pkgIdx, qty: it.qty, slots: (it.slots || []).map(function (list, j) {
            return { choice: (it.choices || [])[j] || 0, photos: photosOf(list) };
          }) };
        }
        return { kind: 'product', productId: it.productId, o1: it.o1, o2: it.o2, qty: it.qty, photos: photosOf(it.photos) };
      })
    };

    var state = { orderId: null, orderNo: null, token: null, ids: null };
    var totalBytes = files.reduce(function (a, f) { return a + f.size; }, 0) || 1;
    var sentBytes = 0, filesDone = 0, running = false, lastEmit = 0;

    function emit(phase, text, error, force) {
      var now = Date.now();
      if (!force && now - lastEmit < 200) return;
      lastEmit = now;
      var pct = phase === 'gotovo' ? 100 : Math.min(99, Math.floor(sentBytes / totalBytes * 100));
      cb.progress({ phase: phase, pct: pct, text: text, error: error || '' });
    }
    function sendingText() {
      return files.length ? 'Šaljem fotografiju ' + Math.min(filesDone + 1, files.length) + ' od ' + files.length : 'Šaljem porudžbinu…';
    }

    function guard(e) { e.preventDefault(); e.returnValue = ''; return ''; }
    function lock(on) {
      if (on) window.addEventListener('beforeunload', guard);
      else window.removeEventListener('beforeunload', guard);
    }

    function auth() { return { 'X-Upload-Token': state.token }; }

    function uploadOne(idx) {
      var f = files[idx], id = state.ids[idx];
      var base = API + '/uploads/' + id;
      return http('POST', base + '/start', { headers: auth() }).then(function (info) {
        if (info.status === 'primljeno') { sentBytes += f.size; return; }
        var done = {};
        (info.parts || []).forEach(function (p) { done[p.partNumber] = true; });
        var count = Math.max(1, Math.ceil(f.size / PART_SIZE));
        Object.keys(done).forEach(function (n) {
          var n0 = Number(n) - 1;
          sentBytes += Math.min(PART_SIZE, f.size - n0 * PART_SIZE);
        });
        var chain = Promise.resolve();
        if (!info.hasThumb) {
          chain = chain.then(function () { return makeThumb(f.file); }).then(function (blob) {
            if (blob) return http('PUT', base + '/thumb', { headers: Object.assign({ 'Content-Type': 'image/jpeg' }, auth()), body: blob }).catch(function () {});
          });
        }
        for (var n = 1; n <= count; n++) {
          if (done[n]) continue;
          (function (partNo) {
            chain = chain.then(function () {
              var start = (partNo - 1) * PART_SIZE;
              var blob = f.file.slice(start, Math.min(f.size, start + PART_SIZE));
              return sendPart(base + '/part/' + partNo, blob).then(function () {
                sentBytes += blob.size;
                emit('slanje', sendingText());
              });
            });
          })(n);
        }
        return chain.then(function () { return http('POST', base + '/complete', { headers: auth() }); });
      });
    }

    function sendPart(url, blob, attempt) {
      attempt = attempt || 1;
      return http('PUT', url, { headers: Object.assign({ 'Content-Type': 'application/octet-stream' }, auth()), body: blob }).catch(function (e) {
        if (e.fatal || attempt >= 4) throw e;
        return wait(1000 * attempt * attempt).then(function () { return sendPart(url, blob, attempt + 1); });
      });
    }

    function run() {
      if (running) return;
      running = true;
      lock(true);
      for (var i = 0; i < files.length; i++) {
        if (files[i].file && files[i].file.size > MAX_FILE) {
          running = false; lock(false);
          emit('greska', 'Greška', 'Fotografija je veća od 50 MB. Uklonite je iz porudžbine i pokušajte ponovo.', true);
          return;
        }
      }
      sentBytes = 0; filesDone = 0;
      emit('slanje', 'Šaljem porudžbinu…', '', true);
      var start = state.orderId ? Promise.resolve() : http('POST', API + '/orders', {
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
      }).then(function (r) {
        state.orderId = r.orderId; state.orderNo = r.orderNo; state.token = r.token; state.ids = r.photoIds;
      });
      start.then(function () {
        var chain = Promise.resolve();
        files.forEach(function (_, idx) {
          chain = chain.then(function () { return uploadOne(idx); }).then(function () {
            filesDone = idx + 1;
            emit('slanje', sendingText(), '', true);
          });
        });
        return chain;
      }).then(function () {
        return http('POST', API + '/orders/' + state.orderId + '/finalize', { headers: auth() });
      }).then(function () {
        running = false; lock(false);
        emit('gotovo', 'Porudžbina je poslata', '', true);
        cb.done(state.orderNo);
      }).catch(function (e) {
        running = false; lock(false);
        var msg = (e && e.message) || 'Greška';
        if (!e || !e.status) msg = 'Slanje je prekinuto — proverite internet vezu pa pritisnite „Nastavi slanje“.';
        emit('greska', 'Slanje je prekinuto', msg, true);
      });
    }

    return { run: run };
  }

  window.IMUpload = { create: create };
})();
