'use strict';
/**
 * Generazione e verifica degli schemi di strato (layer).
 *
 * Sistema pallet: origine nell'angolo del pallet (superficie), X lungo la LUNGHEZZA
 * del pallet, Y lungo la LARGHEZZA, Z verso l'alto.
 *
 * Una scatola nello strato: { x, y, rot }
 *   - x, y = centro scatola in mm nel sistema pallet
 *   - rot  = 0 | 90 | 180 | 270 (gradi attorno a Z pallet).
 *     rot 0  -> lunghezza scatola lungo X pallet
 *     rot 90 -> lunghezza scatola lungo Y pallet
 */

const EPS = 0.01;

function footprint(box, rot) {
  const r = ((rot % 180) + 180) % 180;
  return r === 90 ? { dx: box.width, dy: box.length } : { dx: box.length, dy: box.width };
}

/** Rettangolo occupato da una scatola posizionata */
function rectOf(item, box) {
  const f = footprint(box, item.rot);
  return { x0: item.x - f.dx / 2, x1: item.x + f.dx / 2, y0: item.y - f.dy / 2, y1: item.y + f.dy / 2 };
}

function round1(v) { return Math.round(v * 10) / 10; }

/**
 * Griglia semplice con un orientamento.
 * Restituisce scatole centrate nell'area utile del pallet (pallet + sbordo).
 */
function gridLayer(pallet, box, opts) {
  const o = Object.assign({ rot: 0, gap: 0, overhang: 0 }, opts || {});
  const f = footprint(box, o.rot);
  const areaX = pallet.length + 2 * o.overhang;
  const areaY = pallet.width + 2 * o.overhang;
  const nx = Math.floor((areaX + o.gap) / (f.dx + o.gap) + 1e-9);
  const ny = Math.floor((areaY + o.gap) / (f.dy + o.gap) + 1e-9);
  const usedX = nx * f.dx + Math.max(0, nx - 1) * o.gap;
  const usedY = ny * f.dy + Math.max(0, ny - 1) * o.gap;
  const x0 = (pallet.length - usedX) / 2;
  const y0 = (pallet.width - usedY) / 2;
  const boxes = [];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      boxes.push({
        x: round1(x0 + f.dx / 2 + i * (f.dx + o.gap)),
        y: round1(y0 + f.dy / 2 + j * (f.dy + o.gap)),
        rot: o.rot,
      });
    }
  }
  return boxes;
}

/** Numero di scatole che entrano in una fascia (w x h) con orientamento rot */
function countFit(w, h, f, gap) {
  const nx = Math.floor((w + gap) / (f.dx + gap) + 1e-9);
  const ny = Math.floor((h + gap) / (f.dy + gap) + 1e-9);
  return { nx: Math.max(0, nx), ny: Math.max(0, ny), n: Math.max(0, nx) * Math.max(0, ny) };
}

/**
 * Schema misto a due blocchi: una fascia con scatole a 0°, il resto a 90°.
 * Prova tutte le divisioni lungo X e lungo Y e tiene quella con più scatole.
 */
function mixedLayer(pallet, box, opts) {
  const o = Object.assign({ gap: 0, overhang: 0 }, opts || {});
  const W = pallet.length + 2 * o.overhang;
  const H = pallet.width + 2 * o.overhang;
  const fA = footprint(box, 0);
  const fB = footprint(box, 90);
  let best = null;

  const consider = (cand) => {
    if (!best || cand.n > best.n || (cand.n === best.n && cand.mixed < best.mixed)) best = cand;
  };

  // Divisione lungo X: [0..a] orientamento A, [a..W] orientamento B (e viceversa)
  [[fA, 0, fB, 90], [fB, 90, fA, 0]].forEach(([f1, r1, f2, r2]) => {
    for (let k = 0; ; k++) {
      const a = k === 0 ? 0 : k * f1.dx + (k - 1) * o.gap;
      if (a > W + EPS) break;
      const rest = k === 0 ? W : W - a - o.gap;
      const c1 = k === 0 ? { nx: 0, ny: 0, n: 0 } : countFit(a, H, f1, o.gap);
      const c2 = rest > 0 ? countFit(rest, H, f2, o.gap) : { nx: 0, ny: 0, n: 0 };
      consider({ n: c1.n + c2.n, mixed: c1.n > 0 && c2.n > 0 ? 1 : 0, axis: 'x', k, f1, r1, f2, r2, c1, c2 });
    }
    // Divisione lungo Y
    for (let k = 0; ; k++) {
      const a = k === 0 ? 0 : k * f1.dy + (k - 1) * o.gap;
      if (a > H + EPS) break;
      const rest = k === 0 ? H : H - a - o.gap;
      const c1 = k === 0 ? { nx: 0, ny: 0, n: 0 } : countFit(W, a, f1, o.gap);
      const c2 = rest > 0 ? countFit(W, rest, f2, o.gap) : { nx: 0, ny: 0, n: 0 };
      consider({ n: c1.n + c2.n, mixed: c1.n > 0 && c2.n > 0 ? 1 : 0, axis: 'y', k, f1, r1, f2, r2, c1, c2 });
    }
  });

  if (!best || best.n === 0) return [];
  const boxes = [];
  const b = best;
  if (b.axis === 'x') {
    const w1 = b.c1.nx * b.f1.dx + Math.max(0, b.c1.nx - 1) * o.gap;
    const w2 = b.c2.nx * b.f2.dx + Math.max(0, b.c2.nx - 1) * o.gap;
    const totalW = w1 + w2 + (b.c1.n && b.c2.n ? o.gap : 0);
    let x = (pallet.length - totalW) / 2;
    const place = (c, f, r) => {
      const hUsed = c.ny * f.dy + Math.max(0, c.ny - 1) * o.gap;
      const y0 = (pallet.width - hUsed) / 2;
      for (let i = 0; i < c.nx; i++) {
        for (let j = 0; j < c.ny; j++) {
          boxes.push({ x: round1(x + f.dx / 2 + i * (f.dx + o.gap)), y: round1(y0 + f.dy / 2 + j * (f.dy + o.gap)), rot: r });
        }
      }
      if (c.nx > 0) x += c.nx * f.dx + c.nx * o.gap;
    };
    place(b.c1, b.f1, b.r1);
    place(b.c2, b.f2, b.r2);
  } else {
    const h1 = b.c1.ny * b.f1.dy + Math.max(0, b.c1.ny - 1) * o.gap;
    const h2 = b.c2.ny * b.f2.dy + Math.max(0, b.c2.ny - 1) * o.gap;
    const totalH = h1 + h2 + (b.c1.n && b.c2.n ? o.gap : 0);
    let y = (pallet.width - totalH) / 2;
    const place = (c, f, r) => {
      const wUsed = c.nx * f.dx + Math.max(0, c.nx - 1) * o.gap;
      const x0 = (pallet.length - wUsed) / 2;
      for (let j = 0; j < c.ny; j++) {
        for (let i = 0; i < c.nx; i++) {
          boxes.push({ x: round1(x0 + f.dx / 2 + i * (f.dx + o.gap)), y: round1(y + f.dy / 2 + j * (f.dy + o.gap)), rot: r });
        }
      }
      if (c.ny > 0) y += c.ny * f.dy + c.ny * o.gap;
    };
    place(b.c1, b.f1, b.r1);
    place(b.c2, b.f2, b.r2);
  }
  return boxes;
}

/** Strato specchiato (per incrocio tra strati) */
function mirrorLayer(boxes, pallet, mode) {
  const m = mode || 'xy';
  return boxes.map((b) => {
    let x = b.x, y = b.y, rot = b.rot;
    if (m === 'x' || m === 'xy') x = pallet.length - x;
    if (m === 'y' || m === 'xy') y = pallet.width - y;
    if (m === 'xy') rot = (rot + 180) % 360;
    return { x: round1(x), y: round1(y), rot };
  });
}

/**
 * Ordina le scatole per il deposito: prima le più lontane dall'angolo "di uscita"
 * in modo che il robot non urti le scatole già posate.
 * startCorner: 0=(0,0) 1=(L,0) 2=(L,W) 3=(0,W) -> angolo da cui si INIZIA a riempire.
 */
function sortForPlacement(boxes, pallet, startCorner) {
  const c = cornerPoint(pallet, startCorner || 0);
  return boxes.slice().sort((a, b) => {
    const da = Math.abs(a.x - c.x) + Math.abs(a.y - c.y);
    const db = Math.abs(b.x - c.x) + Math.abs(b.y - c.y);
    if (Math.abs(da - db) > EPS) return da - db;
    return Math.abs(a.y - c.y) - Math.abs(b.y - c.y);
  });
}

function cornerPoint(pallet, idx) {
  switch (idx) {
    case 1: return { x: pallet.length, y: 0 };
    case 2: return { x: pallet.length, y: pallet.width };
    case 3: return { x: 0, y: pallet.width };
    default: return { x: 0, y: 0 };
  }
}

/**
 * Verifica uno strato: sovrapposizioni e sbordo oltre il consentito.
 * Ritorna un array di messaggi (vuoto = ok).
 */
function validateLayer(boxes, pallet, box, overhang) {
  const errs = [];
  const ov = overhang || 0;
  const rects = boxes.map((b) => rectOf(b, box));
  rects.forEach((r, i) => {
    if (r.x0 < -ov - EPS || r.y0 < -ov - EPS || r.x1 > pallet.length + ov + EPS || r.y1 > pallet.width + ov + EPS) {
      errs.push(`Scatola ${i + 1} fuori dal pallet (sbordo massimo ${ov} mm)`);
    }
    for (let j = i + 1; j < rects.length; j++) {
      const q = rects[j];
      if (r.x0 < q.x1 - EPS && q.x0 < r.x1 - EPS && r.y0 < q.y1 - EPS && q.y0 < r.y1 - EPS) {
        errs.push(`Scatole ${i + 1} e ${j + 1} sovrapposte`);
      }
    }
  });
  return errs;
}

/**
 * Genera uno strato secondo il tipo richiesto.
 * type: 'column0' | 'column90' | 'columnBest' | 'mixed'
 */
function generateLayer(type, pallet, box, opts) {
  switch (type) {
    case 'column0': return gridLayer(pallet, box, Object.assign({}, opts, { rot: 0 }));
    case 'column90': return gridLayer(pallet, box, Object.assign({}, opts, { rot: 90 }));
    case 'columnBest': {
      const a = gridLayer(pallet, box, Object.assign({}, opts, { rot: 0 }));
      const b = gridLayer(pallet, box, Object.assign({}, opts, { rot: 90 }));
      return b.length > a.length ? b : a;
    }
    case 'mixed': return mixedLayer(pallet, box, opts);
    default: throw new Error(`Tipo di schema sconosciuto: ${type}`);
  }
}

module.exports = {
  footprint, rectOf, gridLayer, mixedLayer, mirrorLayer, sortForPlacement,
  validateLayer, generateLayer, cornerPoint,
};
