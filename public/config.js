/*
 * config.js — adresa Cloudflare Worker-a (API).
 * Kad se aplikacija ili admin otvore sa GitHub Pages (*.github.io), svi pozivi idu na API_BASE.
 * Kad se otvore direktno sa Worker adrese, koristi se ista adresa (prazan prefiks).
 */
(function () {
  var API_BASE = 'https://ivanamedjesi.ivanamedjesiapp.workers.dev';
  var remote = /\.github\.io$/i.test(location.hostname);
  window.IM_API_BASE = remote ? API_BASE.replace(/\/+$/, '') : '';
})();
