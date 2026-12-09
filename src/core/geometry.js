'use strict';
/**
 * Geometria per pose JAKA.
 *
 * Convenzione JAKA: posa cartesiana = [x, y, z, rx, ry, rz]
 *   - x, y, z in mm
 *   - rx, ry, rz in gradi, angoli RPY ad assi fissi X-Y-Z:  R = Rz(rz) * Ry(ry) * Rx(rx)
 *
 * Le matrici di rotazione sono array 3x3 (righe).
 */

const DEG = Math.PI / 180;

function rotX(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [[1, 0, 0], [0, c, -s], [0, s, c]];
}
function rotY(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [[c, 0, s], [0, 1, 0], [-s, 0, c]];
}
function rotZ(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [[c, -s, 0], [s, c, 0], [0, 0, 1]];
}

function matMul(A, B) {
  const R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      R[i][j] = A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j];
    }
  }
  return R;
}

function matVec(A, v) {
  return [
    A[0][0] * v[0] + A[0][1] * v[1] + A[0][2] * v[2],
    A[1][0] * v[0] + A[1][1] * v[1] + A[1][2] * v[2],
    A[2][0] * v[0] + A[2][1] * v[1] + A[2][2] * v[2],
  ];
}

function transpose(A) {
  return [[A[0][0], A[1][0], A[2][0]], [A[0][1], A[1][1], A[2][1]], [A[0][2], A[1][2], A[2][2]]];
}

/** RPY (gradi) -> matrice. R = Rz * Ry * Rx */
function rpyToMatrix(rx, ry, rz) {
  return matMul(rotZ(rz * DEG), matMul(rotY(ry * DEG), rotX(rx * DEG)));
}

/** Matrice -> RPY (gradi), inversa di rpyToMatrix. */
function matrixToRpy(R) {
  const sy = -R[2][0];
  let rx, ry, rz;
  if (Math.abs(sy) < 0.999999) {
    ry = Math.asin(sy);
    rx = Math.atan2(R[2][1], R[2][2]);
    rz = Math.atan2(R[1][0], R[0][0]);
  } else {
    // gimbal lock
    ry = sy > 0 ? Math.PI / 2 : -Math.PI / 2;
    rx = Math.atan2(-R[1][2], R[1][1]);
    rz = 0;
  }
  return [rx / DEG, ry / DEG, rz / DEG];
}

/** Posa [x,y,z,rx,ry,rz] -> trasformazione {R, t} */
function poseToTransform(p) {
  return { R: rpyToMatrix(p[3], p[4], p[5]), t: [p[0], p[1], p[2]] };
}

function transformToPose(T) {
  const rpy = matrixToRpy(T.R);
  return [T.t[0], T.t[1], T.t[2], rpy[0], rpy[1], rpy[2]].map(round4);
}

/** Composizione A * B */
function compose(A, B) {
  const t = matVec(A.R, B.t);
  return { R: matMul(A.R, B.R), t: [t[0] + A.t[0], t[1] + A.t[1], t[2] + A.t[2]] };
}

function invert(T) {
  const Rt = transpose(T.R);
  const t = matVec(Rt, T.t);
  return { R: Rt, t: [-t[0], -t[1], -t[2]] };
}

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function norm(a) { return Math.sqrt(dot(a, a)); }
function normalize(a) {
  const n = norm(a);
  if (n < 1e-9) throw new Error('Vettore nullo: punti coincidenti o allineati');
  return [a[0] / n, a[1] / n, a[2] / n];
}

/**
 * Sistema di riferimento pallet da 3 punti (come la calibrazione UCS a 3 punti JAKA):
 *  - origin: angolo del pallet (superficie)
 *  - xPoint: un punto lungo l'asse +X
 *  - xyPoint: un punto nel piano XY dal lato +Y
 * Restituisce la posa [x,y,z,rx,ry,rz] del frame nel sistema base del robot.
 */
function frameFrom3Points(origin, xPoint, xyPoint) {
  const o = origin.slice(0, 3), px = xPoint.slice(0, 3), pxy = xyPoint.slice(0, 3);
  const ex = normalize(sub(px, o));
  const v = sub(pxy, o);
  const ez = normalize(cross(ex, v));
  const ey = cross(ez, ex);
  const R = [[ex[0], ey[0], ez[0]], [ex[1], ey[1], ez[1]], [ex[2], ey[2], ez[2]]];
  return transformToPose({ R, t: o });
}

function round4(v) {
  const r = Math.round(v * 10000) / 10000;
  return Object.is(r, -0) ? 0 : r;
}

/** Normalizza un angolo in gradi nell'intervallo (-180, 180] */
function wrapDeg(a) {
  let x = ((a + 180) % 360 + 360) % 360 - 180;
  if (x === -180) x = 180;
  return x;
}

module.exports = {
  DEG, rotX, rotY, rotZ, matMul, matVec, transpose,
  rpyToMatrix, matrixToRpy, poseToTransform, transformToPose,
  compose, invert, frameFrom3Points, round4, wrapDeg, norm, sub,
};
