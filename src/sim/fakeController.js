'use strict';
/**
 * Controller JAKA simulato: porta comandi (10001) e porta stato (10000).
 * Serve per provare HMI e driver senza robot (in alternativa a JAKASim / macchina virtuale JAKA).
 */

const net = require('net');
const EventEmitter = require('events');
const { JsonStreamParser } = require('../jaka/jsonStream');

class FakeController extends EventEmitter {
  constructor(opts) {
    super();
    this.cmdPort = (opts && opts.cmdPort) || 10001;
    this.statusPort = (opts && opts.statusPort) || 10000;
    this.state = {
      powered_on: 0, enabled: false, paused: false, emergency_stop: 0, protective_stop: 0, inpos: true,
      actual_position: [450, -120, 600, 180, 0, 90],
      joint_actual_position: [0, 90, -90, 90, 90, 0],
      din: new Array(64).fill(0), dout: new Array(64).fill(0), tio_din: [0, 0, 0, 0], tio_dout: [0, 0, 0, 0],
      rapidrate: 1, current_tool_id: 0, current_user_id: 0, task_state: 1, interp_state: 0, errcode: 0,
    };
    this.program = { name: '', state: 'idle' };
    this.servers = [];
    this.statusSockets = new Set();
  }

  async start() {
    const cmd = net.createServer((sock) => {
      const parser = new JsonStreamParser((obj) => {
        const res = this.handle(obj);
        sock.write(JSON.stringify(res));
      });
      sock.on('data', (d) => parser.push(d));
      sock.on('error', () => {});
    });
    const status = net.createServer((sock) => {
      this.statusSockets.add(sock);
      sock.on('close', () => this.statusSockets.delete(sock));
      sock.on('error', () => {});
    });
    await new Promise((r) => cmd.listen(this.cmdPort, r));
    await new Promise((r) => status.listen(this.statusPort, r));
    this.servers = [cmd, status];
    this.timer = setInterval(() => {
      const msg = JSON.stringify(this.state);
      this.statusSockets.forEach((s) => s.write(msg));
    }, 100);
  }

  stop() {
    clearInterval(this.timer);
    this.statusSockets.forEach((s) => s.destroy());
    return Promise.all(this.servers.map((s) => new Promise((r) => s.close(() => r()))));
  }

  /** posa TCP e, se noti, giunti (gradi) */
  setPose(p, joints) {
    this.state.actual_position = p.slice();
    if (joints) this.state.joint_actual_position = joints.map((v) => Math.round(v * 1000) / 1000);
  }

  setOutput(type, index, value) {
    if (type === 1) this.state.tio_dout[index] = value ? 1 : 0; else this.state.dout[index] = value ? 1 : 0;
  }

  handle(obj) {
    const c = obj.cmdName;
    const ok = (extra) => Object.assign({ cmdName: c, errorCode: '0', errorMsg: '' }, extra || {});
    const s = this.state;
    switch (c) {
      case 'power_on': s.powered_on = 1; return ok();
      case 'power_off': s.powered_on = 0; s.enabled = false; return ok();
      case 'enable_robot':
        if (!s.powered_on) return { cmdName: c, errorCode: '2', errorMsg: 'robot non alimentato' };
        s.enabled = true; return ok();
      case 'disable_robot': s.enabled = false; return ok();
      case 'clear_error': s.errcode = 0; return ok();
      case 'get_robot_state': return ok({ enable: s.enabled ? 'robot_enabled' : 'robot_disabled', power: s.powered_on ? 'powered_on' : 'powered_off' });
      case 'get_tcp_pos': return ok({ tcp_pos: s.actual_position });
      case 'get_joint_pos': return ok({ joint_pos: s.joint_actual_position });
      case 'get_data': return ok(s);
      case 'load_program': this.program = { name: obj.programName, state: 'idle' }; return ok();
      case 'get_loaded_program': return ok({ programName: this.program.name });
      case 'play_program':
        if (!s.enabled) return { cmdName: c, errorCode: '2', errorMsg: 'robot non abilitato' };
        this.program.state = 'running'; this.emit('play'); return ok();
      case 'pause_program': this.program.state = 'paused'; s.paused = true; this.emit('pause'); return ok();
      case 'resume_program': this.program.state = 'running'; s.paused = false; this.emit('resume'); return ok();
      case 'stop_program': this.program.state = 'idle'; s.paused = false; this.emit('stop'); return ok();
      case 'get_program_state': return ok({ programState: this.program.state });
      case 'rapid_rate': s.rapidrate = obj.rate_value; return ok();
      case 'set_digital_output':
        if (obj.type === 1) s.tio_dout[obj.index] = obj.value; else s.dout[obj.index] = obj.value;
        return ok();
      case 'get_digital_input_status': return ok({ din_status: s.din });
      case 'set_tool_id': s.current_tool_id = obj.tool_id; return ok();
      case 'set_user_id': s.current_user_id = obj.user_frame_id; return ok();
      case 'set_payload': return ok();
      default: return { cmdName: c, errorCode: '1', errorMsg: 'comando non supportato dal simulatore' };
    }
  }
}

module.exports = { FakeController };
