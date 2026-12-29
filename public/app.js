/* Logika aplikacije: stanje, proizvodi, paketi, korpa. */
class Component extends DCLogic {
  constructor(props) {
    super(props);
    this.state = { screen: 'home', pid: 'foto', o1: 0, o2: 0, qty: 1, files: 0, cart: [], nextId: 1, name: '', phone: '', address: '', note: '', delivery: 0, err: false, orderNo: '', pkgIdx: 0, slotFiles: {}, slotChoice: {}, pFiles: [], up: null };
    this.hist = [];
    this.fid = 1;
  }
  componentDidMount() {
    var self = this;
    window.__imApp = this; // za automatsko osvežavanje nove verzije (index.html)
    var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
    var ua = navigator.userAgent || '';
    var ios = /iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    if (!standalone) {
      if (window.__installPrompt) this.setState({ canInstall: true });
      window.addEventListener('im-install-ready', function () { self.setState({ canInstall: true }); });
      if (ios) this.setState({ iosInstall: true });
    }
    window.addEventListener('appinstalled', function () { window.__installPrompt = null; self.setState({ canInstall: false, iosInstall: false }); });
    if (window.__PWA__) {
      window.addEventListener('popstate', function () { self.back(true); });
    }
  }
  back(fromPop) {
    if (this.state.screen === 'upload' && this.state.up && this.state.up.phase !== 'greska') return;
    if (!this.hist.length) {
      if (this.state.screen !== 'home') { this.goingBack = true; this.setState({ screen: 'home', err: false }); }
      return;
    }
    if (!fromPop && window.__PWA__) { try { window.history.back(); return; } catch (e) {} }
    var prev = this.hist.pop();
    this.goingBack = true;
    this.setState({ screen: prev.screen, pid: prev.pid, pkgIdx: prev.pkgIdx, err: false });
  }
  addFiles(list, fileList) {
    var out = (list || []).slice();
    var self = this;
    Array.prototype.forEach.call(fileList || [], function (f) {
      var same = out.filter(function (x) { return x.name === f.name && x.size === f.size; })[0];
      if (same) {
        out = out.map(function (x) { return x === same ? Object.assign({}, x, { copies: x.copies + 1 }) : x; });
      } else {
        var url = '';
        try { url = URL.createObjectURL(f); } catch (e) {}
        out.push({ id: self.fid++, name: f.name, size: f.size, url: url, file: f, copies: 1 });
      }
    });
    return out;
  }
  fileItems(list, save, maxCopies) {
    return (list || []).map(function (x) {
      var set = function (c) { save(list.map(function (y) { return y.id === x.id ? Object.assign({}, y, { copies: c }) : y; })); };
      var atMax = !!maxCopies && x.copies >= maxCopies;
      return {
        name: x.name, url: x.url, copies: x.copies, incDisabled: atMax,
        inc: function () { if (!atMax) set(x.copies + 1); },
        dec: function () { set(Math.max(1, x.copies - 1)); },
        remove: function () { save(list.filter(function (y) { return y.id !== x.id; })); }
      };
    });
  }
  total(list) {
    return (list || []).reduce(function (a, x) { return a + x.copies; }, 0);
  }
  componentDidUpdate(prevProps, prevState) {
    if (!prevState || prevState.screen === this.state.screen) return;
    if (this.goingBack) {
      this.goingBack = false;
    } else {
      this.hist.push({ screen: prevState.screen, pid: prevState.pid, pkgIdx: prevState.pkgIdx });
      if (window.__PWA__) { try { window.history.pushState({ n: this.hist.length }, ''); } catch (e) {} }
    }
    if (!this.mainEl) return;
    var main = this.mainEl;
    if (this.state.screen === 'packages' && this.pkgStartEl) {
      main.scrollTop = Math.max(0, this.pkgStartEl.offsetTop - main.offsetTop - 12);
    } else {
      main.scrollTop = 0;
    }
  }
  plural(n) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return 'fotografija izabrana';
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'fotografije izabrane';
    return 'fotografija izabrano';
  }
  pills(list, sel, key) {
    var self = this;
    return list.map(function (t, i) {
      var on = i === sel;
      return {
        t: t, on: on ? 'true' : 'false',
        bg: on ? '#1E3B2C' : '#FFFFFF', fg: on ? '#FFFFFF' : '#2B1D14', border: on ? '#1E3B2C' : '#CDBBA6',
        pick: function () { var u = {}; u[key] = i; self.setState(u); }
      };
    });
  }
  renderVals() {
    var self = this, s = this.state;
    var locked = s.screen === 'upload' && s.up && s.up.phase !== 'greska';
    var go = function (screen) { return function () { if (locked) return; self.setState({ screen: screen, err: false }); }; };
    var tiles = ['#5A3825', '#1E3B2C', '#6B1C2A'];
    var phs = ['#EFE3D6', '#DDE8DF', '#F2DDE1'];
    var now = new Date();
    var daysLeft = Math.max(0, Math.ceil((new Date(now.getFullYear() + 1, 0, 1) - now) / 86400000));
    var P = [
      { id: 'foto', ic: 'photo', name: 'Fotografije', short: 'Izrada u svim formatima', desc: 'Klasična izrada fotografija na kvalitetnom foto papiru.', o1Label: 'Format', o1: ['13×18', '20×30', '30×40'], prices: [220, 320, 480], o2Label: '', o2: [] },
      { id: 'kal', ic: 'cal', name: 'Kalendari', short: 'Katolički ili pravoslavni', desc: 'Zidni kalendar za 2027. sa vašim fotografijama.', o1Label: 'Dimenzije', o1: ['30×40 cm'], prices: [600], o2Label: 'Kalendar', o2: ['Katolički', 'Pravoslavni'] },
      { id: 'mag', ic: 'mag', name: 'Magneti', short: 'Za frižider i poklon', desc: 'Foto magnet sa vašom fotografijom.', o1Label: 'Dimenzije', o1: ['7×5 cm'], prices: [250], o2Label: '', o2: [] },
      { id: 'priv', ic: 'key', name: 'Privesci', short: 'Uvek uz vas', desc: 'Privesci sa fotografijom sa obe strane.', o1Label: 'Dimenzije', o1: ['3,5×4,5 cm'], prices: [250], o2Label: '', o2: [] },
      { id: 'knj', ic: 'book', name: 'Foto knjige', short: 'Album koji traje', desc: 'Potrebno je uploadovati minimum 35 fotografija.', o1Label: '', o1: [], prices: [2000], o2Label: '', o2: [] },
      { id: 'plat', ic: 'canvas', name: 'Foto na platnu', short: 'Slika za zid', desc: 'Fotografija na platnu, zategnuta na drveni blind ram.', o1Label: 'Dimenzije', o1: ['30×40 cm'], prices: [2000], o2Label: '', o2: [] }
    ];
    var products = P.map(function (p, i) {
      return Object.assign({}, p, {
        bg: tiles[i % 3], ph: phs[i % 3],
        img: p.img || '', hasImg: !!p.img, noImg: !p.img,
        fromPrice: p.prices ? 'od ' + p.prices[0] + ' RSD' : 'od [CENA] RSD',
        isPhoto: p.ic === 'photo', isCal: p.ic === 'cal', isMag: p.ic === 'mag', isKey: p.ic === 'key', isBook: p.ic === 'book', isCanvas: p.ic === 'canvas',
        open: function () { self.setState({ screen: 'product', pid: p.id, o1: 0, o2: 0, qty: 1, pFiles: [], pErr: false }); }
      });
    });
    var cur = products.filter(function (p) { return p.id === s.pid; })[0] || products[0];
    var unit = cur.prices ? (cur.prices[cur.o1.length ? s.o1 : 0] || cur.prices[0]) : 0;

    var push = function (item) {
      self.setState({ cart: s.cart.concat([Object.assign({ key: s.nextId }, item)]), nextId: s.nextId + 1, screen: 'cart' });
    };

    var K = [
      { name: 'Mala čarolija', items: ['10 fotografija 13×18', '2 priveska'], price: '2.400 RSD', img: './paket-1.jpg', slots: [
        { label: 'Fotografije 13×18', need: 10, max: 10, noDup: true, hint: '10 fotografija za izradu u formatu 13×18' },
        { label: 'Privesci', need: 2, max: 2, noDup: true, hint: 'Po jedna fotografija za svaki od 2 priveska' }
      ] },
      { name: 'Praznična radost', items: ['10 fotografija 13×18', 'Kalendar'], price: '2.600 RSD', img: './paket-2.jpg', slots: [
        { label: 'Fotografije 13×18', need: 10, max: 10, noDup: true, hint: '10 fotografija za izradu u formatu 13×18' },
        { label: 'Kalendar', need: 1, single: true, hint: 'Jedna fotografija za kalendar', choices: ['Katolički', 'Pravoslavni'] }
      ] },
      { name: 'Kutija uspomena', items: ['Foto buk (minimum 35 fotografija)', 'Kalendar', '2 priveska ili magneta'], price: '2.800 RSD', img: './paket-3.jpg', slots: [
        { label: 'Foto buk', need: 35, min: true, hint: 'Najmanje 35 fotografija za foto buk' },
        { label: 'Kalendar', need: 1, single: true, hint: 'Jedna fotografija za kalendar', choices: ['Katolički', 'Pravoslavni'] },
        { label: 'Privesci ili magneti', need: 2, max: 2, noDup: true, hint: 'Izaberite privezak ili magnet, pa po jednu fotografiju za svaki od 2 komada', choices: ['Privesci', 'Magneti'] }
      ] },
      { name: 'Uspomene na platnu', items: ['Fotografija na platnu', 'Kalendar', '5 fotografija 13×18'], price: '3.100 RSD', img: './paket-4.jpg', slots: [
        { label: 'Fotografija na platnu', need: 1, hint: 'Jedna fotografija koju želite na platnu' },
        { label: 'Kalendar', need: 1, single: true, hint: 'Jedna fotografija za kalendar', choices: ['Katolički', 'Pravoslavni'] },
        { label: 'Fotografije 13×18', need: 5, max: 5, noDup: true, hint: '5 fotografija za izradu u formatu 13×18' }
      ] }
    ];
    var kbg = ['#5A3825', '#1E3B2C', '#6B1C2A', '#2B1D14'];
    var kph = ['#EFE3D6', '#DDE8DF', '#F2DDE1', '#E9E0D6'];
    var packages = K.map(function (k, i) {
      return { no: i + 1, name: k.name, items: k.items.map(function (x) { var m = x.match(/^(.*?)\s*\((.*)\)$/); return m ? { t: m[1], sub: m[2], hasSub: true } : { t: x, sub: '', hasSub: false }; }), bg: kbg[i], ph: kph[i], priceText: k.price, img: k.img, hasImg: !!k.img, noImg: !k.img, itemsText: k.items.join(' · '), order: function () { self.setState({ screen: 'pkg', pkgIdx: i, slotFiles: {}, slotChoice: {} }); } };
    });
    var pIdx = s.pkgIdx || 0;
    var cp = packages[pIdx];
    var cpK = K[pIdx];
    var sFiles = s.slotFiles || {}, sChoice = s.slotChoice || {};
    var slots = cpK.slots.map(function (sl, j) {
      var flist = sFiles[j] || [];
      var count = self.total(flist);
      var saveList = function (l) { var u = Object.assign({}, sFiles); u[j] = l; self.setState({ slotFiles: u }); };
      var ch = sChoice[j] || 0;
      var ok, status;
      if (sl.need === 0) {
        ok = count > 0;
        status = count ? count + ' ' + self.plural(count) : 'Nijedna fotografija nije izabrana';
      } else if (sl.min) {
        ok = count >= sl.need;
        status = count + ' izabrano · potrebno najmanje ' + sl.need;
      } else {
        ok = count === sl.need;
        status = count > sl.need ? count + ' izabrano · potrebno ' + sl.need : count + ' od ' + sl.need + ' izabrano';
      }
      return {
        no: j + 1, label: sl.label, hint: sl.hint, bg: cp.bg, ok: ok, status: status,
        statusColor: ok ? '#1E3B2C' : '#6E5A4B',
        hasChoice: !!sl.choices,
        choices: (sl.choices || []).map(function (t, ci) {
          var on = ci === ch;
          return { t: t, on: on ? 'true' : 'false', bg: on ? '#1E3B2C' : '#FFFFFF', fg: on ? '#FFFFFF' : '#2B1D14', border: on ? '#1E3B2C' : '#CDBBA6',
            pick: function () { var u = Object.assign({}, sChoice); u[j] = ci; self.setState({ slotChoice: u }); } };
        }),
        onFiles: function (e) {
          var picked = e && e.target && e.target.files ? Array.prototype.slice.call(e.target.files) : [];
          try { e.target.value = ''; } catch (err) {}
          // kalendar: samo jedna fotografija — nova zamenjuje prethodnu
          if (sl.single) { if (picked.length) saveList(self.addFiles([], picked.slice(-1)).map(function (x) { x.copies = 1; return x; })); return; }
          // najviše 10 različitih fotografija, svaka u jednoj kopiji (Mala čarolija, Praznična radost)
          if (sl.noDup) {
            var fresh = picked.filter(function (f) { return !flist.some(function (x) { return x.name === f.name && x.size === f.size; }); });
            fresh = fresh.filter(function (f, k) { return fresh.findIndex(function (g) { return g.name === f.name && g.size === f.size; }) === k; });
            fresh = fresh.slice(0, Math.max(0, sl.max - flist.length));
            if (fresh.length) saveList(self.addFiles(flist, fresh));
            return;
          }
          saveList(self.addFiles(flist, picked));
        },
        files: self.fileItems(flist, saveList, (sl.single || sl.noDup) ? 1 : 0).map(function (f) { f.showCopies = !(sl.single || sl.noDup); return f; }), hasFiles: flist.length > 0, multi: !sl.single && !sl.noDup,
        summary: sl.label + (sl.choices ? ' (' + sl.choices[ch] + ')' : '') + ': ' + count + ' fot.'
      };
    });
    var pkgAllOk = slots.every(function (x) { return x.ok; });
    var addPkg = function () {
      push({ title: 'Novogodišnji paket „' + cp.name + '“', details: slots.map(function (x) { return x.summary; }).join(' · ') + ' · ' + cp.priceText, qty: 1, unit: parseInt(String(cp.priceText).replace(/\D/g, ''), 10) || 0, isPkg: true,
        meta: { kind: 'package', title: cp.name, slotLabels: cpK.slots.map(function (x) { return x.label; }), pkgIdx: pIdx, choices: cpK.slots.map(function (_, j) { return sChoice[j] || 0; }), slots: cpK.slots.map(function (_, j) { return sFiles[j] || []; }) } });
    };
    var pTotal = self.total(s.pFiles);
    var calProduct = cur.id === 'kal';
    // magneti, privesci i foto na platnu: količina = ukupan broj kopija fotografija
    var perPhoto = ['mag', 'priv', 'plat'].indexOf(cur.id) >= 0;
    var savePFiles = function (l) { self.setState({ pFiles: l }); };

    var cartItems = s.cart.map(function (c) {
      var upd = function (q) {
        self.setState({ cart: s.cart.map(function (x) { return x.key === c.key ? Object.assign({}, x, { qty: q }) : x; }) });
      };
      return Object.assign({}, c, {
        adjustable: !(c.meta && c.meta.perPhoto),
        fixedText: c.qty + ' kom',
        inc: function () { upd(c.qty + 1); },
        dec: function () { upd(Math.max(1, c.qty - 1)); },
        remove: function () { self.setState({ cart: s.cart.filter(function (x) { return x.key !== c.key; }) }); }
      });
    });
    var cartCount = s.cart.reduce(function (a, c) { return a + c.qty; }, 0);
    // iznos za plaćanje (npr. 13 fotografija × 220 RSD = 2860 RSD)
    var fotoWord = function (n) { var m10 = n % 10, m100 = n % 100; return (m10 === 1 && m100 !== 11) ? 'fotografija' : ((m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) ? 'fotografije' : 'fotografija'); };
    var sendQty = function (c) { return c.isFoto && c.photoCopies ? c.photoCopies * c.qty : c.qty; };
    var payLines = s.cart.map(function (c) {
      var u = c.unit || 0, n = sendQty(c), sum = u * n, text;
      if (c.isPkg) text = c.title + (n > 1 ? ' × ' + n : '') + ' = ' + sum + ' RSD';
      else if (c.isFoto && c.photoCopies) text = n + ' ' + fotoWord(n) + (c.sizeText ? ' ' + c.sizeText : '') + ' × ' + u + ' RSD = ' + sum + ' RSD';
      else text = c.title + ': ' + n + ' kom × ' + u + ' RSD = ' + sum + ' RSD';
      return { text: text, sum: sum };
    });
    var payTotal = payLines.reduce(function (a, l) { return a + l.sum; }, 0);

    var titles = {
      home: ['Ivana Međeši', 'Fotografije i foto pokloni'],
      products: ['Proizvodi', 'Izaberite šta želite da naručite'],
      product: [cur.name, 'Podesite porudžbinu'],
      packages: ['Nova godina', '4 praznična paketa'],
      pkg: [cp.name, 'Novogodišnji paket'],
      upload: ['Slanje porudžbine', 'Molimo sačekajte'],
      cart: ['Korpa', cartCount ? cartCount + ' kom. u korpi' : 'Još ništa niste dodali'],
      done: ['Poslato', 'Hvala vam']
    };
    var active = s.screen === 'product' ? 'products' : (s.screen === 'done' ? 'home' : (s.screen === 'pkg' ? 'packages' : s.screen));
    var navC = function (k) { return active === k ? '#6B1C2A' : '#7A6656'; };

    return {
      isHome: s.screen === 'home', isProducts: s.screen === 'products', isProduct: s.screen === 'product',
      isPackages: s.screen === 'packages', isCart: s.screen === 'cart', isDone: s.screen === 'done',
      showBack: s.screen !== 'home' && !locked, showLogo: true,
      mainRef: function (el) { self.mainEl = el; },
      pkgStartRef: function (el) { self.pkgStartEl = el; },
      isPkg: s.screen === 'pkg', cp: cp, slots: slots, addPkg: addPkg, pkgNotOk: !pkgAllOk,
      headerTitle: titles[s.screen][0], headerSub: titles[s.screen][1],
      goHome: go('home'), goProducts: go('products'), goPackages: go('packages'), goCart: go('cart'),
      goBack: function () { self.back(false); },
      nav: { home: navC('home'), products: navC('products'), packages: navC('packages'), cart: navC('cart') },
      products: products, cur: cur, daysLeft: daysLeft,
      o1s: this.pills(cur.o1.map(function (t, i) { return cur.prices ? t + ' · ' + cur.prices[i] + ' RSD' : t; }), s.o1, 'o1'),
      o2s: this.pills(cur.o2, s.o2, 'o2'), hasO2: cur.o2.length > 0,
      hasO1: cur.o1.length > 0,
      priceText: !cur.prices ? 'od [CENA] RSD' : (perPhoto
        ? unit + ' RSD po komadu' + (pTotal ? ' · ' + pTotal + ' kom · ukupno ' + (unit * pTotal) + ' RSD' : '')
        : (cur.id === 'foto' && pTotal
          ? unit + ' RSD po fotografiji · ' + (pTotal * s.qty) + ' fot. · ukupno ' + (unit * pTotal * s.qty) + ' RSD'
          : unit + ' RSD po komadu · ukupno ' + (unit * s.qty) + ' RSD')),
      showQty: !perPhoto,
      pErr: !!s.pErr,
      qty: s.qty,
      inc: function () { self.setState({ qty: s.qty + 1 }); },
      dec: function () { self.setState({ qty: Math.max(1, s.qty - 1) }); },
      filesText: pTotal ? pTotal + ' ' + this.plural(pTotal) : 'Nijedna fotografija nije izabrana',
      onFiles: function (e) {
        var picked = e && e.target && e.target.files ? Array.prototype.slice.call(e.target.files) : [];
        try { e.target.value = ''; } catch (err) {}
        if (calProduct) { if (picked.length) savePFiles(self.addFiles([], picked.slice(-1)).map(function (x) { x.copies = 1; return x; })); return; }
        if (s.pErr) self.setState({ pErr: false });
        savePFiles(self.addFiles(s.pFiles, picked));
      },
      pFileItems: self.fileItems(s.pFiles, savePFiles, calProduct ? 1 : 0), hasPFiles: (s.pFiles || []).length > 0,
      isCalProduct: calProduct, pMulti: !calProduct,
      addProduct: function () {
        var parts = [];
        if (cur.o1.length) parts.push(cur.o1Label + ': ' + cur.o1[s.o1]);
        if (cur.prices) parts.push(unit + ' RSD/kom');
        var d = parts.join(' · ');
        if (cur.o2.length) d += ' · ' + cur.o2Label + ': ' + cur.o2[s.o2];
        if (pTotal) d += ' · ' + pTotal + ' ' + self.plural(pTotal).split(' ')[0];
        if (perPhoto && !pTotal) { self.setState({ pErr: true }); return; }
        if (perPhoto) d = parts.join(' · ') + ' · ' + pTotal + ' kom';
        push({ title: cur.name, details: d, qty: perPhoto ? pTotal : s.qty, unit: unit, photoCopies: pTotal, isFoto: cur.id === 'foto', sizeText: cur.o1.length ? cur.o1[s.o1] : '', meta: { kind: 'product', title: cur.name, productId: cur.id, o1: s.o1, o2: s.o2, perPhoto: perPhoto, photos: s.pFiles || [] } });
      },
      packages: packages,
      cartItems: cartItems, cartCount: cartCount, payLines: payLines, payTotalText: payTotal + ' RSD', hasCart: cartCount > 0, cartEmpty: cartCount === 0,
      name: s.name, phone: s.phone, address: s.address, note: s.note,
      setName: function (e) { self.setState({ name: e.target.value }); },
      setPhone: function (e) { self.setState({ phone: e.target.value }); },
      setAddress: function (e) { self.setState({ address: e.target.value }); },
      setNote: function (e) { self.setState({ note: e.target.value }); },
      err: s.err,
      send: function () {
        if (!s.name.trim() || !s.phone.trim()) { self.setState({ err: true }); return; }
        if (!window.IMUpload) { self.setState({ err: true }); return; }
        var order = {
          customer: { name: s.name.trim(), phone: s.phone.trim(), note: (s.note || '').trim() },
          items: s.cart.map(function (c) { return Object.assign({ qty: sendQty(c) }, c.meta || {}); })
        };
        self.uploader = window.IMUpload.create(order, {
          progress: function (st) { self.setState({ up: st }); },
          done: function (orderNo) { self.uploader = null; self.setState({ screen: 'done', cart: [], err: false, orderNo: orderNo, up: null, note: '' }); }
        });
        self.setState({ screen: 'upload', err: false, up: { phase: 'priprema', pct: 0, text: 'Priprema porudžbine…', error: '' } });
        self.uploader.run();
      },
      isUpload: s.screen === 'upload',
      showFooter: s.screen !== 'upload',
      upPct: s.up ? s.up.pct : 0,
      upBar: 'width: ' + (s.up ? s.up.pct : 0) + '%',
      upText: s.up ? s.up.text : '',
      upDetail: s.up ? (s.up.detail || '') : '',
      upCurrent: s.up ? (s.up.current || '') : '',
      hasUpCurrent: !!(s.up && s.up.current),
      upError: s.up ? s.up.error : '',
      upFailed: !!(s.up && s.up.phase === 'greska'),
      upRunning: !!(s.up && s.up.phase !== 'greska'),
      upRetry: function () { if (self.uploader) self.uploader.run(); },
      orderNo: s.orderNo,
      showInstall: !!(s.canInstall || s.iosInstall),
      install: function () {
        var ev = window.__installPrompt;
        if (ev) {
          ev.prompt();
          ev.userChoice.then(function (r) {
            window.__installPrompt = null;
            self.setState({ canInstall: false });
          }).catch(function () {});
        } else if (s.iosInstall) {
          self.setState({ iosHelp: true });
        }
      },
      iosHelp: !!s.iosHelp,
      closeIosHelp: function () { self.setState({ iosHelp: false }); }
    };
  }
}
