/* Logika aplikacije: stanje, proizvodi, paketi, korpa. */
class Component extends DCLogic {
  constructor(props) {
    super(props);
    this.state = { screen: 'home', pid: 'foto', o1: 0, o2: 0, qty: 1, files: 0, cart: [], nextId: 1, name: '', phone: '', address: '', note: '', delivery: 0, err: false, orderNo: '', email: '', digErr: false, pkgIdx: 0, slotFiles: {}, slotChoice: {} };
  }
  componentDidUpdate(prevProps, prevState) {
    if (!prevState || prevState.screen === this.state.screen || !this.mainEl) return;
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
    var go = function (screen) { return function () { self.setState({ screen: screen, err: false }); }; };
    var tiles = ['#5A3825', '#1E3B2C', '#6B1C2A'];
    var phs = ['#EFE3D6', '#DDE8DF', '#F2DDE1'];
    var now = new Date();
    var daysLeft = Math.max(0, Math.ceil((new Date(now.getFullYear() + 1, 0, 1) - now) / 86400000));
    var P = [
      { id: 'foto', ic: 'photo', name: 'Fotografije', short: 'Izrada u svim formatima', desc: 'Klasična izrada fotografija na kvalitetnom foto papiru.', o1Label: 'Format', o1: ['13×18', '20×30', '30×40'], prices: [220, 320, 480], o2Label: '', o2: [] },
      { id: 'kal', ic: 'cal', name: 'Kalendari', short: 'Katolički ili pravoslavni', desc: 'Zidni kalendar za 2027. sa vašim fotografijama.', o1Label: 'Dimenzije', o1: ['30×40 cm'], prices: [600], o2Label: 'Kalendar', o2: ['Katolički', 'Pravoslavni'] },
      { id: 'mag', ic: 'mag', name: 'Magneti', short: 'Za frižider i poklon', desc: 'Foto magnet sa vašom fotografijom.', o1Label: 'Dimenzije', o1: ['7×5 cm'], prices: [250], o2Label: '', o2: [] },
      { id: 'priv', ic: 'key', name: 'Privesci', short: 'Uvek uz vas', desc: 'Privesci sa fotografijom sa obe strane.', o1Label: 'Dimenzije', o1: ['3,5×4,5 cm'], prices: [250], o2Label: '', o2: [] },
      { id: 'knj', ic: 'book', name: 'Foto knjige', short: 'Album koji traje', desc: 'Foto knjiga u tvrdom povezu sa vašim najlepšim trenucima.', o1Label: '', o1: [], prices: [2000], o2Label: '', o2: [] },
      { id: 'plat', ic: 'canvas', name: 'Foto na platnu', short: 'Slika za zid', desc: 'Fotografija na platnu, zategnuta na drveni blind ram.', o1Label: 'Dimenzije', o1: ['30×40 cm'], prices: [2000], o2Label: '', o2: [] }
    ];
    var products = P.map(function (p, i) {
      return Object.assign({}, p, {
        bg: tiles[i % 3], ph: phs[i % 3],
        img: p.img || '', hasImg: !!p.img, noImg: !p.img,
        fromPrice: p.prices ? 'od ' + p.prices[0] + ' RSD' : 'od [CENA] RSD',
        isPhoto: p.ic === 'photo', isCal: p.ic === 'cal', isMag: p.ic === 'mag', isKey: p.ic === 'key', isBook: p.ic === 'book', isCanvas: p.ic === 'canvas',
        open: function () { self.setState({ screen: 'product', pid: p.id, o1: 0, o2: 0, qty: 1, files: 0 }); }
      });
    });
    var cur = products.filter(function (p) { return p.id === s.pid; })[0] || products[0];
    var unit = cur.prices ? (cur.prices[cur.o1.length ? s.o1 : 0] || cur.prices[0]) : 0;

    var push = function (item) {
      self.setState({ cart: s.cart.concat([Object.assign({ key: s.nextId }, item)]), nextId: s.nextId + 1, screen: 'cart' });
    };

    var K = [
      { name: 'Mala čarolija', items: ['10 fotografija 13×18', '2 priveska'], price: '2.400 RSD', img: './assets/img/paket-1.jpg', slots: [
        { label: 'Fotografije 13×18', need: 10, hint: '10 fotografija za izradu u formatu 13×18' },
        { label: 'Privesci', need: 2, hint: 'Po jedna fotografija za svaki od 2 priveska' }
      ] },
      { name: 'Praznična radost', items: ['10 fotografija 13×18', 'Kalendar'], price: '2.600 RSD', img: './assets/img/paket-2.jpg', slots: [
        { label: 'Fotografije 13×18', need: 10, hint: '10 fotografija za izradu u formatu 13×18' },
        { label: 'Kalendar', need: 0, hint: 'Fotografije koje želite na kalendaru', choices: ['Katolički', 'Pravoslavni'] }
      ] },
      { name: 'Kutija uspomena', items: ['Foto buk (minimum 35 fotografija)', 'Kalendar', '2 priveska ili magneta'], price: '2.800 RSD', img: './assets/img/paket-3.jpg', slots: [
        { label: 'Foto buk', need: 35, min: true, hint: 'Najmanje 35 fotografija za foto buk' },
        { label: 'Kalendar', need: 0, hint: 'Fotografije koje želite na kalendaru', choices: ['Katolički', 'Pravoslavni'] },
        { label: 'Privesci ili magneti', need: 2, hint: 'Izaberite privezak ili magnet, pa po jednu fotografiju za svaki od 2 komada', choices: ['Privesci', 'Magneti'] }
      ] },
      { name: 'Uspomene na platnu', items: ['Fotografija na platnu', 'Kalendar', '5 fotografija 13×18'], price: '3.100 RSD', img: './assets/img/paket-4.jpg', slots: [
        { label: 'Fotografija na platnu', need: 1, hint: 'Jedna fotografija koju želite na platnu' },
        { label: 'Kalendar', need: 0, hint: 'Fotografije koje želite na kalendaru', choices: ['Katolički', 'Pravoslavni'] },
        { label: 'Fotografije 13×18', need: 5, hint: '5 fotografija za izradu u formatu 13×18' }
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
      var count = sFiles[j] || 0;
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
        onFiles: function (e) { var f = e && e.target && e.target.files; var u = Object.assign({}, sFiles); u[j] = f ? f.length : 0; self.setState({ slotFiles: u }); },
        summary: sl.label + (sl.choices ? ' (' + sl.choices[ch] + ')' : '') + ': ' + count + ' fot.'
      };
    });
    var pkgAllOk = slots.every(function (x) { return x.ok; });
    var addPkg = function () {
      push({ title: 'Novogodišnji paket „' + cp.name + '“', details: slots.map(function (x) { return x.summary; }).join(' · ') + ' · ' + cp.priceText, qty: 1 });
    };
    var extraImg = '';
    var extra = { img: extraImg, hasImg: !!extraImg, noImg: !extraImg, order: function () { push({ title: 'Digitalna bajka (sve fotografije digitalno)', details: 'Sve fotografije sa novogodišnjeg fotografisanja · puna rezolucija · 2.000 RSD', qty: 1 }); } };

    var cartItems = s.cart.map(function (c) {
      var upd = function (q) {
        self.setState({ cart: s.cart.map(function (x) { return x.key === c.key ? Object.assign({}, x, { qty: q }) : x; }) });
      };
      return Object.assign({}, c, {
        inc: function () { upd(c.qty + 1); },
        dec: function () { upd(Math.max(1, c.qty - 1)); },
        remove: function () { self.setState({ cart: s.cart.filter(function (x) { return x.key !== c.key; }) }); }
      });
    });
    var cartCount = s.cart.reduce(function (a, c) { return a + c.qty; }, 0);

    var titles = {
      home: ['Ivana Međeši', 'Fotografije i foto pokloni'],
      products: ['Proizvodi', 'Izaberite šta želite da naručite'],
      product: [cur.name, 'Podesite porudžbinu'],
      packages: ['Nova godina', '4 praznična paketa'],
      digital: ['Digitalne fotografije', 'Porudžbina'],
      pkg: [cp.name, 'Novogodišnji paket'],
      cart: ['Korpa', cartCount ? cartCount + ' kom. u korpi' : 'Još ništa niste dodali'],
      done: ['Poslato', 'Hvala vam']
    };
    var active = s.screen === 'product' ? 'products' : (s.screen === 'done' ? 'home' : ((s.screen === 'digital' || s.screen === 'pkg') ? 'packages' : s.screen));
    var navC = function (k) { return active === k ? '#6B1C2A' : '#7A6656'; };

    return {
      isHome: s.screen === 'home', isProducts: s.screen === 'products', isProduct: s.screen === 'product',
      isPackages: s.screen === 'packages', isCart: s.screen === 'cart', isDone: s.screen === 'done',
      showBack: s.screen === 'product' || s.screen === 'digital' || s.screen === 'pkg', showLogo: s.screen !== 'product' && s.screen !== 'digital' && s.screen !== 'pkg',
      mainRef: function (el) { self.mainEl = el; },
      pkgStartRef: function (el) { self.pkgStartEl = el; },
      isPkg: s.screen === 'pkg', cp: cp, slots: slots, addPkg: addPkg, pkgNotOk: !pkgAllOk,
      isDigital: s.screen === 'digital',
      goDigital: function () { self.setState({ screen: 'digital', digErr: false }); },
      email: s.email,
      setEmail: function (e) { self.setState({ email: e.target.value }); },
      digErr: s.digErr,
      sendDigital: function () {
        if (!s.name.trim() || !s.phone.trim() || !s.email.trim()) { self.setState({ digErr: true }); return; }
        self.setState({ screen: 'done', digErr: false, orderNo: String(1000 + Math.floor(Math.random() * 9000)) });
      },
      headerTitle: titles[s.screen][0], headerSub: titles[s.screen][1],
      goHome: go('home'), goProducts: go('products'), goPackages: go('packages'), goCart: go('cart'),
      goBack: (s.screen === 'digital' || s.screen === 'pkg') ? go('packages') : go('products'),
      nav: { home: navC('home'), products: navC('products'), packages: navC('packages'), cart: navC('cart') },
      products: products, cur: cur, daysLeft: daysLeft, extra: extra,
      o1s: this.pills(cur.o1.map(function (t, i) { return cur.prices ? t + ' · ' + cur.prices[i] + ' RSD' : t; }), s.o1, 'o1'),
      o2s: this.pills(cur.o2, s.o2, 'o2'), hasO2: cur.o2.length > 0,
      hasO1: cur.o1.length > 0,
      priceText: cur.prices ? unit + ' RSD po komadu · ukupno ' + (unit * s.qty) + ' RSD' : 'od [CENA] RSD',
      qty: s.qty,
      inc: function () { self.setState({ qty: s.qty + 1 }); },
      dec: function () { self.setState({ qty: Math.max(1, s.qty - 1) }); },
      filesText: s.files ? s.files + ' ' + this.plural(s.files) : 'Nijedna fotografija nije izabrana',
      onFiles: function (e) { var f = e && e.target && e.target.files; self.setState({ files: f ? f.length : 0 }); },
      addProduct: function () {
        var parts = [];
        if (cur.o1.length) parts.push(cur.o1Label + ': ' + cur.o1[s.o1]);
        if (cur.prices) parts.push(unit + ' RSD/kom');
        var d = parts.join(' · ');
        if (cur.o2.length) d += ' · ' + cur.o2Label + ': ' + cur.o2[s.o2];
        if (s.files) d += ' · ' + s.files + ' ' + self.plural(s.files).split(' ')[0];
        push({ title: cur.name, details: d, qty: s.qty });
      },
      packages: packages,
      cartItems: cartItems, cartCount: cartCount, hasCart: cartCount > 0, cartEmpty: cartCount === 0,
      name: s.name, phone: s.phone, address: s.address, note: s.note,
      setName: function (e) { self.setState({ name: e.target.value }); },
      setPhone: function (e) { self.setState({ phone: e.target.value }); },
      setAddress: function (e) { self.setState({ address: e.target.value }); },
      setNote: function (e) { self.setState({ note: e.target.value }); },
      err: s.err,
      send: function () {
        if (!s.name.trim() || !s.phone.trim()) { self.setState({ err: true }); return; }
        self.setState({ screen: 'done', cart: [], err: false, orderNo: String(1000 + Math.floor(Math.random() * 9000)) });
      },
      orderNo: s.orderNo
    };
  }
}
