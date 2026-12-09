'use strict';
/**
 * Client del protocollo TCP/IP JAKA (porta 10001, comandi JSON).
 *
 * Richiesta:  {"cmdName":"power_on", ...parametri}
 * Risposta:   {"cmdName":"power_on","errorCode":"0","errorMsg":"", ...}
 * Nota JAKA: sulla porta 10001 è ammesso UN solo client; un nuovo client può
 * sostituire il precedente. I comandi sono eseguiti in modo asincrono dal controller.
 *
 * I comandi sono serializzati (uno alla volta) e associati per cmdName.
 */

const net = require('net');
const EventEmitter = require('events');
const { JsonStreamParser } = require('./jsonStream');

class JakaCommandError extends Error {
  constructor(cmd, code, msg) {
    super(`JAKA ${cmd}: errore ${code}${msg ? ' - ' + msg : ''}`);
    this.cmd = cmd;
    this.code = code;
  }
}

class JakaTcpClient extends EventEmitter {
  constructor(opts) {
    super();
    this.host = opts.host;
    this.port = opts.port || 10001;
    this.timeout = opts.timeout || 5000;
    this.socket = null;
    this.connected = false;
    this.queue = [];
    this.current = null;
    this.reconnectMs = opts.reconnectMs === undefined ? 3000 : opts.reconnectMs;
    this.closing = false;
  }

  connect() {
    this.closing = false;
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: this.host, port: this.port });
      let settled = false;
      sock.setNoDelay(true);
      sock.setTimeout(this.timeout);
      const parser = new JsonStreamParser((obj) => this._onResponse(obj), (e) => this.emit('warn', e.message));
      sock.on('connect', () => {
        sock.setTimeout(0);
        this.socket = sock;
        this.connected = true;
        settled = true;
        this.emit('connect');
        resolve();
        this._pump();
      });
      sock.on('timeout', () => sock.destroy(new Error('Timeout di connessione')));
      sock.on('data', (d) => parser.push(d));
      sock.on('error', (e) => {
        if (!settled) { settled = true; reject(e); }
        this.emit('warn', `Socket comandi: ${e.message}`);
      });
      sock.on('close', () => {
        const was = this.connected;
        this.connected = false;
        this.socket = null;
        if (this.current) { this.current.reject(new Error('Connessione chiusa')); clearTimeout(this.current.timer); this.current = null; }
        this.queue.splice(0).forEach((q) => q.reject(new Error('Connessione chiusa')));
        if (was) this.emit('disconnect');
        if (!this.closing && this.reconnectMs > 0) {
          setTimeout(() => { if (!this.closing && !this.connected) this.connect().catch(() => {}); }, this.reconnectMs);
        }
      });
    });
  }

  close() {
    this.closing = true;
    if (this.socket) this.socket.destroy();
  }

  /** Invia un comando e attende la risposta. Rifiuta se errorCode != "0". */
  send(cmdName, params) {
    return new Promise((resolve, reject) => {
      if (!this.connected) return reject(new Error('Robot non connesso'));
      this.queue.push({ cmdName, params: params || {}, resolve, reject });
      this._pump();
    });
  }

  _pump() {
    if (this.current || !this.queue.length || !this.connected) return;
    const q = this.queue.shift();
    this.current = q;
    q.timer = setTimeout(() => {
      if (this.current === q) {
        this.current = null;
        q.reject(new Error(`Timeout risposta a ${q.cmdName}`));
        this._pump();
      }
    }, this.timeout);
    const msg = JSON.stringify(Object.assign({ cmdName: q.cmdName }, q.params));
    this.emit('tx', msg);
    this.socket.write(msg);
  }

  _onResponse(obj) {
    this.emit('rx', obj);
    const q = this.current;
    if (!q) return;
    if (obj.cmdName && obj.cmdName !== q.cmdName) return; // risposta non attesa
    clearTimeout(q.timer);
    this.current = null;
    const code = obj.errorCode === undefined ? '0' : String(obj.errorCode);
    if (code !== '0') q.reject(new JakaCommandError(q.cmdName, code, obj.errorMsg));
    else q.resolve(obj);
    this._pump();
  }

  /* ---- comandi di alto livello ---- */
  powerOn() { return this.send('power_on'); }
  powerOff() { return this.send('power_off'); }
  enable() { return this.send('enable_robot'); }
  disable() { return this.send('disable_robot'); }
  clearError() { return this.send('clear_error'); }
  getRobotState() { return this.send('get_robot_state'); }
  getData() { return this.send('get_data'); }
  async getTcpPos() { return (await this.send('get_tcp_pos')).tcp_pos; }
  async getJointPos() { return (await this.send('get_joint_pos')).joint_pos; }
  loadProgram(name) { return this.send('load_program', { programName: name }); }
  getLoadedProgram() { return this.send('get_loaded_program'); }
  playProgram() { return this.send('play_program'); }
  pauseProgram() { return this.send('pause_program'); }
  resumeProgram() { return this.send('resume_program'); }
  stopProgram() { return this.send('stop_program'); }
  getProgramState() { return this.send('get_program_state'); }
  rapidRate(rate) { return this.send('rapid_rate', { rate_value: rate }); }
  setDigitalOutput(type, index, value) { return this.send('set_digital_output', { type, index, value: value ? 1 : 0 }); }
  getDigitalInputs() { return this.send('get_digital_input_status'); }
  setToolId(id) { return this.send('set_tool_id', { tool_id: id }); }
  setUserId(id) { return this.send('set_user_id', { user_frame_id: id }); }
  setPayload(mass, centroid) { return this.send('set_payload', { mass, centroid }); }
}

module.exports = { JakaTcpClient, JakaCommandError };
