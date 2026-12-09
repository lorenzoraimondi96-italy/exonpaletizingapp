'use strict';
/**
 * Server TCP a cui si collega il programma JKS sul robot (socket_open).
 *
 * Messaggi riconosciuti in ingresso (lo stream non ha delimitatori):
 *   get#real#N#                 -> richiesta di socket_read_real: risponde "{v0,...,vN-1}"
 *   get#string#pre#suf#         -> richiesta di socket_read_string: risponde "pre...suf"
 *   <nome><valore>              -> formato di socket_send (valore eventualmente tra "")
 *   NEXT/DONE/FAIL/HELLO n n... -> comando in chiaro
 *
 * Il server calcola la risposta al comando e la invia quando arriva la get#real#.
 */

const net = require('net');
const EventEmitter = require('events');
const P = require('../core/protocol');

const CMD_RE = /^(NEXT|DONE|FAIL|HELLO|PING)((?:[ \t,;]+[-+]?\d+(?:\.\d+)?)*)/i;

function parseNumbers(s) {
  return (s || '').trim().split(/[ \t,;]+/).filter(Boolean).map(Number).map((x) => Math.round(x));
}

function formatVectorN(v, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const x = Number(v[i]);
    out.push(isFinite(x) ? Math.round(x * 10000) / 10000 : 0);
  }
  return '{' + out.join(',') + '}';
}

class LinkServer extends EventEmitter {
  /**
   * @param {object} handler  { onCommand(cmd, args) -> number[] }
   */
  constructor(handler, opts) {
    super();
    this.handler = handler;
    this.port = (opts && opts.port) || 10090;
    this.clients = new Set();
    this.server = net.createServer((sock) => this._onClient(sock));
    this.server.on('error', (e) => this.emit('warn', `Server robot: ${e.message}`));
  }

  listen() {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, () => { this.server.off('error', reject); resolve(); });
    });
  }

  close() {
    this.clients.forEach((c) => c.destroy());
    return new Promise((r) => this.server.close(() => r()));
  }

  get connectedCount() { return this.clients.size; }

  _onClient(sock) {
    this.clients.add(sock);
    sock.setNoDelay(true);
    const ctx = { buf: '', reply: P.emptyVector(P.STATUS.WAIT), remote: `${sock.remoteAddress}:${sock.remotePort}` };
    this.emit('client', { remote: ctx.remote, connected: true });
    sock.on('data', (d) => {
      ctx.buf += d.toString('utf8');
      if (ctx.buf.length > 65536) ctx.buf = '';
      this._process(sock, ctx);
    });
    sock.on('error', (e) => this.emit('warn', `Client robot ${ctx.remote}: ${e.message}`));
    sock.on('close', () => {
      this.clients.delete(sock);
      this.emit('client', { remote: ctx.remote, connected: false });
    });
  }

  _process(sock, ctx) {
    for (let guard = 0; guard < 1000 && ctx.buf.length; guard++) {
      ctx.buf = ctx.buf.replace(/^[\s\0]+/, '');
      if (!ctx.buf.length) break;
      let m;
      if ((m = /^get#real#(\d+)#/i.exec(ctx.buf))) {
        ctx.buf = ctx.buf.slice(m[0].length);
        const n = Math.max(1, Math.min(1024, parseInt(m[1], 10)));
        const out = formatVectorN(ctx.reply, n);
        this.emit('io', { dir: 'tx', remote: ctx.remote, text: out });
        sock.write(out);
        continue;
      }
      if ((m = /^get#string#([^#]*)#([^#]*)#/i.exec(ctx.buf))) {
        ctx.buf = ctx.buf.slice(m[0].length);
        sock.write(`${m[1]}${ctx.replyText || ''}${m[2]}`);
        continue;
      }
      if ((m = /^<([^<>]*)><([^<>]*)>/.exec(ctx.buf))) {
        ctx.buf = ctx.buf.slice(m[0].length);
        const val = m[2].replace(/^"|"$/g, '');
        this._command(ctx, val);
        continue;
      }
      if (ctx.buf[0] === '"') {
        const end = ctx.buf.indexOf('"', 1);
        if (end < 0) break; // stringa incompleta
        const val = ctx.buf.slice(1, end);
        ctx.buf = ctx.buf.slice(end + 1);
        this._command(ctx, val);
        continue;
      }
      if ((m = CMD_RE.exec(ctx.buf))) {
        // se il messaggio potrebbe essere ancora incompleto (numero troncato) attende
        if (m[0].length === ctx.buf.length && /[\d.]$/.test(ctx.buf)) {
          clearTimeout(ctx.flushTimer);
          ctx.flushTimer = setTimeout(() => { ctx.flushTimer = null; this._forceCommand(sock, ctx); }, 30);
          break;
        }
        clearTimeout(ctx.flushTimer);
        ctx.buf = ctx.buf.slice(m[0].length);
        this._command(ctx, m[0]);
        continue;
      }
      if (/^(get#|<|N|D|F|H|P)/i.test(ctx.buf) && ctx.buf.length < 12) break; // incompleto
      // byte non riconosciuto: scarta un carattere
      this.emit('warn', `Messaggio robot non riconosciuto: ${JSON.stringify(ctx.buf.slice(0, 40))}`);
      ctx.buf = ctx.buf.slice(1);
    }
  }

  _forceCommand(sock, ctx) {
    const m = CMD_RE.exec(ctx.buf);
    if (!m) return;
    ctx.buf = ctx.buf.slice(m[0].length);
    this._command(ctx, m[0]);
    this._process(sock, ctx);
  }

  _command(ctx, text) {
    const m = CMD_RE.exec(text.trim());
    this.emit('io', { dir: 'rx', remote: ctx.remote, text });
    if (!m) {
      ctx.reply = P.emptyVector(P.STATUS.ERROR, 1);
      return;
    }
    const cmd = m[1].toUpperCase();
    const args = parseNumbers(m[2]);
    try {
      ctx.reply = this.handler.onCommand(cmd, args) || P.emptyVector(P.STATUS.ACK);
    } catch (e) {
      this.emit('warn', `Errore comando ${cmd}: ${e.message}`);
      ctx.reply = P.emptyVector(P.STATUS.ERROR, 5);
    }
  }
}

module.exports = { LinkServer, formatVectorN, parseNumbers };
