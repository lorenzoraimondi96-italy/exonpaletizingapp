/* Disegno strato (vista dall'alto, modificabile) e pila (vista laterale). Compatibile Chromium 74. */
'use strict';

function footprintOf(box, rot) {
  var r = ((rot % 180) + 180) % 180;
  return r === 90 ? { dx: box.width, dy: box.length } : { dx: box.length, dy: box.width };
}

function LayerCanvas(canvas, opts) {
  this.c = canvas;
  this.o = opts;
  this.sel = -1;
  this.drag = null;
  var self = this;
  if (opts.editable) {
    canvas.addEventListener('pointerdown', function (e) { self._down(e); });
    canvas.addEventListener('pointermove', function (e) { self._move(e); });
    canvas.addEventListener('pointerup', function (e) { self._up(e); });
    canvas.addEventListener('pointercancel', function (e) { self._up(e); });
    canvas.addEventListener('dblclick', function (e) { self._dbl(e); });
  }
  window.addEventListener('resize', function () { self.draw(); });
}

LayerCanvas.prototype.set = function (patch) {
  var self = this;
  Object.keys(patch).forEach(function (k) { self.o[k] = patch[k]; });
  this.draw();
};

LayerCanvas.prototype._geom = function () {
  var o = this.o;
  var margin = Math.max(60, (o.overhang || 0) + 60);
  var W = this.c.clientWidth || 600;
  var spanX = o.pallet.length + 2 * margin;
  var spanY = o.pallet.width + 2 * margin;
  var s = W / spanX;
  var H = Math.min(spanY * s, (o.maxHeight || 520));
  s = Math.min(s, H / spanY);
  return { s: s, margin: margin, W: W, H: spanY * s, offX: (W - spanX * s) / 2 };
};

LayerCanvas.prototype.toPx = function (x, y) {
  var g = this.g;
  return [g.offX + (x + g.margin) * g.s, g.H - (y + g.margin) * g.s];
};
LayerCanvas.prototype.toMm = function (px, py) {
  var g = this.g;
  return [(px - g.offX) / g.s - g.margin, (g.H - py) / g.s - g.margin];
};

LayerCanvas.prototype.draw = function () {
  var o = this.o;
  if (!o.pallet || !o.box) return;
  this.g = this._geom();
  var g = this.g;
  var dpr = window.devicePixelRatio || 1;
  this.c.width = Math.round(g.W * dpr);
  this.c.height = Math.round(g.H * dpr);
  this.c.style.height = g.H + 'px';
  var ctx = this.c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, g.W, g.H);

  // pallet
  var p0 = this.toPx(0, o.pallet.width);
  ctx.fillStyle = '#e8d2ae';
  ctx.strokeStyle = '#9c7a48';
  ctx.lineWidth = 2;
  ctx.fillRect(p0[0], p0[1], o.pallet.length * g.s, o.pallet.width * g.s);
  ctx.strokeRect(p0[0], p0[1], o.pallet.length * g.s, o.pallet.width * g.s);
  if (o.startCorner !== undefined) {
    var cs = [[0, 0], [o.pallet.length, 0], [o.pallet.length, o.pallet.width], [0, o.pallet.width]][o.startCorner || 0];
    var cp = this.toPx(cs[0], cs[1]);
    ctx.fillStyle = '#0b6bcb';
    ctx.beginPath(); ctx.arc(cp[0], cp[1], 6, 0, Math.PI * 2); ctx.fill();
  }

  var boxes = o.boxes || [];
  var done = o.doneCount === undefined ? -1 : o.doneCount;
  for (var i = 0; i < boxes.length; i++) {
    var b = boxes[i];
    var f = footprintOf(o.box, b.rot || 0);
    var tl = this.toPx(b.x - f.dx / 2, b.y + f.dy / 2);
    var fill = o.ghost ? 'rgba(217,163,95,.35)' : '#d9a35f';
    if (done >= 0) fill = i < done ? '#8fb98a' : (i === done ? '#f3c623' : 'rgba(217,163,95,.45)');
    ctx.fillStyle = fill;
    ctx.fillRect(tl[0], tl[1], f.dx * g.s, f.dy * g.s);
    ctx.strokeStyle = i === this.sel ? '#0b6bcb' : '#6b4f2a';
    ctx.lineWidth = i === this.sel ? 3 : 1;
    ctx.strokeRect(tl[0] + 0.5, tl[1] + 0.5, f.dx * g.s - 1, f.dy * g.s - 1);
    // linea lungo la lunghezza della scatola (orientamento)
    var c = this.toPx(b.x, b.y);
    var horiz = f.dx === o.box.length;
    ctx.strokeStyle = 'rgba(60,40,20,.5)'; ctx.lineWidth = 1;
    ctx.beginPath();
    if (horiz) { ctx.moveTo(tl[0] + 6, c[1]); ctx.lineTo(tl[0] + f.dx * g.s - 6, c[1]); }
    else { ctx.moveTo(c[0], tl[1] + 6); ctx.lineTo(c[0], tl[1] + f.dy * g.s - 6); }
    ctx.stroke();
    if (!o.ghost) {
      ctx.fillStyle = '#1c2430';
      ctx.font = 'bold ' + Math.max(11, Math.min(18, f.dy * g.s / 3)) + 'px sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), c[0], c[1] - (horiz ? 8 : 0));
      ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
    }
  }
  // assi UCS pallet
  var org = this.toPx(0, 0);
  ctx.strokeStyle = '#c53030'; ctx.fillStyle = '#c53030'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(org[0], org[1]); ctx.lineTo(org[0] + 50, org[1]); ctx.stroke();
  ctx.font = '12px sans-serif'; ctx.fillText('X', org[0] + 54, org[1] + 4);
  ctx.strokeStyle = '#1d8a4e'; ctx.fillStyle = '#1d8a4e';
  ctx.beginPath(); ctx.moveTo(org[0], org[1]); ctx.lineTo(org[0], org[1] - 50); ctx.stroke();
  ctx.fillText('Y', org[0] - 4, org[1] - 54);
};

LayerCanvas.prototype._hit = function (mx, my) {
  var boxes = this.o.boxes || [];
  for (var i = boxes.length - 1; i >= 0; i--) {
    var b = boxes[i];
    var f = footprintOf(this.o.box, b.rot || 0);
    if (Math.abs(mx - b.x) <= f.dx / 2 && Math.abs(my - b.y) <= f.dy / 2) return i;
  }
  return -1;
};

LayerCanvas.prototype._evMm = function (e) {
  var r = this.c.getBoundingClientRect();
  return this.toMm(e.clientX - r.left, e.clientY - r.top);
};

LayerCanvas.prototype._down = function (e) {
  var m = this._evMm(e);
  var i = this._hit(m[0], m[1]);
  this.sel = i;
  if (i >= 0) {
    var b = this.o.boxes[i];
    this.drag = { i: i, dx: m[0] - b.x, dy: m[1] - b.y, moved: false };
    this.c.setPointerCapture(e.pointerId);
  }
  this.draw();
  if (this.o.onSelect) this.o.onSelect(i);
};

LayerCanvas.prototype._move = function (e) {
  if (!this.drag) return;
  var m = this._evMm(e);
  var b = this.o.boxes[this.drag.i];
  var x = Math.round((m[0] - this.drag.dx) / 5) * 5;
  var y = Math.round((m[1] - this.drag.dy) / 5) * 5;
  var snapped = this._snap(this.drag.i, x, y);
  b.x = snapped[0]; b.y = snapped[1];
  this.drag.moved = true;
  this.draw();
};

/** Aggancio ai bordi del pallet e delle altre scatole (tolleranza 15 mm) */
LayerCanvas.prototype._snap = function (idx, x, y) {
  var o = this.o, tol = 15;
  var b = o.boxes[idx];
  var f = footprintOf(o.box, b.rot || 0);
  var xs = [0, o.pallet.length], ys = [0, o.pallet.width];
  o.boxes.forEach(function (q, j) {
    if (j === idx) return;
    var g = footprintOf(o.box, q.rot || 0);
    xs.push(q.x - g.dx / 2, q.x + g.dx / 2);
    ys.push(q.y - g.dy / 2, q.y + g.dy / 2);
  });
  var bestX = null, bestY = null;
  xs.forEach(function (c) {
    [x - f.dx / 2, x + f.dx / 2].forEach(function (edge, k) {
      var d = c - edge;
      if (Math.abs(d) < tol && (bestX === null || Math.abs(d) < Math.abs(bestX))) bestX = d;
    });
  });
  ys.forEach(function (c) {
    [y - f.dy / 2, y + f.dy / 2].forEach(function (edge) {
      var d = c - edge;
      if (Math.abs(d) < tol && (bestY === null || Math.abs(d) < Math.abs(bestY))) bestY = d;
    });
  });
  return [Math.round((x + (bestX || 0)) * 10) / 10, Math.round((y + (bestY || 0)) * 10) / 10];
};

LayerCanvas.prototype._up = function () {
  if (this.drag && this.drag.moved && this.o.onChange) this.o.onChange();
  this.drag = null;
};

LayerCanvas.prototype._dbl = function (e) {
  var m = this._evMm(e);
  var i = this._hit(m[0], m[1]);
  if (i < 0) return;
  var b = this.o.boxes[i];
  b.rot = ((b.rot || 0) + 90) % 360;
  this.sel = i;
  this.draw();
  if (this.o.onChange) this.o.onChange();
};

/* -------------------- vista laterale pila -------------------- */
function drawStack(canvas, recipe, tasks, doneCount) {
  var dpr = window.devicePixelRatio || 1;
  var W = canvas.clientWidth || 300;
  var totalH = (recipe.pallet.height || 0) + (tasks.length ? tasks[tasks.length - 1].topZ : 0);
  var maxH = Math.max(totalH, recipe.pallet.maxHeight || 0, 500);
  var H = 260;
  var s = Math.min((W - 40) / (recipe.pallet.length + 200), (H - 20) / maxH);
  canvas.width = W * dpr; canvas.height = H * dpr; canvas.style.height = H + 'px';
  var ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  var x0 = (W - recipe.pallet.length * s) / 2;
  var y0 = H - 10;
  ctx.fillStyle = '#9c7a48';
  ctx.fillRect(x0, y0 - recipe.pallet.height * s, recipe.pallet.length * s, recipe.pallet.height * s);
  var base = y0 - recipe.pallet.height * s;
  if (recipe.pallet.maxHeight) {
    var ym = y0 - recipe.pallet.maxHeight * s;
    ctx.strokeStyle = '#c53030'; ctx.setLineDash([5, 4]);
    ctx.beginPath(); ctx.moveTo(10, ym); ctx.lineTo(W - 10, ym); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#c53030'; ctx.font = '11px sans-serif'; ctx.textAlign = 'right';
    ctx.fillText('h max ' + recipe.pallet.maxHeight, W - 12, ym - 3); ctx.textAlign = 'start';
  }
  // un rettangolo per strato / interfalda
  var drawn = {};
  tasks.forEach(function (t, i) {
    var key = t.kind + ':' + t.baseZ;
    if (drawn[key] !== undefined && t.kind === 'box') {
      if (i < doneCount) drawn[key].done++;
      return;
    }
    drawn[key] = { t: t, done: i < doneCount ? 1 : 0, n: t.kind === 'box' ? t.boxesInLayer : 1 };
  });
  Object.keys(drawn).forEach(function (k) {
    var d = drawn[k], t = d.t;
    var h = Math.max(t.kind === 'sheet' ? 3 : 1, (t.topZ - t.baseZ) * s);
    var yTop = base - t.baseZ * s - h;
    if (t.kind === 'sheet') ctx.fillStyle = d.done ? '#7f8fa6' : '#b8c4d6';
    else ctx.fillStyle = d.done >= d.n ? '#8fb98a' : (d.done > 0 ? '#f3c623' : '#e2c08f');
    ctx.fillRect(x0, yTop, recipe.pallet.length * s, Math.max(1, h));
    ctx.strokeStyle = 'rgba(0,0,0,.25)';
    ctx.strokeRect(x0 + 0.5, yTop + 0.5, recipe.pallet.length * s - 1, Math.max(1, h) - 1);
  });
  ctx.fillStyle = '#1c2430'; ctx.font = '12px sans-serif';
  ctx.fillText('Altezza totale ' + Math.round(totalH) + ' mm', 10, H - 14);
}
