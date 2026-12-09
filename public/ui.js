/* Utilità UI - compatibile Chromium 74 (browser della JAKA App): niente ?. e ?? */
'use strict';

var UI = (function () {
  function h(tag, attrs) {
    var el = document.createElement(tag);
    var a = attrs || {};
    Object.keys(a).forEach(function (k) {
      var v = a[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.indexOf('on') === 0 && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'style' && typeof v === 'object') Object.keys(v).forEach(function (s) { el.style[s] = v[s]; });
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { append(el, x); }); return; }
    if (typeof c === 'string' || typeof c === 'number') el.appendChild(document.createTextNode(String(c)));
    else el.appendChild(c);
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

  function api(method, url, body) {
    var opts = { method: method, headers: {} };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(url, opts).then(function (r) {
      var ct = r.headers.get('content-type') || '';
      var p = ct.indexOf('json') >= 0 ? r.json() : r.text();
      return p.then(function (data) {
        if (!r.ok) throw new Error((data && data.error) || ('Errore ' + r.status));
        return data;
      });
    });
  }

  var toastTimer = null;
  function toast(msg, isErr) {
    var t = document.getElementById('toast');
    t.textContent = msg;
    t.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'toast'; }, isErr ? 5000 : 2500);
  }
  function fail(e) { toast(e && e.message ? e.message : String(e), true); }

  function confirmBox(text) {
    return new Promise(function (resolve) {
      var m = document.getElementById('modal');
      var box = clear(document.getElementById('modal-box'));
      var close = function (v) { m.className = 'modal hidden'; resolve(v); };
      append(box, [
        h('p', { text: text }),
        h('div', { class: 'row' }, h('span', { class: 'spacer' }),
          h('button', { class: 'btn', text: 'Annulla', onclick: function () { close(false); } }),
          h('button', { class: 'btn primary', text: 'Conferma', onclick: function () { close(true); } })),
      ]);
      m.className = 'modal';
    });
  }

  /* --------- campi collegati a un oggetto (binding semplice) --------- */
  function getPath(obj, path) {
    return path.split('.').reduce(function (o, k) { return o === undefined || o === null ? undefined : o[k]; }, obj);
  }
  function setPath(obj, path, v) {
    var ks = path.split('.');
    var o = obj;
    for (var i = 0; i < ks.length - 1; i++) { if (o[ks[i]] === undefined) o[ks[i]] = {}; o = o[ks[i]]; }
    o[ks[ks.length - 1]] = v;
  }

  function num(obj, path, label, opts) {
    var o = opts || {};
    var input = h('input', { type: 'number', step: o.step || 'any', value: getPath(obj, path) });
    if (o.width) input.style.width = o.width;
    input.addEventListener('change', function () {
      var v = parseFloat(input.value);
      if (!isFinite(v)) { input.value = getPath(obj, path); return; }
      setPath(obj, path, v);
      if (o.onchange) o.onchange(v);
    });
    return h('label', { class: 'f' }, label, input);
  }
  function text(obj, path, label, opts) {
    var o = opts || {};
    var input = h('input', { type: 'text', value: getPath(obj, path) || '' });
    if (o.readonly) input.readOnly = true;
    input.addEventListener('change', function () { setPath(obj, path, input.value); if (o.onchange) o.onchange(input.value); });
    return h('label', { class: 'f' + (o.wide ? ' wide' : '') }, label, input);
  }
  function chk(obj, path, label, onchange) {
    var input = h('input', { type: 'checkbox', checked: !!getPath(obj, path) });
    input.addEventListener('change', function () { setPath(obj, path, input.checked); if (onchange) onchange(input.checked); });
    return h('label', { class: 'chk' }, input, label);
  }
  function sel(obj, path, label, options, onchange) {
    var s = h('select');
    var cur = getPath(obj, path);
    options.forEach(function (op) {
      var o = h('option', { value: String(op[0]), text: op[1] });
      if (String(op[0]) === String(cur)) o.selected = true;
      s.appendChild(o);
    });
    s.addEventListener('change', function () {
      var raw = s.value;
      var v = typeof options[0][0] === 'number' ? Number(raw) : raw;
      setPath(obj, path, v);
      if (onchange) onchange(v);
    });
    return h('label', { class: 'f' }, label, s);
  }

  var IO_TYPES = [[0, 'Quadro (cabinet)'], [1, 'Utensile (TIO)'], [2, 'Estesi'], [4, 'Modbus'], [5, 'Profinet'], [6, 'EtherNet/IP']];
  function ioField(obj, path, label, withEnable) {
    var io = getPath(obj, path);
    var parts = [h('b', { text: label, style: { minWidth: '170px' } })];
    if (withEnable !== false) parts.push(chk(io, 'enabled', 'usa'));
    parts.push(sel(io, 'type', 'Tipo', IO_TYPES));
    parts.push(num(io, 'index', 'Indice (da 0)', { step: 1, width: '80px' }));
    return h('div', { class: 'row' }, parts);
  }

  function fmtPose(p) {
    if (!p) return '-';
    return '[' + p.map(function (v) { return (Math.round(v * 10) / 10).toFixed(1); }).join(', ') + ']';
  }

  /** Editor posa: 6 campi + pulsanti "leggi robot" e "applica" */
  function poseEditor(initial, onApply, opts) {
    var o = opts || {};
    var inputs = [];
    var names = ['X', 'Y', 'Z', 'Rx', 'Ry', 'Rz'];
    var row = h('div', { class: 'row' });
    names.forEach(function (n, i) {
      var inp = h('input', { type: 'number', step: 'any', class: 'pose', value: initial ? initial[i] : 0 });
      inputs.push(inp);
      row.appendChild(h('label', { class: 'f', style: { minWidth: '84px' } }, n, inp));
    });
    var read = h('button', { class: 'btn', text: o.readLabel || 'Leggi posizione robot' });
    read.addEventListener('click', function () {
      api('GET', '/api/robot/pose').then(function (r) {
        r.pose.forEach(function (v, i) { inputs[i].value = v; });
        if (r.warnings && r.warnings.length) toast(r.warnings.join(' - '), true);
      }).catch(fail);
    });
    var apply = h('button', { class: 'btn primary', text: o.applyLabel || 'Salva punto' });
    apply.addEventListener('click', function () {
      var pose = inputs.map(function (x) { return parseFloat(x.value); });
      if (pose.some(function (v) { return !isFinite(v); })) return toast('Posa non valida', true);
      onApply(pose);
    });
    return h('div', null, row, h('div', { class: 'row' }, read, apply));
  }

  return { h: h, clear: clear, append: append, api: api, toast: toast, fail: fail, confirm: confirmBox,
    num: num, text: text, chk: chk, sel: sel, ioField: ioField, poseEditor: poseEditor, fmtPose: fmtPose,
    getPath: getPath, setPath: setPath, IO_TYPES: IO_TYPES };
})();
