/*
 * dc-lite.js — mali renderer za šablon aplikacije.
 * Čita <template id="tpl"> (sa {{ }} rupama, <sc-if> i <sc-for>) i klasu Component
 * (extends DCLogic) i iscrtava ih u #app. Bez spoljnih biblioteka.
 */
(function () {
  'use strict';

  var HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;
  var WHOLE = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/;

  function lookup(scope, path) {
    path = path.trim();
    if (path === 'true') return true;
    if (path === 'false') return false;
    if (path === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
    if (/^(['"]).*\1$/.test(path)) return path.slice(1, -1);
    var parts = path.split('.');
    var v = scope[parts[0]];
    for (var i = 1; i < parts.length; i++) {
      if (v == null) return undefined;
      v = v[parts[i]];
    }
    return v;
  }

  function interpolate(str, scope) {
    return str.replace(HOLE, function (_, p) {
      var v = lookup(scope, p);
      return v == null ? '' : String(v);
    });
  }

  function eventName(attr, el) {
    var n = attr.slice(2);
    if (n === 'change') {
      var t = (el.getAttribute('type') || '').toLowerCase();
      if (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && t !== 'file' && t !== 'checkbox' && t !== 'radio')) return 'input';
    }
    return n;
  }

  function processAttrs(el, scope, refs) {
    var attrs = Array.prototype.slice.call(el.attributes);
    for (var i = 0; i < attrs.length; i++) {
      var name = attrs[i].name, raw = attrs[i].value;
      if (raw.indexOf('{{') === -1) continue;
      var m = raw.match(WHOLE);
      if (m) {
        var v = lookup(scope, m[1]);
        if (name.indexOf('on') === 0 && name.length > 2) {
          el.removeAttribute(name);
          if (typeof v === 'function') el.addEventListener(eventName(name, el), v);
          continue;
        }
        if (name === 'ref') {
          el.removeAttribute(name);
          if (typeof v === 'function') refs.push([v, el]);
          continue;
        }
        if (name === 'value' && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
          el.removeAttribute(name);
          el.value = v == null ? '' : String(v);
          continue;
        }
        if (v === false || v == null) el.removeAttribute(name);
        else el.setAttribute(name, String(v));
      } else {
        el.setAttribute(name, interpolate(raw, scope));
      }
    }
  }

  function processChildren(parent, scope, refs) {
    var kids = Array.prototype.slice.call(parent.childNodes);
    for (var i = 0; i < kids.length; i++) processNode(kids[i], scope, refs);
  }

  function unwrap(el) {
    var p = el.parentNode;
    while (el.firstChild) p.insertBefore(el.firstChild, el);
    p.removeChild(el);
  }

  function processNode(node, scope, refs) {
    if (node.nodeType === 3) {
      if (node.nodeValue.indexOf('{{') !== -1) node.nodeValue = interpolate(node.nodeValue, scope);
      return;
    }
    if (node.nodeType !== 1) return;
    var tag = node.tagName.toLowerCase();

    if (tag === 'sc-if') {
      var raw = node.getAttribute('value') || '';
      var m = raw.match(WHOLE);
      var ok = m ? lookup(scope, m[1]) : raw;
      if (ok) { processChildren(node, scope, refs); unwrap(node); }
      else node.parentNode.removeChild(node);
      return;
    }

    if (tag === 'sc-for') {
      var lm = (node.getAttribute('list') || '').match(WHOLE);
      var list = lm ? lookup(scope, lm[1]) : [];
      var as = node.getAttribute('as') || 'item';
      var frag = document.createDocumentFragment();
      (list || []).forEach(function (item, idx) {
        var copy = node.cloneNode(true);
        var s = Object.create(scope);
        s[as] = item;
        s.$index = idx;
        processChildren(copy, s, refs);
        while (copy.firstChild) frag.appendChild(copy.firstChild);
      });
      node.parentNode.replaceChild(frag, node);
      return;
    }

    processAttrs(node, scope, refs);
    processChildren(node, scope, refs);
  }

  function DCLogic(props) {
    this.props = props || {};
    this.state = {};
  }
  DCLogic.prototype.setState = function (update) {
    var prev = Object.assign({}, this.state);
    var u = typeof update === 'function' ? update(this.state, this.props) : update;
    Object.assign(this.state, u || {});
    if (this.__render) {
      this.__render();
      if (typeof this.componentDidUpdate === 'function') this.componentDidUpdate(this.props, prev);
    }
  };
  DCLogic.prototype.forceUpdate = function () { if (this.__render) this.__render(); };

  function mount(Component, root, tpl, props) {
    var comp = new Component(props || {});
    var content = tpl.content;

    comp.__render = function () {
      // zapamti fokus i skrol da se ne izgube pri ponovnom iscrtavanju
      var fields = root.querySelectorAll('input, textarea');
      var active = document.activeElement, focusIdx = -1, selS = null, selE = null;
      for (var i = 0; i < fields.length; i++) if (fields[i] === active) focusIdx = i;
      if (focusIdx >= 0) { try { selS = active.selectionStart; selE = active.selectionEnd; } catch (e) {} }
      var scrolls = Array.prototype.map.call(root.querySelectorAll('.gb-scroll'), function (el) { return el.scrollTop; });

      var frag = content.cloneNode(true);
      var refs = [];
      processChildren(frag, comp.renderVals(), refs);
      root.innerHTML = '';
      root.appendChild(frag);
      refs.forEach(function (r) { r[0](r[1]); });

      root.querySelectorAll('.gb-scroll').forEach(function (el, i) { if (scrolls[i] != null) el.scrollTop = scrolls[i]; });
      if (focusIdx >= 0) {
        var f = root.querySelectorAll('input, textarea')[focusIdx];
        if (f) { f.focus(); try { if (selS != null) f.setSelectionRange(selS, selE); } catch (e) {} }
      }
    };

    root.addEventListener('submit', function (e) { e.preventDefault(); });
    comp.__render();
    if (typeof comp.componentDidMount === 'function') comp.componentDidMount();
    return comp;
  }

  window.DCLogic = DCLogic;
  window.DCLite = { mount: mount };
})();
