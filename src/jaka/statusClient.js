'use strict';
/**
 * Stream di stato JAKA (porta 10000): il controller invia periodicamente oggetti JSON
 * con posizioni, IO e stati (actual_position, joint_actual_position, din, dout,
 * tio_din, enabled, powered_on, emergency_stop, protective_stop, inpos, ...).
 */

const net = require('net');
const EventEmitter = require('events');
const { JsonStreamParser } = require('./jsonStream');

class JakaStatusClient extends EventEmitter {
  constructor(opts) {
    super();
    this.host = opts.host;
    this.port = opts.port || 10000;
    this.reconnectMs = opts.reconnectMs === undefined ? 3000 : opts.reconnectMs;
    this.last = null;
    this.lastAt = 0;
    this.closing = false;
    this.connected = false;
  }

  connect() {
    this.closing = false;
    const sock = net.createConnection({ host: this.host, port: this.port });
    this.socket = sock;
    const parser = new JsonStreamParser((obj) => {
      this.last = Object.assign(this.last || {}, obj);
      this.lastAt = Date.now();
      this.emit('status', this.last);
    }, (e) => this.emit('warn', e.message));
    sock.on('connect', () => { this.connected = true; this.emit('connect'); });
    sock.on('data', (d) => parser.push(d));
    sock.on('error', (e) => this.emit('warn', `Socket stato: ${e.message}`));
    sock.on('close', () => {
      if (this.connected) this.emit('disconnect');
      this.connected = false;
      if (!this.closing && this.reconnectMs > 0) setTimeout(() => { if (!this.closing) this.connect(); }, this.reconnectMs);
    });
  }

  close() {
    this.closing = true;
    if (this.socket) this.socket.destroy();
  }
}

/** Estrae un riepilogo leggibile dallo stato grezzo */
function summarizeStatus(s) {
  if (!s) return null;
  return {
    poweredOn: !!s.powered_on,
    enabled: !!s.enabled,
    paused: !!s.paused,
    emergencyStop: !!s.emergency_stop,
    protectiveStop: !!s.protective_stop,
    inpos: !!s.inpos,
    tcp: s.actual_position || null,
    joints: s.joint_actual_position || null,
    din: s.din || [],
    dout: s.dout || [],
    tioDin: s.tio_din || [],
    tioDout: s.tio_dout || [],
    rapidRate: s.rapidrate,
    toolId: s.current_tool_id,
    userId: s.current_user_id,
    taskState: s.task_state,
    interpState: s.interp_state,
    errcode: s.errcode || s.errorCode || 0,
  };
}

module.exports = { JakaStatusClient, summarizeStatus };
