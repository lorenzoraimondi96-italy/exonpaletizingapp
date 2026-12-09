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

  /* ----------------- simulazione ----------------- */
  _startVirtualRobot() {
    this._stopVirtualRobot();
    this.vrobot = new VirtualRobot({
      port: this.link.port, controller: this.sim, speed: 4,
      inputs: () => this.simInputs, log: (m) => this.log('warn', m),
    });
    this.vrobot.run().catch((e) => this.log('error', `Robot virtuale: ${e.message}`));
    this.log('info', 'Programma robot virtuale avviato');
  }

  _stopVirtualRobot() {
    if (this.vrobot) { this.vrobot.stop(); this.vrobot = null; this.log('info', 'Programma robot virtuale fermato'); }
  }
}

module.exports = { App };
