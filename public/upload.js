/*
 * upload.js — slanje porudžbine i fotografija na Cloudflare Worker.
 *
 * - Fotografije se šalju u ORIGINALU (bez smanjivanja i kompresije), u delovima od 8 MB.
 * - Više fotografija ide istovremeno (3), delovi jedne fotografije idu redom.
 * - Napredak se meri stvarno poslatim bajtovima.
 * - Posle prekida, „Nastavi slanje“ nastavlja od poslednjeg dela koji je server potvrdio
 *   (dok je stranica otvorena). Porudžbina je gotova tek kada server potvrdi sve fotografije.
 * - Zahtevi su „jednostavni“ (bez preflight provere), pa rade brzo i sa GitHub Pages.
 */
(function () {
  'use strict';

  var PART_SIZE = 8 * 1024 * 1024;
  var MAX_FILE = 50 * 1024 * 1024;
  var PARALLEL = 3;

  function base() { return (window.IM_API_BASE || '') + '/api'; }

  function parse(xhrOrText) {
    try { return xhrOrText ? JSON.parse(xhrOrText) : null; } catch (e) { return null; }
  }

  // jedan HTTP zahtev; onProgress dobija broj poslatih bajtova
  function send(method, url, body, onProgress) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open(method, url, true);
      x.timeout = 5 * 60 * 1000;
      if (onProgress && x.upload) x.upload.onprogress = function (e) { onProgress(e.loaded); };
      x.onload = function () {
        var data = parse(x.responseText);
        if (x.status >= 200 && x.status < 300) return resolve(data || {});
        var err = new Error((data && data.error) || (x.status === 405 || x.status === 404
          ? 'Server za porudžbine nije dostupan (' + x.status + '). Proverite da li je Worker na Cloudflare-u ažuriran.'
          : 'Greška servera (' + x.status + ')'));
        err.status = x.status;
        err.fatal = x.status >= 400 && x.status < 500 && x.status !== 408 && x.status !== 429;
        reject(err);
      };
      x.onerror = function () { var e = new Error('network'); e.network = true; reject(e); };
      x.ontimeout = function () { var e = new Error('timeout'); e.network = true; reject(e); };
      x.send(body == null ? null : body);
    });
  }

  // CRC32 (kontrolni zbir za ZIP u admin panelu) — računa se iz istih bajtova koji se šalju
  var CRC_T = null;
  function crc32(buf, crc) {
    if (!CRC_T) {
      CRC_T = new Uint32Array(256);
      for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_T[n] = c >>> 0; }
    }
    var b = new Uint8Array(buf), x = (crc ^ 0xFFFFFFFF) >>> 0;
    for (var i = 0; i < b.length; i++) x = CRC_T[(x ^ b[i]) & 0xFF] ^ (x >>> 8);
    return (x ^ 0xFFFFFFFF) >>> 0;
  }

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function withRetry(fn, attempts) {
    var n = 0;
    function go() {
      n++;
      return fn().catch(function (e) {
        if (e.fatal || n >= attempts) throw e;
        return wait(800 * n * n).then(go);
      });
    }
    return go();
  }

  // mala sličica (do 480 px) samo za pregled u admin panelu; original se šalje netaknut
  function makeThumb(file) {
    if (!window.createImageBitmap) return Promise.resolve(null);
    var opts = { resizeWidth: 480, resizeQuality: 'medium' };
    return createImageBitmap(file, opts).catch(function () { return createImageBitmap(file); }).then(function (bmp) {
      var r = Math.min(1, 480 / Math.max(bmp.width, bmp.height));
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * r));
      c.height = Math.max(1, Math.round(bmp.height * r));
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      if (bmp.close) bmp.close();
      return new Promise(function (res) { c.toBlob(function (b) { res(b); }, 'image/jpeg', 0.8); });
    }).catch(function () { return null; });
  }

  function create(order, cb) {
    var files = [];
    var payload = {
      customer: order.customer,
      items: order.items.map(function (it) {
        function photosOf(list, label) {
          return (list || []).map(function (p) {
            files.push({ file: p.file, size: p.file ? p.file.size : 0, label: label });
            return { name: p.name, size: p.file ? p.file.size : p.size, type: (p.file && p.file.type) || 'image/jpeg', copies: p.copies || 1 };
          });
        }
        if (it.kind === 'package') {
          return { kind: 'package', pkgIdx: it.pkgIdx, qty: it.qty, slots: (it.slots || []).map(function (list, j) {
            return { choice: (it.choices || [])[j] || 0, photos: photosOf(list, (it.title || 'Paket') + ' · ' + ((it.slotLabels || [])[j] || '')) };
          }) };
        }
        return { kind: 'product', productId: it.productId, o1: it.o1, o2: it.o2, qty: it.qty, photos: photosOf(it.photos, it.title || '') };
      })
    };

    var state = { orderId: null, orderNo: null, token: null, ids: null };
    var totalBytes = files.reduce(function (a, f) { return a + f.size; }, 0);
    var doneBytes = 0;           // potvrđeni delovi
    var live = {};               // bajtovi delova koji se upravo šalju
    var filesDone = 0, running = false, finished = false, lastEmit = 0, current = '';
    var wakeLock = null;

    function sentBytes() {
      var s = doneBytes;
      for (var k in live) s += live[k];
      return Math.min(s, totalBytes);
    }
    function emit(phase, text, error, force) {
      var t = Date.now();
      if (!force && t - lastEmit < 150) return;
      lastEmit = t;
      var pct = phase === 'gotovo' ? 100 : (totalBytes ? Math.floor(sentBytes() / totalBytes * 100) : (phase === 'potvrda' ? 99 : 0));
      if (phase !== 'gotovo') pct = Math.min(pct, 99);
      var detail = files.length ? 'Foto ' + filesDone + ' od ' + files.length + ' poslato' : '';
      cb.progress({ phase: phase, pct: pct, text: text, detail: detail, current: phase === 'slanje' ? current : '', error: error || '' });
    }

    /* --- zaštita od napuštanja stranice dok slanje traje --- */
    function guard(e) { e.preventDefault(); e.returnValue = 'Slanje fotografija je u toku.'; return e.returnValue; }
    function trapBack() {
      if (!running) return;
      try { history.pushState({ imUpload: 1 }, ''); } catch (e) {}
      emit('slanje', 'Slanje je u toku — ne napuštajte stranicu', '', true);
    }
    function lock(on) {
      if (on) {
        window.addEventListener('beforeunload', guard);
        window.addEventListener('popstate', trapBack);
        try { history.pushState({ imUpload: 1 }, ''); } catch (e) {}
        try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then(function (l) { wakeLock = l; }).catch(function () {}); } catch (e) {}
      } else {
        window.removeEventListener('beforeunload', guard);
        window.removeEventListener('popstate', trapBack);
        try { if (wakeLock) wakeLock.release(); } catch (e) {}
        wakeLock = null;
      }
    }
    // kad se veza vrati ili se korisnik vrati u aplikaciju, slanje se samo nastavlja
    window.addEventListener('online', function () { if (!running && !finished && state.orderId) run(); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && !running && !finished && state.orderId && navigator.onLine !== false) run();
      if (document.visibilityState === 'visible' && running && navigator.wakeLock && !wakeLock) {
        navigator.wakeLock.request('screen').then(function (l) { wakeLock = l; }).catch(function () {});
      }
    });

    function q() { return '?t=' + state.token; }

    function uploadOne(idx) {
      var f = files[idx], id = state.ids[idx];
      var url = base() + '/uploads/' + id;
      return withRetry(function () { return send('POST', url + '/start' + q(), null); }, 4).then(function (info) {
        if (info.status === 'primljeno') { doneBytes += f.size; return; }
        current = f.label;
        var have = {};
        (info.parts || []).forEach(function (p) { have[p.partNumber] = true; });
        var count = Math.max(1, Math.ceil(f.size / PART_SIZE));
        var chain = Promise.resolve();
        var crc = 0;
        for (var n = 1; n <= count; n++) {
          (function (partNo) {
            var start = (partNo - 1) * PART_SIZE;
            var len = Math.min(PART_SIZE, f.size - start);
            // deo se čita jednom: za CRC i za slanje (već poslati delovi se samo čitaju za CRC)
            if (have[partNo]) {
              doneBytes += len;
              chain = chain.then(function () { return f.file.slice(start, start + len).arrayBuffer(); }).then(function (buf) { crc = crc32(buf, crc); });
              return;
            }
            chain = chain.then(function () { return f.file.slice(start, start + len).arrayBuffer(); }).then(function (buf) {
              crc = crc32(buf, crc);
              var key = id + ':' + partNo;
              return withRetry(function () {
                live[key] = 0;
                return send('POST', url + '/part/' + partNo + q(), buf, function (loaded) {
                  live[key] = Math.min(loaded, len);
                  emit('slanje', sendingText());
                });
              }, 5).then(function () {
                delete live[key];
                doneBytes += len;
                emit('slanje', sendingText());
              }, function (e) { delete live[key]; throw e; });
            });
          })(n);
        }
        return chain
          .then(function () { return withRetry(function () { return send('POST', url + '/complete' + q() + '&crc=' + ('00000000' + crc.toString(16)).slice(-8), null); }, 4); })
          .then(function () {
            if (info.hasThumb) return;
            return makeThumb(f.file).then(function (blob) {
              if (blob) return send('POST', url + '/thumb' + q(), blob).catch(function () {});
            });
          });
      }).then(function () {
        filesDone++;
        emit('slanje', sendingText(), '', true);
      });
    }

    function sendingText() {
      return files.length ? 'Slanje fotografija…' : 'Slanje porudžbine…';
    }

    // istovremeno do PARALLEL fotografija
    function uploadAll() {
      var next = 0, failed = null;
      function worker() {
        if (failed || next >= files.length) return Promise.resolve();
        var idx = next++;
        return uploadOne(idx).then(worker, function (e) { failed = failed || e; });
      }
      var pool = [];
      for (var i = 0; i < Math.min(PARALLEL, files.length); i++) pool.push(worker());
      // sačekaj da se SVA započeta slanja završe pre nego što se prijavi greška
      return Promise.all(pool).then(function () { if (failed) throw failed; });
    }

    function run() {
      if (running || finished) return;
      for (var i = 0; i < files.length; i++) {
        if (files[i].file && files[i].file.size > MAX_FILE) {
          emit('greska', 'Fotografija je prevelika', 'Fotografija „' + (files[i].file.name || '') + '“ je veća od 50 MB. Uklonite je iz korpe pa pošaljite ponovo.', true);
          return;
        }
      }
      running = true;
      lock(true);
      doneBytes = 0; live = {}; filesDone = 0;
      emit('priprema', 'Priprema porudžbine…', '', true);

      var start = state.orderId ? Promise.resolve() : withRetry(function () {
        return send('POST', base() + '/orders', new Blob([JSON.stringify(payload)], { type: 'text/plain' }));
      }, 3).then(function (r) {
        state.orderId = r.orderId; state.orderNo = r.orderNo; state.token = r.token; state.ids = r.photoIds;
        if (!state.ids || state.ids.length !== files.length) throw new Error('Server nije potvrdio sve fotografije. Pokušajte ponovo.');
      });

      start.then(function () {
        emit('slanje', sendingText(), '', true);
        return uploadAll();
      }).then(function () {
        emit('potvrda', 'Čeka se potvrda servera…', '', true);
        return withRetry(function () { return send('POST', base() + '/orders/' + state.orderId + '/finalize' + q(), null); }, 4);
      }).then(function (r) {
        if (!r || !r.ok) throw new Error('Server još nije potvrdio porudžbinu. Pritisnite „Nastavi slanje“.');
        running = false; finished = true; lock(false);
        emit('gotovo', 'Porudžbina je poslata', '', true);
        cb.done(r.orderNo || state.orderNo);
      }).catch(function (e) {
        running = false; lock(false);
        var msg = (e && e.message) || 'Greška';
        if (!e || e.network) msg = 'Veza je prekinuta. Proverite internet pa pritisnite „Nastavi slanje“ — slanje se nastavlja od mesta gde je stalo.';
        emit('greska', 'Slanje je prekinuto', msg, true);
      });
    }

    return { run: run, isRunning: function () { return running; } };
  }

  window.IMUpload = { create: create };
})();
