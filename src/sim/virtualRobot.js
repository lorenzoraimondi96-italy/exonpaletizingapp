'use strict';
/**
 * "Programma robot" virtuale: replica in JavaScript il ciclo del programma JKS generato,
 * usando lo stesso formato di rete del controller JAKA (socket_send + get#real#N#).
 * Serve a provare server e HMI senza robot.
 */

const net = require('net');
const { VECTOR_LEN, IDX, STATUS } = require('../core/protocol');
const G = require('../core/geometry');

const STEP_MS = 50; // passo di aggiornamento della posa durante un movimento

class VirtualRobot {
  constructor(opts) {
    this.host = opts.host || '127.0.0.1';
    this.port = opts.port;
    this.controller = opts.controller || null; // FakeController opzionale (aggiorna posa)
    this.speed = opts.speed || 10;             // fattore di accelerazione del tempo (numero o funzione)
    this.solve = opts.solve || null;           // (posaTcp, giuntiPrecedenti) -> giunti in gradi o null
    this.io = opts.io || null;                 // () => cell.io, per accendere/spegnere le ventose
    this.inputs = opts.inputs || (() => ({ r1: 1, r2: 1, p1: 1, p2: 1 }));
    this.running = false;
    this.log = opts.log || (() => {});
    this.buf = '';
    this.waiters = [];
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.sock = net.createConnection({ host: this.host, port: this.port }, resolve);
      this.sock.on('error', reject);
      this.sock.on('data', (d) => {
        this.buf += d.toString();
        let m;
        while ((m = /^\{([^}]*)\}/.exec(this.buf))) {
          this.buf = this.buf.slice(m[0].length);
          const w = this.waiters.shift();
          if (w) w(m[1].split(',').map(Number));
        }
      });
    });
  }

  /** socket_send(cmd) seguito da socket_read_real(N) */
  request(cmd) {
    return new Promise((resolve) => {
      this.waiters.push(resolve);
      this.sock.write(cmd);
      setTimeout(() => this.sock.write(`get#real#${VECTOR_LEN}#`), 2);
    });
  }

  get k() { return Math.max(0.1, typeof this.speed === 'function' ? this.speed() : this.speed); }

  /** movimento lineare interpolato (posizione lineare, orientamento con slerp), aggiorna posa e giunti */
  async move(pose, mmPerS) {
    const c = this.controller;
    const from = c ? c.state.actual_position.slice() : pose;
    const d = Math.hypot(pose[0] - from[0], pose[1] - from[1], pose[2] - from[2]);
    const qa = quatFromPose(from), qb = quatFromPose(pose);
    const ang = quatAngle(qa, qb); // gradi
    const ms = Math.max(d / Math.max(1, mmPerS), ang / 120) * 1000 / this.k; // rotazione a ~120 gradi/s
    const steps = Math.max(1, Math.round(ms / STEP_MS));
    for (let i = 1; i <= steps && this.running; i++) {
      const t = smooth(i / steps);
      const q = slerp(qa, qb, t);
      const R = quatToMatrix(q);
      const rpy = G.matrixToRpy(R);
      const p = [from[0] + (pose[0] - from[0]) * t, from[1] + (pose[1] - from[1]) * t, from[2] + (pose[2] - from[2]) * t, rpy[0], rpy[1], rpy[2]];
      if (c) c.setPose(i === steps ? pose : p, this._joints(i === steps ? pose : p));
      await sleep(ms / steps);
      while (this.paused && this.running) await sleep(100);
    }
  }

  _joints(p) {
    if (!this.solve) return null;
    const prev = this.controller ? this.controller.state.joint_actual_position : null;
    try { return this.solve(p, prev); } catch (e) { return null; }
  }

  _vacuum(sheet, on) {
    if (!this.controller || !this.io) return;
    const io = this.io() || {};
    const o = sheet && io.sheetVacuumDo && io.sheetVacuumDo.enabled ? io.sheetVacuumDo : io.vacuumDo;
    if (o && o.enabled !== false) this.controller.setOutput(o.type, o.index, on);
  }

  async run() {
    this.running = true;
    await this.connect();
    await this.request('HELLO');
    while (this.running) {
      if (this.paused) { await sleep(100); continue; }
      const i = this.inputs();
      const fmt = (x) => Number(x).toFixed(6);
      const v = await this.request(`NEXT ${fmt(i.r1)} ${fmt(i.r2)} ${fmt(i.p1)} ${fmt(i.p2)}`);
      const st = v[IDX.status];
      if (st === STATUS.BOX || st === STATUS.SHEET) {
        const pose = (k) => v.slice(IDX[k], IDX[k] + 6);
        const vE = v[IDX.speedEmpty], vL = v[IDX.speedLoaded], vS = v[IDX.speedSlow];
        await this.move(pose('prePick'), vE);
        await this.move(pose('pick'), vS);
        const sheet = st === STATUS.SHEET;
        this._vacuum(sheet, true);
        await sleep(v[IDX.pickDelay] * 1000 / this.k);
        await this.move(pose('postPick'), vS);
        await this.move(pose('entry'), vL);
        await this.move(pose('prePlace'), vL);
        await this.move(pose('place'), vS);
        this._vacuum(sheet, false);
        await sleep(v[IDX.placeDelay] * 1000 / this.k);
        await this.move(pose('postPlace'), vS);
        const fmtd = (x) => Number(x).toFixed(6);
        await this.request(`DONE ${fmtd(v[IDX.station])} ${fmtd(v[IDX.task])}`);
        await this.move(pose('entry'), vE);
      } else if (st === STATUS.ALL_DONE) {
        await sleep(1000 / Math.min(this.k, 5));
      } else if (st === STATUS.ERROR) {
        this.log(`Robot virtuale: errore dal server (codice ${v[IDX.errorCode]}), in pausa`);
        this.paused = true;
      } else {
        await sleep(200);
      }
    }
    this.sock.end();
  }

  stop() { this.running = false; }
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function smooth(t) { return t * t * (3 - 2 * t); } // accelera e decelera

/* quaternioni [w,x,y,z] */
function quatFromPose(p) { return quatFromMatrix(G.rpyToMatrix(p[3], p[4], p[5])); }
function quatFromMatrix(m) {
  const t = m[0][0] + m[1][1] + m[2][2];
  let w, x, y, z;
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2; w = s / 4; x = (m[2][1] - m[1][2]) / s; y = (m[0][2] - m[2][0]) / s; z = (m[1][0] - m[0][1]) / s;
  } else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) {
    const s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2; w = (m[2][1] - m[1][2]) / s; x = s / 4; y = (m[0][1] + m[1][0]) / s; z = (m[0][2] + m[2][0]) / s;
  } else if (m[1][1] > m[2][2]) {
    const s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2; w = (m[0][2] - m[2][0]) / s; x = (m[0][1] + m[1][0]) / s; y = s / 4; z = (m[1][2] + m[2][1]) / s;
  } else {
    const s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2; w = (m[1][0] - m[0][1]) / s; x = (m[0][2] + m[2][0]) / s; y = (m[1][2] + m[2][1]) / s; z = s / 4;
  }
  return [w, x, y, z];
}
function quatToMatrix(q) {
  const [w, x, y, z] = q;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}
function quatAngle(a, b) {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(Math.min(1, d)) * 180 / Math.PI;
}
function slerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  if (d < 0) { b = b.map((v) => -v); d = -d; }
  if (d > 0.9995) {
    const r = a.map((v, i) => v + (b[i] - v) * t);
    const n = Math.hypot(r[0], r[1], r[2], r[3]);
    return r.map((v) => v / n);
  }
  const th = Math.acos(d), s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
  return a.map((v, i) => v * wa + b[i] * wb);
}

module.exports = { VirtualRobot };
