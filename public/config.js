/*
 * config.js — adresa Cloudflare Worker-a (API).
 * Porudžbine i fotografije UVEK idu na Worker, osim kad se aplikacija otvori
 * direktno sa adrese Worker-a (ili lokalno za testiranje).
 * Tako slanje radi i sa GitHub Pages, i sa sopstvenim domenom.
 */
(function () {
  var API_BASE = 'https://ivanamedjesi.ivanamedjesiapp.workers.dev';
  var host = location.hostname.toLowerCase();
  var apiHost = API_BASE.replace(/^https?:\/\//, '').replace(/[\/:].*$/, '').toLowerCase();
  var same = host === apiHost || host === 'localhost' || host === '127.0.0.1' || location.port === '8787';
  window.IM_API_BASE = same ? '' : API_BASE.replace(/\/+$/, '');
})();
