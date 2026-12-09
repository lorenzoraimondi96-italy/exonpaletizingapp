'use strict';
/**
 * "Programma robot" virtuale: replica in JavaScript il ciclo del programma JKS generato,
 * usando lo stesso formato di rete del controller JAKA (socket_send + get#real#N#).
 * Serve a provare server e HMI senza robot.
 */

const net = require('net');
const { VECTOR_LEN, IDX, STATUS } = require('../core/protocol');

class VirtualRobot {
  constructor(opts) {
    this.host = opts.host || '127.0.0.1';
    this.port = opts.port;
    this.controller = opts.controller || null; // FakeController opzionale (aggiorna posa)
    this.speed = opts.speed || 10;             // fattore di accelerazione del tempo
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

  async move(pose, mmPerS) {
    const from = this.controller ? this.controller.state.actual_position : pose;
    const d = Math.hypot(pose[0] - from[0], pose[1] - from[1], pose[2] - from[2]);
    const ms = Math.min(2000, (d / Math.max(1, mmPerS)) * 1000 / this.speed);
    await sleep(ms);
    if (this.controller) this.controller.setPose(pose);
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
        await sleep(v[IDX.pickDelay] * 1000 / this.speed);
        await this.move(pose('postPick'), vS);
        await this.move(pose('entry'), vL);
        await this.move(pose('prePlace'), vL);
        await this.move(pose('place'), vS);
        await sleep(v[IDX.placeDelay] * 1000 / this.speed);
        await this.move(pose('postPlace'), vS);
        const fmtd = (x) => Number(x).toFixed(6);
        await this.request(`DONE ${fmtd(v[IDX.station])} ${fmtd(v[IDX.task])}`);
        await this.move(pose('entry'), vE);
      } else if (st === STATUS.ALL_DONE) {
        await sleep(1000 / Math.min(this.speed, 5));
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

module.exports = { VirtualRobot };
