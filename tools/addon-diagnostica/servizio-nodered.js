'use strict';
/**
 * Codice delle funzioni Node-RED dell'AddOn di prova EXON_Diag.
 * Le funzioni girano DENTRO il controller JAKA (servizio dell'AddOn).
 * Tutte le prove sono in sola lettura: l'unico file scritto è un file di prova che viene subito
 * cancellato; al robot ci si collega senza mandare comandi.
 *
 * Ogni funzione è scritta qui come vero codice JS e trasformata in testo con toString(), così la
 * sintassi la controlla anche `node --check` e i test.
 */

/* ---- nodo "base": nessun modulo, dice solo che il servizio risponde ---- */
function base() {
  /* eslint-disable no-undef */
  msg.headers = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  msg.payload = { ok: true, servizio: 'EXON_Diag', ora: new Date().toISOString() };
  return msg;
}

/* ---- avvio del flusso: server HTTP di prova su una porta fissa (come farà l'app vera) ---- */
function avvio() {
  /* variabili dai moduli: os, fs, cp, net, http, pth, proc */
  var porte = [8080, 18080, 28080];
  var esiti = {};
  proc.__exonHttp = { porta: null, esiti: esiti };
  function prova(i) {
    if (i >= porte.length) return;
    var srv = http.createServer(function (q, r) {
      r.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      r.end(JSON.stringify({ ok: true, porta: porte[i], servizio: 'EXON_Diag', node: proc.version }));
    });
    srv.on('error', function (e) { esiti[porte[i]] = e.code || String(e); prova(i + 1); });
    srv.listen(porte[i], '0.0.0.0', function () {
      esiti[porte[i]] = 'in ascolto';
      proc.__exonHttp.porta = porte[i];
      proc.__exonSrv = srv;
    });
  }
  if (proc.__exonSrv) { try { proc.__exonSrv.close(); } catch (e) { /* già chiuso */ } }
  prova(0);
}

function chiusura() {
  if (proc.__exonSrv) { try { proc.__exonSrv.close(); } catch (e) { /* già chiuso */ } proc.__exonSrv = null; }
}

/* ---- nodo "completo": usa i moduli di Node.js (se il controller li permette) ---- */
function completo() {
  var R = { ok: true, ora: new Date().toISOString() };
  function prova(nome, f) {
    try { R[nome] = f(); } catch (e) { R[nome] = { errore: String((e && e.message) || e) }; }
  }
  function sh(cmd, ms) {
    try {
      return String(cp.execSync(cmd, { timeout: ms || 8000, encoding: 'utf8', shell: '/bin/sh', stdio: ['ignore', 'pipe', 'pipe'] })).trim();
    } catch (e) {
      return 'ERRORE: ' + String(e.message).slice(0, 300) + (e.stdout ? '\n' + String(e.stdout).slice(0, 2000) : '');
    }
  }

  prova('node', function () {
    return {
      versione: proc.version, eseguibile: proc.execPath, argv: proc.argv, cwd: proc.cwd(),
      piattaforma: proc.platform, arch: proc.arch, uid: proc.getuid ? proc.getuid() : null,
      versioni: proc.versions,
    };
  });

  prova('sistema', function () {
    var c = os.cpus();
    var reti = os.networkInterfaces();
    var ip = [];
    Object.keys(reti).forEach(function (k) {
      reti[k].forEach(function (a) { if (a.family === 'IPv4' || a.family === 4) ip.push(k + ' ' + a.address); });
    });
    return {
      host: os.hostname(), kernel: os.release(), cpu: c.length + ' x ' + (c[0] ? c[0].model : '?'),
      ram_mb: Math.round(os.totalmem() / 1048576), ram_libera_mb: Math.round(os.freemem() / 1048576),
      tmp: os.tmpdir(), ip: ip,
    };
  });

  prova('nodeRed', function () {
    var out = { versione: null, pacchetto: null, impostazioni: null, righe: [] };
    var avvio = String(proc.argv[1] || '');
    try { avvio = fs.realpathSync(avvio); } catch (e) { /* percorso non risolto */ }
    var d = pth.dirname(avvio);
    for (var i = 0; i < 8 && d && d !== '/'; i++) {
      var p = pth.join(d, 'package.json');
      if (fs.existsSync(p)) {
        try {
          var j = JSON.parse(fs.readFileSync(p, 'utf8'));
          if (j.name === 'node-red') { out.versione = j.version; out.pacchetto = p; break; }
        } catch (e) { /* package.json illeggibile */ }
      }
      d = pth.dirname(d);
    }
    var a = proc.argv;
    var s = null;
    for (var k = 0; k < a.length; k++) {
      if (a[k] === '-s' || a[k] === '--settings') s = a[k + 1];
      if ((a[k] === '-u' || a[k] === '--userDir') && !s) s = pth.join(a[k + 1], 'settings.js');
    }
    if (!s && proc.env.HOME) s = pth.join(proc.env.HOME, '.node-red', 'settings.js');
    out.impostazioni = s;
    if (s && fs.existsSync(s)) {
      out.righe = fs.readFileSync(s, 'utf8').split('\n').filter(function (r) {
        return !/^\s*(\*|\/\/|\/\*)/.test(r) && /functionExternalModules|httpNodeCors|httpNodeRoot|httpAdminRoot|uiPort|contextStorage|nodesExcludes|execMaxBuffer/.test(r);
      }).map(function (r) { return r.trim(); }).slice(0, 30);
    }
    return out;
  });

  prova('comandi', function () {
    return {
      uname: sh('uname -a'),
      os: sh('head -4 /etc/os-release 2>/dev/null'),
      utente: sh('id'),
      disco: sh('df -h / /tmp 2>/dev/null'),
      programmi: sh('for p in node nodejs npm python3 python python2 nginx; do printf "%s: " $p; command -v $p || echo -; done'),
      python: sh('python3 -V 2>&1; python -V 2>&1; python2 -V 2>&1; true'),
      processi: sh("ps -eo pid,user,args 2>/dev/null | grep -i -E 'node|python|nginx' | grep -v grep | cut -c1-240 | head -40"),
      porte: sh('(ss -ltnp 2>/dev/null || netstat -ltnp 2>/dev/null) | head -50'),
      nginx: sh("grep -r -n -i -E 'addon|location|root ' /etc/nginx 2>/dev/null | head -40"),
    };
  });

  prova('cartellaAddon', function () {
    var trovati = sh('find / -xdev -name "EXON_Diag_config.ini" 2>/dev/null | head -5', 25000);
    var primo = trovati.split('\n')[0];
    var dir = primo && primo.indexOf('ERRORE') !== 0 ? pth.dirname(primo) : null;
    R._dir = dir;
    return {
      trovati: trovati, cartella: dir,
      contenuto: dir ? sh('ls -la ' + JSON.stringify(dir) + ' ' + JSON.stringify(pth.dirname(dir)) + ' | head -60') : null,
      ini: dir ? sh('cat ' + JSON.stringify(pth.join(dir, 'EXON_Diag_config.ini'))) : null,
    };
  });

  prova('scrittura', function () {
    var out = {};
    [R._dir, os.tmpdir()].forEach(function (d) {
      if (!d) return;
      var f = pth.join(d, 'exon_prova_scrittura.txt');
      try {
        fs.writeFileSync(f, 'prova ' + Date.now());
        var letto = fs.readFileSync(f, 'utf8');
        fs.unlinkSync(f);
        out[d] = letto.indexOf('prova') === 0 ? 'OK' : 'letto male';
      } catch (e) { out[d] = 'ERRORE: ' + e.message; }
    });
    return out;
  });

  prova('avvioNode', function () {
    return sh(JSON.stringify(proc.execPath) + ' -e "console.log(process.version + \' \' + process.arch)"', 15000);
  });

  prova('serverHttp', function () { return proc.__exonHttp || 'non avviato (codice di avvio del flusso non eseguito)'; });

  function tcp(porta, ms) {
    return new Promise(function (fine) {
      var esito = { porta: porta, connesso: false, byte: 0, inizio: '', chiavi: [] };
      var testo = '';
      var s = net.connect(porta, '127.0.0.1');
      var t = setTimeout(function () { s.destroy(); chiudi(); }, ms);
      function chiudi() {
        clearTimeout(t);
        esito.inizio = testo.slice(0, 500);
        var visti = {};
        var re = /"([A-Za-z_][A-Za-z0-9_]*)"\s*:/g;
        var m;
        while ((m = re.exec(testo)) && esito.chiavi.length < 80) {
          if (!visti[m[1]]) { visti[m[1]] = 1; esito.chiavi.push(m[1]); }
        }
        fine(esito);
      }
      s.on('connect', function () { esito.connesso = true; });
      s.on('data', function (b) { esito.byte += b.length; if (testo.length < 65536) testo += b.toString('utf8'); });
      s.on('error', function (e) { esito.errore = e.code || e.message; });
      s.on('close', function () { chiudi(); });
    });
  }

  function ascolta(porta) {
    return new Promise(function (fine) {
      var srv = net.createServer(function (c) { c.end(); });
      srv.on('error', function (e) { fine({ porta: porta, libera: false, errore: e.code || e.message }); });
      srv.listen(porta, '0.0.0.0', function () { srv.close(function () { fine({ porta: porta, libera: true }); }); });
    });
  }

  delete R._dir;
  Promise.all([tcp(10000, 1500), tcp(10001, 800), ascolta(10090)]).then(function (v) {
    R.robotStato10000 = v[0];
    R.robotComandi10001 = v[1];
    R.portaProgramma10090 = v[2];
    return v;
  }).catch(function (e) { R.erroreRete = String(e); }).then(function () {
    msg.headers = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
    msg.payload = R;
    node.send(msg);
    if (node.done) node.done();
  });
  return null;
}

/** Corpo di una funzione come testo (quello che va nel nodo Node-RED). */
function corpo(f) {
  var s = f.toString();
  return s.slice(s.indexOf('{') + 1, s.lastIndexOf('}')).replace(/^\n/, '').replace(/\s+$/, '\n');
}

const LIBS = [
  { var: 'os', module: 'os' },
  { var: 'fs', module: 'fs' },
  { var: 'cp', module: 'child_process' },
  { var: 'net', module: 'net' },
  { var: 'http', module: 'http' },
  { var: 'pth', module: 'path' },
  { var: 'proc', module: 'process' },
];

/** Flusso Node-RED (contenuto di AddOn.json). */
function flusso(nome) {
  const tab = 'e0c0d1a900000001';
  const id = (n) => 'e0c0d1a9000000' + String(n).padStart(2, '0');
  return [
    { id: tab, type: 'tab', label: nome, disabled: false, info: 'Prova EXON: cosa permette il controller', env: [] },
    { id: id(10), type: 'http in', z: tab, name: 'base', url: '/exon_diag/base', method: 'get', upload: false, swaggerDoc: '', x: 140, y: 80, wires: [[id(11)]] },
    { id: id(11), type: 'function', z: tab, name: 'base (senza moduli)', func: corpo(base), outputs: 1, noerr: 0, initialize: '', finalize: '', libs: [], x: 380, y: 80, wires: [[id(12)]] },
    { id: id(12), type: 'http response', z: tab, name: '', statusCode: '', headers: {}, x: 620, y: 80, wires: [] },
    { id: id(20), type: 'http in', z: tab, name: 'completo', url: '/exon_diag/completo', method: 'get', upload: false, swaggerDoc: '', x: 150, y: 160, wires: [[id(21)]] },
    { id: id(21), type: 'function', z: tab, name: 'completo (moduli Node.js)', func: corpo(completo), outputs: 1, noerr: 0, initialize: corpo(avvio), finalize: corpo(chiusura), libs: LIBS, x: 400, y: 160, wires: [[id(22)]] },
    { id: id(22), type: 'http response', z: tab, name: '', statusCode: '', headers: {}, x: 640, y: 160, wires: [] },
  ];
}

module.exports = { flusso, corpo, base, avvio, chiusura, completo, LIBS };
