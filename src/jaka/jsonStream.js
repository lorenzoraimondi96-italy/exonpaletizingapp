'use strict';
/**
 * Estrae oggetti JSON completi da uno stream TCP.
 * Il controller JAKA non usa delimitatori: si contano le graffe fuori dalle stringhe.
 */
class JsonStreamParser {
  constructor(onObject, onError) {
    this.buf = '';
    this.onObject = onObject;
    this.onError = onError || (() => {});
    this.maxBuffer = 4 * 1024 * 1024;
  }

  push(chunk) {
    this.buf += chunk.toString('utf8');
    if (this.buf.length > this.maxBuffer) {
      this.buf = '';
      this.onError(new Error('Buffer JSON troppo grande, scartato'));
      return;
    }
    let start = -1, depth = 0, inStr = false, esc = false, consumed = 0;
    for (let i = 0; i < this.buf.length; i++) {
      const ch = this.buf[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') { if (depth > 0) inStr = true; continue; }
      if (ch === '{') { if (depth === 0) start = i; depth++; continue; }
      if (ch === '}' && depth > 0) {
        depth--;
        if (depth === 0) {
          const text = this.buf.slice(start, i + 1);
          consumed = i + 1;
          try { this.onObject(JSON.parse(text)); } catch (e) { this.onError(e); }
        }
      }
    }
    if (consumed) this.buf = this.buf.slice(consumed);
    else if (depth === 0) this.buf = '';
  }
}

module.exports = { JsonStreamParser };
