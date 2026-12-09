/**
 * Cinematica dei robot JAKA a partire dal modello URDF ufficiale (convertito in public/models/jaka/<id>.json).
 * - fk(joints): posa della flangia [x,y,z,rx,ry,rz] (mm, gradi, RPY come geometry.js) dai giunti in gradi.
 * - ik(pose, seed): giunti in gradi che portano la flangia alla posa (metodo numerico con smorzamento).
 * I giunti sono quelli del controller JAKA (joint_actual_position, gradi): il driver ROS ufficiale JAKA
 * li passa al modello URDF così come sono, senza offset.
 * Scritto in ES5 con involucro UMD: gira in Node (simulatore) e nel browser (HMI, Chromium 74).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Kinematics = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var D = Math.PI / 180;

  function mul(a, b) { // matrici 4x4 riga per riga (array di 16)
    var r = new Array(16);
    for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) {
      r[i * 4 + j] = a[i * 4] * b[j] + a[i * 4 + 1] * b[4 + j] + a[i * 4 + 2] * b[8 + j] + a[i * 4 + 3] * b[12 + j];
    }
    return r;
  }
  /** rpy in radianti, R = Rz(y) Ry(p) Rx(r) (URDF e JAKA) */
  function rpyMat(r, p, y, t) {
    var cr = Math.cos(r), sr = Math.sin(r), cp = Math.cos(p), sp = Math.sin(p), cy = Math.cos(y), sy = Math.sin(y);
    t = t || [0, 0, 0];
    return [
      cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr, t[0],
      sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr, t[1],
      -sp, cp * sr, cp * cr, t[2],
      0, 0, 0, 1];
  }
  function axisMat(ax, q) {
    var x = ax[0], y = ax[1], z = ax[2], c = Math.cos(q), s = Math.sin(q), C = 1 - c;
    return [
      c + x * x * C, x * y * C - z * s, x * z * C + y * s, 0,
      y * x * C + z * s, c + y * y * C, y * z * C - x * s, 0,
      z * x * C - y * s, z * y * C + x * s, c + z * z * C, 0,
      0, 0, 0, 1];
  }
  function matToPose(m) { // mm e gradi
    var r20 = m[8], ry, rx, rz;
    if (Math.abs(r20) < 0.999999) {
      ry = Math.asin(-r20); rx = Math.atan2(m[9], m[10]); rz = Math.atan2(m[4], m[0]);
    } else {
      ry = r20 < 0 ? Math.PI / 2 : -Math.PI / 2; rz = 0; rx = Math.atan2(-m[6], m[5]);
    }
    return [m[3] * 1000, m[7] * 1000, m[11] * 1000, rx / D, ry / D, rz / D];
  }
  function poseToMat(p) {
    return rpyMat(p[3] * D, p[4] * D, p[5] * D, [p[0] / 1000, p[1] / 1000, p[2] / 1000]);
  }

  function Robot(model) {
    this.model = model;
    this.base = rpyMat(model.base[3], model.base[4], model.base[5], model.base.slice(0, 3));
    this.fixed = model.joints.map(function (j) { return rpyMat(j.rpy[0], j.rpy[1], j.rpy[2], j.xyz); });
    this.limits = model.joints.map(function (j) { return [j.limit[0] / D, j.limit[1] / D]; });
  }
  /** matrici di ogni link (base compresa) in metri, giunti in gradi */
  Robot.prototype.frames = function (q) {
    var T = this.base, out = [T];
    for (var i = 0; i < 6; i++) {
      T = mul(mul(T, this.fixed[i]), axisMat(this.model.joints[i].axis, (q[i] || 0) * D));
      out.push(T);
    }
    return out;
  };
  Robot.prototype.fkMat = function (q) { return this.frames(q)[6]; };
  Robot.prototype.fk = function (q) { return matToPose(this.fkMat(q)); };

  function err(T, G) { // errore 6D: posizione (m) e rotazione (vettore asse-angolo, rad)
    var e = [G[3] - T[3], G[7] - T[7], G[11] - T[11]];
    // R = G * T^T
    var R = [];
    for (var i = 0; i < 3; i++) for (var j = 0; j < 3; j++) R[i * 3 + j] = G[i * 4] * T[j * 4] + G[i * 4 + 1] * T[j * 4 + 1] + G[i * 4 + 2] * T[j * 4 + 2];
    var c = Math.max(-1, Math.min(1, (R[0] + R[4] + R[8] - 1) / 2)), a = Math.acos(c);
    var v = [R[7] - R[5], R[2] - R[6], R[3] - R[1]];
    var k;
    if (a < 1e-6) k = 0.5;
    else if (Math.PI - a < 1e-4) { // 180 gradi: asse dalla diagonale
      var x = Math.sqrt(Math.max(0, (R[0] + 1) / 2)), y = Math.sqrt(Math.max(0, (R[4] + 1) / 2)), z = Math.sqrt(Math.max(0, (R[8] + 1) / 2));
      if (R[1] < 0) y = -y; if (R[2] < 0) z = -z;
      return e.concat([x * a, y * a, z * a]);
    } else k = a / (2 * Math.sin(a));
    return e.concat([v[0] * k, v[1] * k, v[2] * k]);
  }
  function solve6(A, b) { // eliminazione di Gauss con pivot
    var n = 6, M = A.map(function (r, i) { return r.concat([b[i]]); });
    for (var c = 0; c < n; c++) {
      var p = c;
      for (var r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      var t = M[c]; M[c] = M[p]; M[p] = t;
      if (Math.abs(M[c][c]) < 1e-12) return null;
      for (r = c + 1; r < n; r++) {
        var f = M[r][c] / M[c][c];
        for (var k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    var x = new Array(n);
    for (var i = n - 1; i >= 0; i--) {
      var s = M[i][n];
      for (var j = i + 1; j < n; j++) s -= M[i][j] * x[j];
      x[i] = s / M[i][i];
    }
    return x;
  }

  /** Cinematica inversa numerica (minimi quadrati smorzati). Restituisce { q, ok, posErr (mm), rotErr (gradi) } */
  Robot.prototype.ikFrom = function (G, seed, opts) {
    opts = opts || {};
    var q = seed.slice(), lam = opts.lambda || 0.01, it = opts.iterations || 200, h = 1e-4 / D, self = this;
    var e = err(this.fkMat(q), G), en = norm2(e);
    for (var n = 0; n < it; n++) {
      var pe = Math.sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2]), re = Math.sqrt(e[3] * e[3] + e[4] * e[4] + e[5] * e[5]);
      if (pe < 1e-5 && re < 1e-4) break;
      // jacobiano numerico (gradi -> m e rad)
      var J = [[], [], [], [], [], []], T0 = this.fkMat(q);
      for (var j = 0; j < 6; j++) {
        var qq = q.slice(); qq[j] += h;
        var d = err(T0, this.fkMat(qq)); // variazione della posa per dq
        for (var i = 0; i < 6; i++) J[i][j] = d[i] / h;
      }
      // Levenberg-Marquardt: (J^T J + l^2 I) dq = J^T e, l si adatta ai progressi
      var JtJ = [], b = [];
      for (i = 0; i < 6; i++) {
        JtJ.push([]);
        var s = 0;
        for (var k = 0; k < 6; k++) s += J[k][i] * e[k];
        b.push(s);
        for (j = 0; j < 6; j++) {
          var t = 0;
          for (k = 0; k < 6; k++) t += J[k][i] * J[k][j];
          JtJ[i].push(t);
        }
      }
      var accepted = false;
      for (var tries = 0; tries < 6 && !accepted; tries++) {
        var A = JtJ.map(function (r, i2) { return r.map(function (v, j2) { return v + (i2 === j2 ? lam * lam : 0); }); });
        var dq = solve6(A, b);
        if (!dq) { lam *= 4; continue; }
        var mx = 0;
        for (i = 0; i < 6; i++) mx = Math.max(mx, Math.abs(dq[i]));
        var sc = mx > 15 ? 15 / mx : 1; // passo massimo 15 gradi
        var qn = q.map(function (v, i2) { return Math.max(self.limits[i2][0], Math.min(self.limits[i2][1], v + dq[i2] * sc)); });
        var e2 = err(this.fkMat(qn), G), en2 = norm2(e2);
        if (en2 < en) { q = qn; e = e2; en = en2; lam = Math.max(1e-5, lam * 0.4); accepted = true; } else lam *= 4;
      }
      if (!accepted) break;
    }
    var pe2 = Math.sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2]) * 1000;
    var re2 = Math.sqrt(e[3] * e[3] + e[4] * e[4] + e[5] * e[5]) / D;
    return { q: q, ok: pe2 < 0.5 && re2 < 0.1, posErr: pe2, rotErr: re2 };
  };
  function norm2(e) { return e[0] * e[0] + e[1] * e[1] + e[2] * e[2] + 0.04 * (e[3] * e[3] + e[4] * e[4] + e[5] * e[5]); }

  /** Posture di partenza tipiche (gradi) per un pallettizzatore: utensile verso il basso, gomito in alto,
   *  J1 rivolto verso il punto da raggiungere */
  Robot.prototype.seedsFor = function (pose) {
    var a = Math.atan2(pose[1], pose[0]) / D, out = [];
    [0, -15, 15, 180].forEach(function (o) {
      out.push([a + o, 90, -90, 90, 90, 0], [a + o, 110, -120, 100, 90, 0], [a + o, 70, -70, 90, 90, 0]);
    });
    out.push([0, 90, -90, 90, 90, 0], [0, 90, 90, 0, -90, 0]);
    return out.map(function (q) { q[0] = ((q[0] + 540) % 360) - 180; return q; });
  };

  /** quanto una postura si allontana da quella tipica di un pallettizzatore (gomito in alto, polso verso il basso) */
  function oddness(q) {
    var p = 0;
    if (q[1] < 10) p += (10 - q[1]) * 5; else if (q[1] > 170) p += (q[1] - 170) * 5;
    if (q[2] > -5) p += 200 + q[2] * 3;   // gomito ribaltato
    if (q[4] < 0) p += 150;                // polso girato
    return p;
  }

  /** pose: posa flangia (mm, gradi); seed: giunti attuali (gradi) per restare continui */
  Robot.prototype.ik = function (pose, seed) {
    var G = poseToMat(pose), best = null, bestCost = Infinity, lim = this.limits;
    // giro più corto: ogni giunto prende l'equivalente (±360) più vicino al valore attuale, nei limiti
    function wrap(r) {
      for (var j = 0; j < 6; j++) {
        var ref = seed ? seed[j] : 0, v = r.q[j];
        [-720, -360, 360, 720].forEach(function (k) {
          var c = r.q[j] + k;
          if (c >= lim[j][0] && c <= lim[j][1] && Math.abs(c - ref) < Math.abs(v - ref)) v = c;
        });
        r.q[j] = v;
      }
      return r;
    }
    function consider(r, from) {
      wrap(r);
      if (!r.ok) {
        if (!best || (!best.ok && r.posErr < best.posErr)) best = r;
        return;
      }
      var dist = 0;
      for (var j = 0; j < 6; j++) dist += Math.abs(r.q[j] - (seed || from)[j]);
      r.dist = dist;
      var cost = dist + oddness(r.q) * 4;
      if (!best || !best.ok || cost < bestCost) { best = r; bestCost = cost; }
    }
    if (seed) {
      var r0 = wrap(this.ikFrom(G, seed));
      // dal punto precedente: se resta vicino e naturale va bene così (il caso normale durante un movimento)
      if (r0.ok) {
        var d0 = 0;
        for (var j = 0; j < 6; j++) d0 += Math.abs(r0.q[j] - seed[j]);
        if (d0 < 60 && oddness(r0.q) === 0) { r0.dist = d0; return r0; }
      }
      consider(r0, seed);
    }
    var tries = this.seedsFor(pose);
    for (var i = 0; i < tries.length; i++) {
      var r = this.ikFrom(G, tries[i]);
      consider(r, tries[i]);
      if (!seed && r.ok && oddness(r.q) === 0) return r;
    }
    return best;
  };

  return { Robot: Robot, poseToMat: poseToMat, matToPose: matToPose, rpyMat: rpyMat, mul: mul };
}));
