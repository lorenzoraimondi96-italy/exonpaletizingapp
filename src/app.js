'use strict';
/**
 * Applicazione: collega store, motore di pallettizzazione, server robot (JKS),
 * connessione al controller JAKA (10001/10000) e simulazione.
 */

const EventEmitter = require('events');
const { Store } = require('./core/store');
const { Palletizer } = require('./core/palletizer');
const P = require('./core/protocol');
const { LinkServer } = require('./jaka/linkServer');
const { JakaTcpClient } = require('./jaka/tcpClient');
const { JakaStatusClient, summarizeStatus } = require('./jaka/statusClient');
const { FakeController } = require('./sim/fakeController');
const { VirtualRobot } = require('./sim/virtualRobot');
const fs = require('fs');
const path = require('path');
const Kin = require('./core/kinematics');
const Geo = require('./core/geometry');

const MODELS_DIR = path.join(__dirname, '..', 'public', 'models', 'jaka');

const SIM_CMD_PORT = 11001;
const SIM_STATUS_PORT = 11000;

class App extends EventEmitter {
  constructor(opts) {
    super();
    this.opts = opts;
    this.store = new Store(opts.dataDir);
    this.pz = new Palletizer(this.store);
    this.logBuf = [];
    this.robot = null;
    this.status = null;
    this.sim = null;
    this.vrobot = null;
    this.simInputs = { r1: 1, r2: 1, p1: 1, p2: 1 };
    this.kin = null; // { id, robot } cinematica del modello scelto
    this._lastRobotEvent = 0;

    ['cycle', 'done', 'fail', 'palletComplete', 'reset'].forEach((ev) => {
      this.pz.on(ev, (d) => {
        this.emit('event', { type: ev, data: d });
        if (ev === 'palletComplete') { this.log('info', `Pallet completo: stazione ${d.station}`); this._palletDoneOutput(d.station, 1); }
        if (ev === 'reset') { this.log('info', `Stazione ${d.station} azzerata (${d.reason})`); this._palletDoneOutput(d.station, 0); }
        if (ev === 'fail') this.log('warn', `Ciclo fallito stazione ${d.station} task ${d.task} (codice ${d.code})`);
      });
    });
    this.pz.on('error', (e) => this.log('error', `Motore: ${e.message}`));

    this.link = new LinkServer({ onCommand: (cmd, args) => this.onRobotCommand(cmd, args) }, { port: this.store.getCell().link.port });
    this.link.on('warn', (m) => this.log('warn', m));
    this.link.on('client', (c) => {
      this.log('info', `Programma robot ${c.connected ? 'collegato' : 'scollegato'} (${c.remote})`);
      this.emit('event', { type: 'link', data: c });
    });
    this.link.on('io', (m) => { if (this.opts.debugLink) this.log('debug', `${m.dir} ${m.text}`); });
  }

  log(level, msg) {
    const e = { t: Date.now(), level, msg };
    this.logBuf.push(e);
    if (this.logBuf.length > 500) this.logBuf.shift();
    if (level !== 'debug') console.log(`[${level}] ${msg}`);
    this.emit('event', { type: 'log', data: e });
  }

  async start() {
    await this.link.listen();
    this.log('info', `Server programma robot in ascolto sulla porta ${this.link.port}`);
    const cell = this.store.getCell();
    if (cell.robot.simulate || this.opts.simulate) await this.connectRobot().catch((e) => this.log('warn', e.message));
  }

  async stop() {
    this.disconnectRobot();
    await this.link.close();
    if (this.sim) await this.sim.stop();
  }

  /* ----------------- comandi dal programma robot ----------------- */
  onRobotCommand(cmd, a) {
    switch (cmd) {
      case 'NEXT': return this.pz.next([a[0], a[1]], [a[2], a[3]]);
      case 'DONE': return this.pz.done(a[0], a[1]);
      case 'FAIL': return this.pz.fail(a[0], a[1], a[2]);
      case 'HELLO':
      case 'PING': {
        const v = P.emptyVector(P.STATUS.ACK);
        v[P.IDX.seq] = Date.now() % 100000;
        return v;
      }
      default: return P.emptyVector(P.STATUS.ERROR, 1);
    }
  }

  /* ----------------- robot JAKA ----------------- */
  get robotTarget() {
    const cell = this.store.getCell();
    if (cell.robot.simulate) return { host: '127.0.0.1', cmdPort: SIM_CMD_PORT, statusPort: SIM_STATUS_PORT, sim: true };
    return { host: cell.robot.ip, cmdPort: cell.robot.cmdPort, statusPort: cell.robot.statusPort, sim: false };
  }

  async connectRobot() {
    this.disconnectRobot();
    const t = this.robotTarget;
    if (t.sim && !this.sim) {
      this.sim = new FakeController({ cmdPort: SIM_CMD_PORT, statusPort: SIM_STATUS_PORT });
      const tcp0 = this.tcpFromJoints(this.sim.state.joint_actual_position);
      if (tcp0) this.sim.setPose(tcp0);
      await this.sim.start();
      this.sim.on('play', () => this._startVirtualRobot());
      this.sim.on('stop', () => this._stopVirtualRobot());
      this.sim.on('pause', () => { if (this.vrobot) this.vrobot.paused = true; });
      this.sim.on('resume', () => { if (this.vrobot) this.vrobot.paused = false; });
      this.log('info', 'Controller JAKA simulato avviato');
    }
    this.robot = new JakaTcpClient({ host: t.host, port: t.cmdPort });
    this.robot.on('warn', (m) => this.log('warn', m));
    this.robot.on('connect', () => { this.log('info', `Connesso al controller ${t.host}:${t.cmdPort}`); this.emit('event', { type: 'robot', data: { connected: true } }); });
    this.robot.on('disconnect', () => { this.log('warn', 'Connessione comandi robot persa'); this.emit('event', { type: 'robot', data: { connected: false } }); });
    this.status = new JakaStatusClient({ host: t.host, port: t.statusPort });
    this.status.on('warn', () => {});
    this.status.on('status', (st) => this._robotState(st));
    this.status.connect();
    await this.robot.connect();
  }

  disconnectRobot() {
    if (this.robot) { this.robot.close(); this.robot = null; }
    if (this.status) { this.status.close(); this.status = null; }
    this._stopVirtualRobot();
  }

  requireRobot() {
    if (!this.robot || !this.robot.connected) {
      const e = new Error('Robot non connesso');
      e.status = 409;
      throw e;
    }
    return this.robot;
  }

  robotSummary() {
    const s = this.status ? summarizeStatus(this.status.last) : null;
    return {
      connected: !!(this.robot && this.robot.connected),
      statusConnected: !!(this.status && this.status.connected),
      simulate: this.store.getCell().robot.simulate,
      status: s,
      modelCheck: this.status && this.status.connected ? this.checkModel(this.status.last) : null,
    };
  }

  /** Posa TCP attuale, con verifica di utensile e sistema utente attivi */
  async currentPose() {
    const r = this.requireRobot();
    const pose = await r.getTcpPos();
    const cell = this.store.getCell();
    const s = this.status ? summarizeStatus(this.status.last) : null;
    const warnings = [];
    if (s && s.toolId !== undefined && s.toolId !== cell.tool.toolId) warnings.push(`Utensile attivo ${s.toolId}, atteso ${cell.tool.toolId}`);
    if (s && s.userId !== undefined && s.userId !== cell.tool.userFrameId) warnings.push(`Sistema utente attivo ${s.userId}, atteso ${cell.tool.userFrameId}`);
    return { pose: pose.map((v) => Math.round(v * 1000) / 1000), warnings };
  }

  async _palletDoneOutput(stationId, value) {
    const st = this.store.getCell().stations.find((s) => s.id === stationId);
    if (!st || !st.palletDoneDo || !st.palletDoneDo.enabled || !this.robot || !this.robot.connected) return;
    try {
      await this.robot.setDigitalOutput(st.palletDoneDo.type, st.palletDoneDo.index, value);
    } catch (e) {
      this.log('warn', `Uscita pallet completo non impostata: ${e.message}`);
    }
  }

  /** stato robot per la vista 3D, al massimo 10 volte al secondo */
  _robotState(st) {
    const now = Date.now();
    if (now - this._lastRobotEvent < 90) return;
    this._lastRobotEvent = now;
    this.emit('event', { type: 'robotState', data: {
      joints: st.joint_actual_position || null, tcp: st.actual_position || null,
      dout: st.dout || [], tioDout: st.tio_dout || [], enabled: !!st.enabled, poweredOn: !!st.powered_on,
    } });
  }

  /** cinematica del modello di robot scelto in Cella (null se il file manca) */
  kinematics() {
    const id = this.store.getCell().robot.model || 'jaka_zu12';
    if (this.kin && this.kin.id === id) return this.kin.robot;
    try {
      const model = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, path.basename(id) + '.json'), 'utf8'));
      this.kin = { id, robot: new Kin.Robot(model) };
    } catch (e) {
      this.log('warn', `Modello robot ${id} non trovato: ${e.message}`);
      this.kin = { id, robot: null };
    }
    return this.kin.robot;
  }

  /**
   * Riconosce il modello del robot collegato: con i giunti letti dal controller calcola la flangia
   * per ogni modello JAKA e guarda quale passa per la posa TCP letta (il TCP sta sull'asse Z della flangia,
   * a qualunque distanza: vale con qualunque utensile solo lungo Z). Serve il sistema utente base (0).
   */
  checkModel(st) {
    if (!st || !st.joint_actual_position || !st.actual_position) return null;
    if (st.current_user_id) return { ok: null, reason: 'sistema utente attivo diverso da 0' };
    const now = Date.now();
    if (this._modelCheck && now - this._modelCheck.t < 3000) return this._modelCheck.res;
    if (!this._allModels) {
      this._allModels = [];
      try {
        JSON.parse(fs.readFileSync(path.join(MODELS_DIR, 'index.json'), 'utf8')).forEach((m) => {
          const model = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, m.id + '.json'), 'utf8'));
          this._allModels.push({ id: m.id, name: m.name, robot: new Kin.Robot(model) });
        });
      } catch (e) { this.log('warn', `Modelli robot: ${e.message}`); }
    }
    const q = st.joint_actual_position, tcp = st.actual_position;
    const score = (k) => {
      const f = k.fk(q);
      const R = Geo.rpyToMatrix(f[3], f[4], f[5]);
      const z = [R[0][2], R[1][2], R[2][2]];
      const d = [tcp[0] - f[0], tcp[1] - f[1], tcp[2] - f[2]];
      const t = d[0] * z[0] + d[1] * z[1] + d[2] * z[2];
      const perp = Math.hypot(d[0] - t * z[0], d[1] - t * z[1], d[2] - t * z[2]);
      return perp + (t < -5 ? -t : 0);
    };
    const list = this._allModels.map((m) => ({ id: m.id, name: m.name, err: score(m.robot) })).sort((a, b) => a.err - b.err);
    const chosenId = this.store.getCell().robot.model;
    const chosen = list.filter((m) => m.id === chosenId)[0];
    const best = list[0];
    const res = best ? {
      ok: !!(chosen && chosen.err < 5),
      chosen: chosenId, chosenErr: chosen ? Math.round(chosen.err) : null,
      best: best.err < 5 ? best.id : null, bestName: best.err < 5 ? best.name : null, bestErr: Math.round(best.err),
    } : null;
    this._modelCheck = { t: now, res };
    return res;
  }

  /** giunti (gradi) per una posa TCP, con l'utensile della cella (TCP = flangia + tcpOffsetZ lungo Z utensile) */
  solveJoints(tcp, seed) {
    const k = this.kinematics();
    if (!k) return null;
    const off = this.store.getCell().tool.tcpOffsetZ || 0;
    const R = Geo.rpyToMatrix(tcp[3], tcp[4], tcp[5]);
    const flange = [tcp[0] - R[0][2] * off, tcp[1] - R[1][2] * off, tcp[2] - R[2][2] * off, tcp[3], tcp[4], tcp[5]];
    const r = k.ik(flange, seed);
    return r && r.posErr < 20 ? r.q : null;
  }

  /** posa TCP dai giunti (gradi) */
  tcpFromJoints(q) {
    const k = this.kinematics();
    if (!k) return null;
    const f = k.fk(q);
    const off = this.store.getCell().tool.tcpOffsetZ || 0;
    const R = Geo.rpyToMatrix(f[3], f[4], f[5]);
    return [f[0] + R[0][2] * off, f[1] + R[1][2] * off, f[2] + R[2][2] * off, f[3], f[4], f[5]].map((v) => Math.round(v * 1000) / 1000);
  }

  /* ----------------- simulazione ----------------- */
  _startVirtualRobot() {
    this._stopVirtualRobot();
    this.vrobot = new VirtualRobot({
      port: this.link.port, controller: this.sim, speed: () => this.store.getCell().robot.simSpeed || 1,
      inputs: () => this.simInputs, log: (m) => this.log('warn', m),
      solve: (p, prev) => this.solveJoints(p, prev), io: () => this.store.getCell().io,
    });
    this.vrobot.run().catch((e) => this.log('error', `Robot virtuale: ${e.message}`));
    this.log('info', 'Programma robot virtuale avviato');
  }

  _stopVirtualRobot() {
    if (this.vrobot) { this.vrobot.stop(); this.vrobot = null; this.log('info', 'Programma robot virtuale fermato'); }
  }
}

module.exports = { App };
