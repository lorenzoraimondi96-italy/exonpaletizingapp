/* Vista 3D della cella, come la JAKA App: robot JAKA (modello ufficiale) che si muove con i giunti letti dal controller
   in tempo reale, pinza, nastri con i punti di presa, pallet con le scatole già posate, pila delle interfalde.
   Three.js r128 (build classica, va su Chromium 74) e modelli in public/: tutto locale, niente internet.
   Unità: la scena è in metri con Z in alto (come la base del robot); le pose della cella sono in mm e gradi. */
'use strict';

var Scene3D = (function () {
  var D = Math.PI / 180;
  var COL = {
    robot: 0xe9ecef, robotDark: 0x3a4048, grip: 0xe1261c, gripDark: 0x23272d, cup: 0x15181c,
    box: 0xc9a36b, boxEdge: 0x8a6a3c, boxHeld: 0xd9b27a, sheet: 0xc5d2dc, pallet: 0xb8915a, palletDark: 0x8d6b3d,
    conveyor: 0x5a616a, roller: 0x9aa3ad, floor: 0xe6e9ec, grid: 0xc9ced4, pedestal: 0x2b3036, frame: 0xe1261c,
  };

  function poseMatrix(p) { // posa mm/gradi -> Matrix4 in metri (RPY: Rz*Ry*Rx)
    var m = new THREE.Matrix4();
    m.makeRotationFromEuler(new THREE.Euler(p[3] * D, p[4] * D, p[5] * D, 'ZYX'));
    m.setPosition(p[0] / 1000, p[1] / 1000, p[2] / 1000);
    return m;
  }
  function isPose(p) { return p && p.length === 6 && p.every(function (v) { return typeof v === 'number' && isFinite(v); }); }

  function loadBin(url) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open('GET', url); x.responseType = 'arraybuffer';
      x.onload = function () { if (x.status === 200) resolve(x.response); else reject(new Error(url + ': ' + x.status)); };
      x.onerror = function () { reject(new Error(url + ': rete')); };
      x.send();
    });
  }
  function loadJson(url) {
    return loadBin(url).then(function (b) { return JSON.parse(new TextDecoder('utf-8').decode(b)); });
  }

  /* ------------------------- robot ------------------------- */
  function buildRobot(model, buf) {
    var root = new THREE.Group();
    var matBody = new THREE.MeshStandardMaterial({ color: COL.robot, roughness: 0.42, metalness: 0.08 });
    var matBase = new THREE.MeshStandardMaterial({ color: 0xd5d9de, roughness: 0.5, metalness: 0.1 });
    function linkMesh(part, i) {
      var n = part.vertices;
      var q = new Int16Array(buf, part.pos, n * 3), nn = new Int8Array(buf, part.nrm, n * 3), idx = new Uint16Array(buf, part.idx, part.triangles * 3);
      var pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
      for (var k = 0; k < n * 3; k++) {
        var a = k % 3;
        pos[k] = part.min[a] + (q[k] + 32768) / 65535 * part.size[a];
        nor[k] = nn[k] / 127;
      }
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      var mesh = new THREE.Mesh(g, i === 0 ? matBase : matBody);
      mesh.applyMatrix4(rpyMat(part.origin));
      return mesh;
    }
    function rpyMat(o) {
      var m = new THREE.Matrix4();
      m.makeRotationFromEuler(new THREE.Euler(o[3], o[4], o[5], 'ZYX'));
      m.setPosition(o[0], o[1], o[2]);
      return m;
    }
    var base = new THREE.Group();
    base.applyMatrix4(rpyMat(model.base));
    root.add(base);
    base.add(linkMesh(model.links[0], 0));
    var parent = base, joints = [];
    model.joints.forEach(function (j, i) {
      var fixed = new THREE.Group();
      fixed.applyMatrix4(rpyMat(j.xyz.concat(j.rpy)));
      parent.add(fixed);
      var rot = new THREE.Group();
      fixed.add(rot);
      rot.add(linkMesh(model.links[i + 1], i + 1));
      joints.push({ g: rot, axis: new THREE.Vector3(j.axis[0], j.axis[1], j.axis[2]).normalize() });
      parent = rot;
    });
    var flange = new THREE.Group();
    parent.add(flange);
    return { root: root, joints: joints, flange: flange };
  }

  /* ------------------------- pinza a ventose (EXON, rossa) ------------------------- */
  function buildGripper(tool) {
    var g = new THREE.Group();
    var off = Math.max(60, tool.tcpOffsetZ || 150) / 1000;
    var red = new THREE.MeshStandardMaterial({ color: COL.grip, roughness: 0.5, metalness: 0.15 });
    var dark = new THREE.MeshStandardMaterial({ color: COL.gripDark, roughness: 0.6 });
    var flangeH = Math.min(0.04, off * 0.25);
    var adapter = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, flangeH, 24), dark);
    adapter.rotation.x = Math.PI / 2; adapter.position.z = flangeH / 2; g.add(adapter);
    var colH = off - flangeH - 0.045;
    if (colH > 0.005) {
      var col = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, colH), red);
      col.position.z = flangeH + colH / 2; g.add(col);
    }
    var gs = tool.gripperSize || [350, 300], gl = gs[0] / 1000, gw = gs[1] / 1000;
    var plate = new THREE.Mesh(new THREE.BoxGeometry(gl, gw, 0.025), red);
    plate.position.z = off - 0.045 + 0.0125; g.add(plate);
    var cupGeo = new THREE.CylinderGeometry(0.018, 0.022, 0.02, 16);
    var cupMat = new THREE.MeshStandardMaterial({ color: COL.cup, roughness: 0.8 });
    var cx = gl / 2 - 0.05, cy = gw / 2 - 0.05;
    [[-cx, -cy], [cx, -cy], [-cx, cy], [cx, cy], [0, 0], [-cx, 0], [cx, 0]].forEach(function (c) {
      var cup = new THREE.Mesh(cupGeo, cupMat);
      cup.rotation.x = Math.PI / 2; cup.position.set(c[0], c[1], off - 0.01); g.add(cup);
    });
    g.rotation.z = -(tool.yawOffset || 0) * D; // le ventose seguono la scatola
    return g;
  }

  function boxMesh(l, w, h, color, edges) {
    var geo = new THREE.BoxGeometry(l, w, h);
    var m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: color, roughness: 0.85 }));
    if (edges !== false) {
      var e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: COL.boxEdge }));
      m.add(e);
    }
    return m;
  }

  function label(text) {
    var c = document.createElement('canvas'), x = c.getContext('2d'), font = '600 28px Archivo, Arial, sans-serif';
    x.font = font;
    var w = Math.min(1024, Math.ceil(x.measureText(text).width) + 34);
    c.width = w; c.height = 64;
    x = c.getContext('2d');
    x.fillStyle = 'rgba(21,24,28,0.86)';
    x.fillRect(0, 8, w, 48);
    x.fillStyle = '#e1261c'; x.fillRect(0, 8, 6, 48);
    x.fillStyle = '#ffffff'; x.font = font; x.textBaseline = 'middle';
    x.fillText(text, 18, 33);
    var tex = new THREE.CanvasTexture(c);
    var s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    s.scale.set(0.14 * w / 64, 0.14, 1);
    s.renderOrder = 10;
    return s;
  }

  /* pallet in legno (EPAL semplificato): asse X = lunghezza, origine nell'angolo, piano superiore a z=0 */
  function palletMesh(p) {
    var g = new THREE.Group(), L = p.length / 1000, W = p.width / 1000, H = Math.max(0.05, (p.height || 144) / 1000);
    var wood = new THREE.MeshStandardMaterial({ color: COL.pallet, roughness: 0.9 });
    var woodD = new THREE.MeshStandardMaterial({ color: COL.palletDark, roughness: 0.9 });
    var top = 0.022, bot = 0.022, blk = H - top - bot;
    for (var i = 0; i < 5; i++) { // tavole superiori lungo X
      var bw = W * 0.14, y = bw / 2 + i * (W - bw) / 4;
      var b = new THREE.Mesh(new THREE.BoxGeometry(L, bw, top), wood);
      b.position.set(L / 2, y, -top / 2); g.add(b);
    }
    [0.05, 0.5, 0.95].forEach(function (fy) {
      [0.06, 0.5, 0.94].forEach(function (fx) {
        var k = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, blk), woodD);
        k.position.set(L * fx, W * fy, -top - blk / 2); g.add(k);
      });
      var s = new THREE.Mesh(new THREE.BoxGeometry(L, 0.1, bot), wood);
      s.position.set(L / 2, W * fy, -H + bot / 2); g.add(s);
    });
    return g;
  }

  function conveyorMesh(len, wid, height) {
    var g = new THREE.Group();
    var frame = new THREE.MeshStandardMaterial({ color: COL.conveyor, roughness: 0.6, metalness: 0.3 });
    var roll = new THREE.MeshStandardMaterial({ color: COL.roller, roughness: 0.3, metalness: 0.6 });
    [-1, 1].forEach(function (s) {
      var side = new THREE.Mesh(new THREE.BoxGeometry(len, 0.03, 0.09), frame);
      side.position.set(0, s * (wid / 2 + 0.015), -0.045); g.add(side);
    });
    var n = Math.floor(len / 0.08), rg = new THREE.CylinderGeometry(0.022, 0.022, wid, 12);
    for (var i = 0; i < n; i++) {
      var r = new THREE.Mesh(rg, roll);
      r.position.set(-len / 2 + 0.04 + i * 0.08, 0, -0.022); g.add(r);
    }
    if (height > 0.1) {
      [-len / 2 + 0.08, len / 2 - 0.08].forEach(function (x) {
        [-1, 1].forEach(function (s) {
          var leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, height - 0.09), frame);
          leg.position.set(x, s * (wid / 2 + 0.015), -0.09 - (height - 0.09) / 2); g.add(leg);
        });
      });
    }
    return g;
  }

  /* Postazione del pallettizzatore collaborativo EXON (come nel sito: c3Stazione), nel sistema base robot.
     Il sito ha Y in alto e la base robot in (0; 1,435; 0,59): X robot = z sito - 0,59, Y robot = x sito, Z robot = y sito + pavimento.
     fz = quota del pavimento rispetto alla base robot (m). */
  function exonStation(fz) {
    var g = new THREE.Group(), mats = {};
    function mat(c) { return mats[c] || (mats[c] = new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, metalness: 0.1 })); }
    function bx(x, y, z, w, h, d, col) { // come r.box del sito: y = base del pezzo
      var m = new THREE.Mesh(new THREE.BoxGeometry(d, w, h), mat(col));
      m.position.set(z - 0.59, x, fz + y + h / 2); g.add(m);
    }
    function cy(x, y, z, r, h, col) {
      var m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 20), mat(col));
      m.rotation.x = Math.PI / 2; m.position.set(z - 0.59, x, fz + y + h / 2); g.add(m);
    }
    var GR = '#2b2f35', WH = '#f4f5f6', YE = '#f2c230';
    bx(0, 0, 0.76, 1.36, 0.17, 1.62, GR);                                   // base mobile
    [-0.36, 0.36].forEach(function (x) { bx(x, 0.03, -0.055, 0.3, 0.09, 0.02, '#121417'); }); // tasche forche
    var zb = 1.27;
    [-1, 1].forEach(function (k) {                                          // fermi pallet e colonnine con lampeggiante
      bx(k * 1.1, 0, zb, 1.34, 0.035, 0.1, '#3a4048'); bx(k * 1.1, 0.035, zb, 1.34, 0.1, 0.1, WH);
      bx(k * 1.72, 0, zb, 0.13, 0.2, 0.13, '#3a4048'); bx(k * 1.72, 0.2, zb, 0.05, 0.16, 0.05, '#3a4048');
      cy(k * 1.72, 0.36, zb, 0.06, 0.1, '#1c1f23'); cy(k * 1.72, 0.46, zb, 0.055, 0.05, YE); cy(k * 1.72, 0.51, zb, 0.04, 0.02, '#1c1f23');
    });
    bx(0, 0.17, 0.9, 0.36, 1.2, 1.2, WH);                                   // colonna con quadro elettrico
    bx(0, 1.37, 0.59, 0.31, 0.065, 0.49, YE);                               // piastra robot
    bx(0, 0.92, 0.294, 0.24, 0.16, 0.012, '#1b2530'); bx(0, 0.84, 0.294, 0.2, 0.03, 0.012, '#3a4048'); // pannello
    bx(-0.07, 0.62, 0.292, 0.09, 0.09, 0.016, YE); bx(-0.07, 0.645, 0.286, 0.05, 0.04, 0.02, '#e1261c'); // emergenza
    bx(0.07, 0.635, 0.292, 0.05, 0.05, 0.016, GR);
    [0.6, 1.2].forEach(function (z) { bx(0.181, 0.25, z, 0.004, 1.0, 0.012, '#c9cdd2'); }); // porte quadro
    cy(0.12, 1.37, 1.32, 0.03, 0.1, '#3dff7a');                             // spia
    return g;
  }

  /* ========================================================================= */
  function View(container) {
    var self = this;
    this.el = container;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xeef0f2);
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.02, 60);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(3.2, -3.0, 2.4);
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    if (THREE.sRGBEncoding) this.renderer.outputEncoding = THREE.sRGBEncoding;
    container.appendChild(this.renderer.domElement);
    this.controls = new THREE.OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0, 0.5);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.addEventListener('change', function () { self.dirty = true; });

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xb9c0c8, 0.75));
    var sun = new THREE.DirectionalLight(0xffffff, 0.75); sun.position.set(3, -4, 6); this.scene.add(sun);
    var fill = new THREE.DirectionalLight(0xffffff, 0.3); fill.position.set(-4, 3, 2); this.scene.add(fill);

    this.world = new THREE.Group(); this.scene.add(this.world);
    this.cellGroup = new THREE.Group(); this.world.add(this.cellGroup);
    this.floor = new THREE.Group(); this.world.add(this.floor);
    this.robot = null; this.modelId = null;
    this.q = null; this.qTarget = null;
    this.held = null;
    this.dirty = true;
    this.visible = false;
    this.sig = '';
    this._loop = this._loop.bind(this);
    window.addEventListener('resize', function () { self.resize(); });
  }

  View.prototype.attach = function (parent) {
    if (parent && parent !== this.el && this.el.parentNode !== parent) parent.appendChild(this.el);
    this.visible = true;
    this.resize();
    if (!this._raf) this._raf = requestAnimationFrame(this._loop);
  };
  View.prototype.detach = function () { this.visible = false; };

  View.prototype.resize = function () {
    var w = this.el.clientWidth || 600, h = this.el.clientHeight || 400;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.dirty = true;
  };

  View.prototype.setFloor = function (baseHeight) {
    var z = -(baseHeight || 0) / 1000;
    if (this._floorZ === z) return;
    this._floorZ = z;
    while (this.floor.children.length) this.floor.remove(this.floor.children[0]);
    var pl = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.MeshStandardMaterial({ color: COL.floor, roughness: 1 }));
    pl.position.z = z - 0.001; this.floor.add(pl);
    var grid = new THREE.GridHelper(12, 24, COL.grid, COL.grid);
    grid.rotation.x = Math.PI / 2; grid.position.z = z; this.floor.add(grid);
    if (z < -0.02) {
      var ped = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, -z), new THREE.MeshStandardMaterial({ color: COL.pedestal, roughness: 0.6 }));
      ped.position.z = z / 2; this.floor.add(ped);
    }
    // assi della base robot: X rosso EXON, Y grigio azzurro
    var ax = new THREE.Group();
    [[1, 0, 0, COL.frame], [0, 1, 0, 0x7f93a6]].forEach(function (a) {
      var dir = new THREE.Vector3(a[0], a[1], a[2]);
      ax.add(new THREE.ArrowHelper(dir, new THREE.Vector3(0, 0, z + 0.002), 0.45, a[3], 0.06, 0.035));
    });
    this.floor.add(ax);
    this.dirty = true;
  };

  /** carica il modello del robot (public/models/jaka/<id>.json + .bin) */
  View.prototype.setModel = function (id, tool) {
    var self = this;
    id = id || 'jaka_zu12';
    var toolSig = JSON.stringify([tool.tcpOffsetZ, tool.yawOffset, tool.gripperSize]);
    if (this.modelId === id) {
      if (this.robot && this._toolSig !== toolSig) this._setTool(tool);
      return Promise.resolve();
    }
    this.modelId = id;
    this.loading = true;
    var base = 'models/jaka/' + id;
    return loadJson(base + '.json').then(function (model) {
      return loadBin('models/jaka/' + model.bin).then(function (buf) {
        if (self.robot) self.world.remove(self.robot.root);
        self.robot = buildRobot(model, buf);
        self.model = model;
        self.kin = window.Kinematics ? new Kinematics.Robot(model) : null;
        self.world.add(self.robot.root);
        self._setTool(tool);
        self.loading = false;
        if (self.q) self._applyJoints(self.q);
        else self._applyJoints([0, 90, -90, 90, 90, 0]);
        self.dirty = true;
      });
    }).catch(function (e) { self.loading = false; self.error = 'Modello 3D non caricato: ' + e.message; self.dirty = true; });
  };

  View.prototype._setTool = function (tool) {
    this.tool = tool;
    this._toolSig = JSON.stringify([tool.tcpOffsetZ, tool.yawOffset, tool.gripperSize]);
    var f = this.robot.flange;
    while (f.children.length) f.remove(f.children[0]);
    f.add(buildGripper(tool));
    this.tcp = new THREE.Group();
    this.tcp.position.z = (tool.tcpOffsetZ || 0) / 1000;
    this.tcp.rotation.z = -(tool.yawOffset || 0) * D;
    f.add(this.tcp);
    this.held = null;
    this.dirty = true;
  };

  View.prototype._applyJoints = function (q) {
    if (!this.robot) return;
    for (var i = 0; i < 6; i++) this.robot.joints[i].g.quaternion.setFromAxisAngle(this.robot.joints[i].axis, (q[i] || 0) * D);
    this.dirty = true;
  };

  /** giunti in gradi dal controller (o dal simulatore); il movimento tra due letture viene addolcito */
  View.prototype.setJoints = function (q) {
    if (!q || q.length < 6) return;
    this.qTarget = q.slice(0, 6);
    if (!this.q) { this.q = this.qTarget.slice(); this._applyJoints(this.q); }
  };

  /** oggetto in presa: { l, w, h } mm (scatola) o { l, w, h, sheet:true }; null = niente */
  View.prototype.setHeld = function (obj) {
    var sig = obj ? [obj.l, obj.w, obj.h, obj.sheet ? 1 : 0].join('x') : '';
    if (sig === this._heldSig || !this.tcp) return;
    this._heldSig = sig;
    if (this.held) { this.tcp.remove(this.held); this.held = null; }
    if (obj) {
      var h = Math.max(0.003, obj.h / 1000);
      this.held = boxMesh(obj.l / 1000, obj.w / 1000, h, obj.sheet ? COL.sheet : COL.boxHeld, !obj.sheet);
      this.held.position.z = h / 2;
      this.tcp.add(this.held);
    }
    this.dirty = true;
  };

  /**
   * Cella da disegnare: { cell, stations:[{station, recipe, tasks, taskIndex}], sheetStacks:[{pose, recipe, used}], lineBoxes:{id:{l,w,h,ready}} }
   * Ricostruita solo quando cambia qualcosa.
   */
  View.prototype.setCell = function (d) {
    var sig = JSON.stringify([d.cell.lines, d.cell.stations, d.cell.robot.baseHeight, d.cell.robot.station, d.stations.map(function (s) {
      return [s.station.id, s.recipe ? s.recipe.id + ':' + s.recipe._rev : '', s.taskIndex];
    }), d.sheetStacks.map(function (s) { return [s.recipe.id, s.recipe._rev, s.used]; }), d.lineBoxes]);
    this.setFloor(d.cell.robot.baseHeight || 0);
    if (sig === this.sig) return;
    this.sig = sig;
    var g = this.cellGroup;
    while (g.children.length) g.remove(g.children[0]);
    var floorZ = -(d.cell.robot.baseHeight || 0) / 1000;
    var self = this;
    this.focus = [];
    if (d.cell.robot.station === 'exon-cobot') g.add(exonStation(floorZ));

    // nastri e scatola in attesa
    d.cell.lines.forEach(function (ln) {
      if (!ln.enabled || !ln.taught || !isPose(ln.conveyorPose)) return;
      var bx = d.lineBoxes[ln.id] || { l: 400, w: 300, h: 250, ready: false };
      var m = poseMatrix(ln.conveyorPose);
      var o = new THREE.Group();
      // solo la rotazione attorno a Z: il nastro è orizzontale
      var yaw = Math.atan2(m.elements[1], m.elements[0]);
      o.position.set(ln.conveyorPose[0] / 1000, ln.conveyorPose[1] / 1000, ln.conveyorPose[2] / 1000);
      o.rotation.z = yaw;
      // il nastro arriva da fuori: si allunga dalla parte lontana dal robot
      var dirX = Math.cos(yaw), dirY = Math.sin(yaw);
      var away = (o.position.x * dirX + o.position.y * dirY) >= 0 ? 1 : -1;
      var len = (ln.conveyorLength || 3000) / 1000, wid = (ln.conveyorWidth || 550) / 1000, height = o.position.z - floorZ;
      var cv = conveyorMesh(len, wid, height);
      cv.position.x = away * (len / 2 - bx.l / 2000);
      o.add(cv);
      // fermo in fondo alla rulliera
      var stop = new THREE.Mesh(new THREE.BoxGeometry(0.03, Math.min(0.5, wid), 0.1), new THREE.MeshStandardMaterial({ color: 0x2a2f36 }));
      stop.position.set(-away * (bx.l / 2000 + 0.02), 0, 0.05); o.add(stop);
      if (bx.ready) {
        var b = boxMesh(bx.l / 1000, bx.w / 1000, bx.h / 1000, COL.box);
        b.position.z = bx.h / 2000; o.add(b);
      }
      var lb = label(ln.name || ('Linea ' + ln.id));
      lb.position.set(0, 0, bx.h / 1000 + 0.18); o.add(lb);
      g.add(o);
      self.focus.push(o.position.clone());
    });

    // pallet con le scatole posate
    d.stations.forEach(function (s) {
      var st = s.station;
      if (!st.enabled || !st.frameTaught || !isPose(st.frame)) return;
      var rc = s.recipe;
      var f = new THREE.Group();
      f.applyMatrix4(poseMatrix(st.frame));
      var pal = rc ? rc.pallet : { length: 1200, width: 800, height: 144 };
      f.add(palletMesh(pal));
      if (rc && s.tasks) {
        var il = rc.interlayer || {};
        for (var i = 0; i < Math.min(s.taskIndex, s.tasks.length); i++) {
          var t = s.tasks[i], m;
          if (t.kind === 'sheet') {
            m = boxMesh((il.length || pal.length) / 1000, (il.width || pal.width) / 1000, Math.max(0.003, (il.thickness || 3) / 1000), COL.sheet, false);
          } else {
            m = boxMesh(rc.box.length / 1000, rc.box.width / 1000, rc.box.height / 1000, COL.box);
          }
          m.position.set(t.x / 1000, t.y / 1000, (t.baseZ + t.topZ) / 2000);
          m.rotation.z = (t.rot || 0) * D;
          f.add(m);
        }
      }
      var lb = label(st.name || ('Pallet ' + st.id));
      lb.position.set(pal.length / 2000, pal.width / 2000, (rc ? s.tasks.length && s.tasks[s.tasks.length - 1].topZ : 0) / 1000 + 0.25);
      f.add(lb);
      // asse X del pallet (dal primo punto insegnato)
      f.add(new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 0.003), 0.3, COL.frame, 0.05, 0.03));
      g.add(f);
      self.focus.push(new THREE.Vector3().setFromMatrixPosition(poseMatrix(st.frame)));
    });

    // pile delle interfalde (una per ricetta)
    d.sheetStacks.forEach(function (s) {
      var il = s.recipe.interlayer, p = il.pickPose;
      if (!isPose(p)) return;
      var m = poseMatrix(p);
      var yaw = Math.atan2(m.elements[1], m.elements[0]);
      var o = new THREE.Group();
      o.position.set(p[0] / 1000, p[1] / 1000, p[2] / 1000);
      o.rotation.z = yaw;
      var th = (il.thickness || 3) / 1000, n = Math.max(0, (il.stackCount || 1) - (il.decrementPick ? s.used : 0));
      var hgt = Math.max(0.003, n * th);
      var top = il.decrementPick ? 0 - s.used * th : 0;
      var st = boxMesh((il.length || 1200) / 1000, (il.width || 800) / 1000, hgt, COL.sheet, false);
      st.position.z = top - hgt / 2; o.add(st);
      var pal = palletMesh({ length: il.length || 1200, width: il.width || 800, height: 144 });
      pal.position.set(-(il.length || 1200) / 2000, -(il.width || 800) / 2000, top - hgt);
      o.add(pal);
      var lb = label('Interfalde ' + (s.recipe.name || s.recipe.id));
      lb.position.z = top + 0.2; o.add(lb);
      g.add(o);
    });
    this.dirty = true;
  };

  /* punti di vista: direzione da cui si guarda; distanza e centro si adattano a tutta la cella */
  var VIEWS = {
    iso: [-1, -0.85, 0.8],
    alto: [0, -0.03, 1],
    fronte: [-1, 0, 0.25],
    lato: [0, -1, 0.18],
  };
  View.prototype.view = function (name) {
    var dir = VIEWS[name] || VIEWS.iso;
    var box = new THREE.Box3();
    box.expandByObject(this.cellGroup);
    if (this.robot) box.expandByObject(this.robot.root);
    // le rulliere lunghe non devono allontanare troppo la camera: si guarda la zona di lavoro (2,6 m attorno al robot)
    box.intersect(new THREE.Box3(new THREE.Vector3(-2.6, -2.6, -3), new THREE.Vector3(2.6, 2.6, 3)));
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, -1, 0), new THREE.Vector3(1, 1, 1.5));
    var c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    var r = Math.max(size.x, size.y, size.z * 1.2) * 0.62;
    var v = new THREE.Vector3(dir[0], dir[1], dir[2]).normalize();
    var fov = this.camera.fov * D, aspect = Math.max(0.6, Math.min(this.camera.aspect, 1.6));
    var dist = r / Math.tan(fov / 2) / (aspect < 1 ? aspect : 1) * (aspect > 1.2 ? 0.95 : 1.05);
    this.camera.position.copy(c).add(v.multiplyScalar(dist));
    this.controls.target.copy(c);
    this.controls.update();
    this.dirty = true;
  };

  View.prototype._loop = function () {
    this._raf = null;
    if (!this.visible) return;
    this._raf = requestAnimationFrame(this._loop);
    if (this.qTarget && this.q) {
      var moved = false;
      for (var i = 0; i < 6; i++) {
        var d = this.qTarget[i] - this.q[i];
        if (Math.abs(d) > 0.01) { this.q[i] += d * 0.35; moved = true; } else this.q[i] = this.qTarget[i];
      }
      if (moved) this._applyJoints(this.q);
    }
    this.controls.update();
    if (this.dirty) {
      this.dirty = false;
      this.renderer.render(this.scene, this.camera);
    }
  };

  return { View: View, poseMatrix: poseMatrix };
}());
