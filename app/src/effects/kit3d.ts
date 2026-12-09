// Minimal 3D for Canvas 2D effects: vectors, a look-at camera with roll, perspective projection with a near plane,
// and a smooth path sampler. Everything is plain math on numbers so render(t) stays a pure function of t.

export type V3 = [number, number, number];
export const v3 = (x: number, y: number, z: number): V3 => [x, y, z];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const mix3 = (a: V3, b: V3, k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
export const UP: V3 = [0, 1, 0];

export interface Cam { pos: V3; f: V3; r: V3; u: V3; F: number; cx: number; cy: number; cr: number; sr: number; near: number }

/** a camera at `pos` looking at `target`, `F` = focal length in pixels, rolled by `roll` radians */
export function lookAt(pos: V3, target: V3, F: number, W: number, H: number, roll = 0, near = 0.15): Cam {
  const f = norm(sub(target, pos));
  let r = cross(f, UP);
  if (len(r) < 1e-4) r = [1, 0, 0];
  r = norm(r);
  const u = cross(r, f);
  return { pos, f, r, u, F, cx: W / 2, cy: H / 2, cr: Math.cos(roll), sr: Math.sin(roll), near };
}

export interface Proj { x: number; y: number; z: number; s: number }
/** screen position, depth and pixels-per-unit at that depth; null behind the near plane */
export function project(c: Cam, p: V3): Proj | null {
  const d = sub(p, c.pos);
  const z = dot(d, c.f);
  if (z < c.near) return null;
  const xc = (dot(d, c.r) / z) * c.F, yc = (dot(d, c.u) / z) * c.F;
  const x = xc * c.cr - yc * c.sr, y = xc * c.sr + yc * c.cr;
  return { x: c.cx + x, y: c.cy - y, z, s: c.F / z };
}

/** a smoothly interpolated sampled path (positions at a fixed rate in time) */
export class Path3 {
  constructor(public readonly hz: number, public readonly x: Float32Array, public readonly y: Float32Array, public readonly z: Float32Array) {}
  get n(): number { return this.x.length; }
  at(t: number): V3 {
    const k = Math.max(0, Math.min(this.n - 1.001, t * this.hz)), i = Math.floor(k), u = k - i;
    return [this.x[i] + (this.x[i + 1] - this.x[i]) * u, this.y[i] + (this.y[i + 1] - this.y[i]) * u, this.z[i] + (this.z[i + 1] - this.z[i]) * u];
  }
  tangent(t: number, dt = 0.25): V3 { return norm(sub(this.at(t + dt), this.at(t - dt))); }
}

/** a camera from an explicit basis (forward, right, up), for views where a look-at with world-up degenerates */
export function basisCam(pos: V3, f: V3, r: V3, u: V3, F: number, W: number, H: number, roll = 0, near = 0.15): Cam {
  return { pos, f: norm(f), r: norm(r), u: norm(u), F, cx: W / 2, cy: H / 2, cr: Math.cos(roll), sr: Math.sin(roll), near };
}

/** camera-space coordinates (right, up, depth) of a world point */
export function toCam(c: Cam, p: V3): V3 { const d = sub(p, c.pos); return [dot(d, c.r), dot(d, c.u), dot(d, c.f)]; }
/** screen position of a camera-space point (depth must be ≥ near) */
export function camToScreen(c: Cam, q: V3): { x: number; y: number } {
  const xc = (q[0] / q[2]) * c.F, yc = (q[1] / q[2]) * c.F;
  return { x: c.cx + xc * c.cr - yc * c.sr, y: c.cy - (xc * c.sr + yc * c.cr) };
}
/** project a 3D polygon, clipped against the near plane; null if nothing is in front of the camera */
export function projectPoly(c: Cam, pts: V3[]): { x: number; y: number }[] | null {
  const q = pts.map((p) => toCam(c, p));
  const out: V3[] = [];
  for (let i = 0; i < q.length; i++) {
    const a = q[i], b = q[(i + 1) % q.length], ina = a[2] >= c.near, inb = b[2] >= c.near;
    if (ina) out.push(a);
    if (ina !== inb) { const k = (c.near - a[2]) / (b[2] - a[2]); out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, c.near]); }
  }
  return out.length >= 3 ? out.map((p) => camToScreen(c, p)) : null;
}

/** a table of distance travelled at `hz` samples per second for a speed that is a function of time */
export function integrate(duration: number, hz: number, speedAt: (t: number) => number): Float32Array {
  const n = Math.ceil(duration * hz) + 3, s = new Float32Array(n);
  for (let k = 1; k < n; k++) s[k] = s[k - 1] + speedAt(k / hz) / hz;
  return s;
}
export function tableAt(tab: Float32Array, hz: number, t: number): number {
  const k = Math.max(0, Math.min(tab.length - 1.001, t * hz)), i = Math.floor(k);
  return tab[i] + (tab[i + 1] - tab[i]) * (k - i);
}
/** 0..1 rising over `span` seconds before the next drop (a build-up), 0 elsewhere */
export function buildUp(drops: number[], t: number, span = 4): number {
  for (const d of drops) if (t < d && t > d - span) { const u = 1 - (d - t) / span; return u * u; }
  return 0;
}
/** seconds since the latest time in `arr` at or before t (large if none) */
export function since(arr: number[], t: number): number {
  let best = 1e9;
  for (const x of arr) if (x <= t && t - x < best) best = t - x;
  return best;
}
