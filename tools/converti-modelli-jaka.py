"""Converte i modelli URDF + STL ufficiali JAKA (repository pubblico JakaCobot/jaka_robot, ROS)
nei file leggeri che l'HMI usa per la vista 3D: public/models/jaka/<modello>.json + <modello>.bin.

Uso (solo in sviluppo, il risultato si mette nel repository e l'app non ha bisogno di internet):
  pip install trimesh pyfqmr scipy networkx
  python3 -I tools/converti-modelli-jaka.py <cartella jaka_description> public/models/jaka

Il .bin contiene per ogni link: posizioni int16 (quantizzate sul riquadro del link), normali int8, indici uint16.
"""
import sys, os, json, struct, glob
import xml.etree.ElementTree as ET
import numpy as np
import trimesh
import pyfqmr

SRC, OUT = sys.argv[1], sys.argv[2]
TARGET = {'base': 2500, 'link': 3500}
NAMES = {
    'jaka_zu3': 'JAKA Zu 3', 'jaka_zu5': 'JAKA Zu 5', 'jaka_zu7': 'JAKA Zu 7', 'jaka_zu12': 'JAKA Zu 12',
    'jaka_zu18': 'JAKA Zu 18', 'jaka_zu20': 'JAKA Zu 20', 'jaka_zu30': 'JAKA Zu 30',
    'jaka_s5': 'JAKA S 5', 'jaka_s7': 'JAKA S 7', 'jaka_s12': 'JAKA S 12',
    'jaka_a5': 'JAKA A 5', 'jaka_a12': 'JAKA A 12', 'jaka_pro16': 'JAKA Pro 16', 'jaka_Pro 7': 'JAKA Pro 7',
    'jaka_minicobo': 'JAKA MiniCobo',
}

def floats(s, n=3):
    v = [float(x) for x in (s or '').split()] if s else []
    return v + [0.0] * (n - len(v))

def cluster(m, cell):
    # raggruppa i vertici su una griglia (cell in m): toglie i ventagli di triangoli lunghi dei CAD che bloccano la riduzione
    k = np.floor(m.vertices / cell).astype(np.int64)
    u, inv = np.unique(k, axis=0, return_inverse=True); inv = inv.reshape(-1)
    cnt = np.bincount(inv); pos = np.zeros((len(u), 3))
    for d in range(3): pos[:, d] = np.bincount(inv, m.vertices[:, d]) / cnt
    f = inv[m.faces]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
    f = f[np.sort(np.unique(np.sort(f, axis=1), axis=0, return_index=True)[1])]
    return trimesh.Trimesh(pos, f, process=True)

def simplify(m, faces):
    m = cluster(m, 0.002)
    if len(m.faces) <= faces:
        return m
    s = pyfqmr.Simplify(); s.setMesh(m.vertices, m.faces)
    s.simplify_mesh(target_count=faces, aggressiveness=7, preserve_border=False, verbose=0)
    v, f, _ = s.getMesh()
    return trimesh.Trimesh(v, f, process=True)

os.makedirs(OUT, exist_ok=True)
index = []
for urdf in sorted(glob.glob(os.path.join(SRC, 'urdf', '*.urdf'))):
    key = os.path.splitext(os.path.basename(urdf))[0]
    rid = key.lower().replace(' ', '')
    root = ET.parse(urdf).getroot()
    links = {l.get('name'): l for l in root.findall('link')}
    joints = root.findall('joint')
    chain, base_origin = [], [0, 0, 0, 0, 0, 0]
    base = None
    for j in joints:
        if j.get('type') == 'fixed' and j.find('parent').get('link') == 'world':
            base = j.find('child').get('link')
            o = j.find('origin')
            if o is not None:
                base_origin = floats(o.get('xyz')) + floats(o.get('rpy'))
    if base is None:
        print('salto', key); continue
    cur = base
    while True:
        nxt = [j for j in joints if j.find('parent').get('link') == cur and j.get('type') in ('revolute', 'continuous')]
        if not nxt: break
        j = nxt[0]; o = j.find('origin'); a = j.find('axis'); lim = j.find('limit')
        chain.append({'name': j.get('name'), 'child': j.find('child').get('link'),
                      'xyz': floats(o.get('xyz')), 'rpy': floats(o.get('rpy')),
                      'axis': floats(a.get('xyz')) if a is not None else [0, 0, 1],
                      'limit': [float(lim.get('lower')), float(lim.get('upper'))] if lim is not None else [-6.28, 6.28]})
        cur = j.find('child').get('link')
    if len(chain) != 6:
        print('salto (non 6 assi)', key); continue
    blob = bytearray(); parts = []
    for i, lname in enumerate([base] + [c['child'] for c in chain]):
        l = links[lname]; mesh_el = l.find('visual/geometry/mesh'); vo = l.find('visual/origin')
        fn = mesh_el.get('filename').split('/meshes/')[-1]
        m = trimesh.load(os.path.join(SRC, 'meshes', fn), force='mesh')
        m.merge_vertices()
        m = simplify(m, TARGET['base' if i == 0 else 'link'])
        m = m.smooth_shaded if hasattr(m, 'smooth_shaded') else m
        v = np.asarray(m.vertices, dtype=np.float64); n = np.asarray(m.vertex_normals); f = np.asarray(m.faces)
        if len(v) > 65535:
            raise SystemExit('troppi vertici ' + key + ' ' + lname)
        lo = v.min(0); hi = v.max(0); sc = np.maximum(hi - lo, 1e-6)
        q = np.round((v - lo) / sc * 65535 - 32768).astype(np.int16)
        nq = np.round(np.clip(n, -1, 1) * 127).astype(np.int8)
        off = len(blob)
        blob += q.tobytes(); 
        while len(blob) % 4: blob += b'\0'
        noff = len(blob); blob += nq.tobytes()
        while len(blob) % 4: blob += b'\0'
        ioff = len(blob); blob += f.astype(np.uint16).tobytes()
        while len(blob) % 4: blob += b'\0'
        parts.append({'link': lname, 'vertices': int(len(v)), 'triangles': int(len(f)),
                      'pos': off, 'nrm': noff, 'idx': ioff, 'min': [round(x, 6) for x in lo], 'size': [round(x, 6) for x in sc],
                      'origin': (floats(vo.get('xyz')) + floats(vo.get('rpy'))) if vo is not None else [0] * 6})
    reach = sum(abs(c['xyz'][0]) + abs(c['xyz'][1]) for c in chain)
    info = {'id': rid, 'name': NAMES.get(key, key), 'source': 'JakaCobot/jaka_robot ' + os.path.basename(urdf),
            'units': 'm', 'base': base_origin, 'joints': chain, 'links': parts, 'bin': rid + '.bin', 'bytes': len(blob)}
    with open(os.path.join(OUT, rid + '.bin'), 'wb') as fh: fh.write(blob)
    with open(os.path.join(OUT, rid + '.json'), 'w') as fh: json.dump(info, fh, separators=(',', ':'))
    index.append({'id': rid, 'name': info['name'], 'triangles': sum(p['triangles'] for p in parts), 'bytes': len(blob)})
    print(rid, info['name'], index[-1]['triangles'], 'triangoli', len(blob) // 1024, 'kB')
index.sort(key=lambda r: r['name'])
with open(os.path.join(OUT, 'index.json'), 'w') as fh: json.dump(index, fh, indent=1)
