// CUBE — every line is set as a justified lockup on one face of a giant cube floating in the dark. When the next
// line comes the cube makes a hard quarter turn (left, right, up or down) and the line slams onto the fresh face that
// turns toward you; the faces you turned away from keep their lines, so the sides of the cube are covered with the
// song so far. Faces come in bold colour sets (black, cream, red, navy…), lit from above so each side reads as solid.
// In choruses the camera swings wider and higher so more of the cube is seen; it bumps on drops and sways gently
// while a line is sung. No labels, no numbers.
// Reduce motion: words fade in, the turns are slower, no sway or bumps.
import { Canvas2DEffect, type EffectContext, type EffectMeta, select, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { type Ctx2D, clamp01, easeOutQuint, subtitle, lineAt } from '../render/textkit.ts';
import { hash01 } from '../analysis/dsp.ts';
import { type V3, type Cam, lookAt, project, projectPoly, dot, sub, norm, since } from './kit3d.ts';
import { type KW, type Slot, lineWords, titleWords, chunks, justify, TrackN, word3D, inOut, outCubic } from './kinetic.ts';

interface Face { bg: string; ink: string; acc: string }
interface Pal { bg: [string, string]; faces: Face[] }
const PALS: Record<string, Pal> = {
  Classic: { bg: ['#25211C', '#060505'], faces: [
    { bg: '#141414', ink: '#F3EEE4', acc: '#E4262C' }, { bg: '#EEE7DA', ink: '#141414', acc: '#E4262C' },
    { bg: '#D8261F', ink: '#FFF6EA', acc: '#141414' }, { bg: '#1A2A66', ink: '#F3EEE4', acc: '#F4C531' }] },
  Pop: { bg: ['#1C1A2E', '#05040A'], faces: [
    { bg: '#FFD400', ink: '#111111', acc: '#E5007E' }, { bg: '#E5007E', ink: '#FFFFFF', acc: '#FFD400' },
    { bg: '#00A3D9', ink: '#FFFFFF', acc: '#111111' }, { bg: '#111111', ink: '#FFFFFF', acc: '#FFD400' }] },
  Steel: { bg: ['#23262A', '#060708'], faces: [
    { bg: '#E9E9E6', ink: '#111111', acc: '#F26B1D' }, { bg: '#151617', ink: '#EDEDED', acc: '#F26B1D' },
    { bg: '#5E646B', ink: '#FFFFFF', acc: '#111111' }, { bg: '#F26B1D', ink: '#111111', acc: '#FFFFFF' }] },
};
const LIGHT = new Set(['chorus', 'drop', 'hook']);
const HALF = 5, B = 8.4;
const LDIR = norm([0.35, 0.75, 0.55]);

type M3 = number[]; // row-major 3×3
const I3: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const mm = (a: M3, b: M3): M3 => { const o = new Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) o[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]; return o; };
const mv = (m: M3, v: V3): V3 => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const mtv = (m: M3, v: V3): V3 => [m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2]];
const rx = (a: number): M3 => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
const ry = (a: number): M3 => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
const rnd = (v: V3): V3 => [Math.round(v[0]), Math.round(v[1]), Math.round(v[2])];
const fkey = (n: V3) => `${n[0]},${n[1]},${n[2]}`;

interface CW { w: KW; key: string; s: Slot; o: [number, number]; cap: number; col: 0 | 1; slam: boolean; from: number }
interface CLine { words: CW[]; start: number; lastLand: number; end: number; t0: number; t1: number; axis: 0 | 1; ang: number; R: M3; n: V3; r: V3; dn: V3; face: Face; fk: string }
const FACES: V3[] = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];

export class Cube extends Canvas2DEffect {
  static meta: EffectMeta = {
    id: 'cube', name: 'Cube', kind: '2d',
    description: 'Each line slams onto a face of a giant cube floating in the dark; the cube makes a hard quarter turn for every new line and keeps the old lines on the faces it turned away, in bold colour blocks lit from above.',
    affinity: aff(0.8, 0.45, 0.6, 0.5, 0.75, 0.6, 0.55, 0.75),
    supportsTransparent: false, ownsTitle: true,
    params: [select('palette', 'Palette', 'Look', 'Classic', ['Classic', 'Pop', 'Steel'])],
  };
  readonly meta = Cube.meta;
  private lines: CLine[] = [];
  private t0s: number[] = [];
  private starts: number[] = [];
  private byFace = new Map<string, number[]>();
  private cam = new TrackN([0.26, 0.2, 20.3, 0.02]);
  private P: Pal = PALS.Classic;

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const ly = this.ly, s = this.s, a = this.a, reduce = s.reduceMotion;
    this.P = PALS[this.str('palette')] ?? PALS.Classic;
    const title = s.title || ly.meta?.title || '';
    const seq: { ws: KW[]; li: number; section: number }[] = [];
    const first = ly.lines[0]?.start ?? a.duration;
    if (title && first > 2.4) { const ws = titleWords(title, s, 0.4, 0.3); if (ws.length) seq.push({ ws, li: -1, section: ly.lines[0]?.section ?? 0 }); }
    ly.lines.forEach((_l, li) => { const ws = lineWords(ly, li, s); if (ws.length) seq.push({ ws, li, section: ly.lines[li].section }); });
    // the camera's side for each section: the cube always turns a hidden face toward you
    const side = (sec: number): [number, number, boolean] => {
      const lt = LIGHT.has(a.sections[sec]?.label ?? ''), h = hash01(this.seed * 3 + sec * 17 + 1, 1, 0);
      return [h < 0.5 ? 1 : -1, lt || hash01(this.seed * 3 + sec * 17 + 1, 2, 0) < 0.75 ? 1 : -1, lt];
    };
    const cam = new TrackN((() => { const [sx, sy] = side(seq[0]?.section ?? 0); return [0.44 * sx, 0.3 * sy, 21, 0.025 * sx]; })());
    let R = I3, prevAxis = -1, prevAng = 0, lastSec = -1, colPrev = -1, prevEnd = -Infinity, prevT1 = -Infinity;
    this.lines = [];
    seq.forEach((q, qi) => {
      const h = (b: number, c = 0) => hash01(this.seed * 7 + qi * 211 + 5, b, c);
      const [sx, sy, wide] = side(q.section);
      if (q.section !== lastSec) {
        const t = Math.max(0, q.ws[0].land - 1.2);
        cam.key(t, reduce ? 2.4 : 1.6, wide ? [0.64 * sx, 0.5, 23.4, 0.035 * sx] : [0.44 * sx, 0.3 * sy, 21, 0.025 * sx], inOut);
        lastSec = q.section;
      }
      let t1 = q.ws[0].land - 0.04;
      const t0 = Math.max(prevT1 + 0.02, t1 - Math.min(reduce ? 1.0 : 0.62, Math.max(0.3, t1 - Math.max(prevEnd - 0.2, t1 - 1))));
      t1 = Math.max(t1, t0 + 0.12);
      if (qi) prevT1 = t1;
      let axis: 0 | 1 = h(1) < 0.6 ? 1 : 0, ang = axis ? (Math.PI / 2) * sx : -(Math.PI / 2) * sy;
      if (axis === prevAxis && Math.abs(ang + prevAng) < 1e-6) { axis = (1 - axis) as 0 | 1; ang = axis ? (Math.PI / 2) * sx : -(Math.PI / 2) * sy; }
      if (qi) { R = mm(axis ? ry(ang) : rx(ang), R); prevAxis = axis; prevAng = ang; }
      const n = rnd(mtv(R, [0, 0, 1])), r = rnd(mtv(R, [1, 0, 0])), dn = rnd(mtv(R, [0, -1, 0]));
      let ci = Math.floor(h(3) * this.P.faces.length);
      if (ci === colPrev) ci = (ci + 1) % this.P.faces.length;
      colPrev = ci;
      const face = this.P.faces[ci];
      this.lines.push({ ...this.layout(q.ws, qi), t0: qi ? t0 : -1e9, t1: qi ? t1 : -1e9, axis, ang, R, n, r, dn, face, fk: fkey(n) });
      prevEnd = Math.max(q.ws[q.ws.length - 1].end, q.ws[q.ws.length - 1].land + 0.3);
    });
    const last = seq[seq.length - 1];
    if (last) { const [sx] = side(last.section); cam.key(Math.max(last.ws[last.ws.length - 1].end, last.ws[last.ws.length - 1].land + 0.6) + 1, 5, [0.8 * sx, 0.46, 30, 0], inOut); }
    this.cam = cam.done();
    this.t0s = this.lines.map((l) => l.t0);
    this.starts = this.lines.map((l) => l.start);
    this.byFace = new Map();
    this.lines.forEach((l, i) => { const v = this.byFace.get(l.fk) ?? []; v.push(i); this.byFace.set(l.fk, v); });
  }

  private layout(ws: KW[], qi: number): Pick<CLine, 'words' | 'start' | 'lastLand' | 'end'> {
    const h = (b: number, c = 0) => hash01(this.seed * 13 + qi * 389 + 9, b, c);
    const heroKey = ['montserrat', 'bebas', 'barlowCondIt', 'abril'][Math.floor(h(1) * 4)];
    const keys = ws.map((w) => (w.small ? 'montserrat600' : w.hero ? heroKey : 'montserrat'));
    const J = justify(ws, chunks(ws, (i) => h(11, i) < 0.3), { B, maxNat: 6, capMax: 0.34 * B, lead: 0.12, small: 0.4, gap: 0.17, key: (i) => keys[i] });
    const k = Math.min(1, (2 * HALF - 1.6) / Math.max(1e-6, J.h));
    const u0 = HALF - (B * k) / 2, v0 = HALF - (J.h * k) / 2;
    let hi = -1;
    ws.forEach((w, i) => { if (w.hero && (hi < 0 || w.text.length > ws[hi].text.length)) hi = i; });
    const words: CW[] = ws.map((w, i) => {
      const s = J.slots[i];
      return { w, key: keys[i], s, o: [u0 + s.ox * k, v0 + s.oy * k], cap: s.cap * k, col: i === hi && h(5) < 0.8 ? 1 : 0, slam: !w.small, from: h(13, i) < 0.5 ? -1 : 1 };
    });
    return { words, start: ws[0].land, lastLand: ws[ws.length - 1].land, end: Math.max(ws[ws.length - 1].end, ws[0].land + 0.5) };
  }

  /** the cube's rotation at time t */
  private rot(t: number): M3 {
    let lo = 0, hi = this.t0s.length - 1, i = 0;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (this.t0s[m] <= t) { i = m; lo = m + 1; } else hi = m - 1; }
    const L = this.lines[i];
    if (!L || t >= L.t1 || i === 0) return L ? L.R : I3;
    const u = clamp01((t - L.t0) / (L.t1 - L.t0)), e = this.s.reduceMotion ? inOut(u) : 1 + 1.9 * (u - 1) ** 3 + 0.9 * (u - 1) ** 2;
    const back = L.axis ? ry(-L.ang) : rx(-L.ang), prev = mm(back, L.R);
    return mm(L.axis ? ry(L.ang * e) : rx(L.ang * e), prev);
  }

  protected draw(t: number, g: Ctx2D, mask: boolean): void {
    const { W, H } = this, reduce = this.s.reduceMotion;
    const v = this.cam.at(t), D = v[2];
    const pos: V3 = [D * Math.cos(v[1]) * Math.sin(v[0]), D * Math.sin(v[1]), D * Math.cos(v[1]) * Math.cos(v[0])];
    const cam = lookAt(pos, [0, 0, 0], 1.16 * Math.min(W, H), W, H, v[3], 0.2);
    let M = this.rot(t);
    if (!reduce) {
      M = mm(mm(ry(0.035 * Math.sin(t * 0.61 + 1)), rx(0.025 * Math.sin(t * 0.47))), M);
      const bump = 1 + 0.045 * Math.exp(-since(this.a.drops, t) * 7);
      if (bump > 1.0005) M = M.map((x) => x * bump);
    }
    if (!mask) this.backdrop(g, cam);
    // the current line index (for fading out the content a face held before it was reused)
    let lo = 0, hi = this.t0s.length - 1, cur = 0;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (this.t0s[m] <= t) { cur = m; lo = m + 1; } else hi = m - 1; }
    for (const fn of FACES) {
      const nW = mv(M, fn), cW: V3 = [nW[0] * HALF, nW[1] * HALF, nW[2] * HALF];
      if (dot(nW, sub(cam.pos, cW)) <= 0.02) continue;
      const list = this.byFace.get(fkey(fn)) ?? [];
      // what this face shows: the newest line given to it so far, and (briefly) the one it held before
      let k = -1;
      for (const i of list) if (i <= cur) k = i;
      const L = k >= 0 ? this.lines[k] : null;
      const prevK = k >= 0 ? list[list.indexOf(k) - 1] ?? -1 : -1;
      const fade = L && k > 0 ? clamp01((t - L.t0) / Math.max(0.05, (L.t1 - L.t0) * 0.4)) : 1;
      const fr: V3 = L ? L.r : this.anyR(fn), fd: V3 = L ? L.dn : this.anyDn(fn, fr);
      const corner = (x: number, y: number): V3 => mv(M, [fn[0] * HALF + fr[0] * (x - HALF) + fd[0] * (y - HALF), fn[1] * HALF + fr[1] * (x - HALF) + fd[1] * (y - HALF), fn[2] * HALF + fr[2] * (x - HALF) + fd[2] * (y - HALF)]);
      const poly = projectPoly(cam, [corner(0, 0), corner(10, 0), corner(10, 10), corner(0, 10)]);
      if (!poly) continue;
      const path = () => { g.beginPath(); poly.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath(); };
      const shade = 0.5 + 0.5 * Math.max(0, dot(nW, LDIR));
      const oldL = prevK >= 0 && fade < 1 ? this.lines[prevK] : null;
      if (!mask) {
        if (oldL) { g.fillStyle = oldL.face.bg; path(); g.fill(); }
        g.globalAlpha = oldL ? fade : 1; g.fillStyle = L ? L.face.bg : this.P.faces[(FACES.indexOf(fn) + 1) % this.P.faces.length].bg; path(); g.fill(); g.globalAlpha = 1;
      }
      g.save(); path(); g.clip();
      if (oldL) this.words(g, cam, M, fn, oldL, t, mask, 1 - fade);
      if (L) this.words(g, cam, M, fn, L, t, mask, 1);
      if (!mask) {
        if (shade < 0.999) { g.globalAlpha = (1 - shade) * 0.78; g.fillStyle = '#000000'; path(); g.fill(); g.globalAlpha = 1; }
        const rim = g.createLinearGradient(poly[0].x, poly[0].y, poly[2].x, poly[2].y);
        rim.addColorStop(0, 'rgba(255,255,255,0.10)'); rim.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = rim; path(); g.fill();
      }
      g.restore();
      if (!mask) { g.strokeStyle = 'rgba(255,255,255,0.16)'; g.lineWidth = Math.max(1, W / 1280); path(); g.stroke(); }
    }
    if (!mask) subtitle(g, this.ly.lines[lineAt(this.ly, t)], t, this.s, W, H, '#ffffff');
  }

  private anyR(fn: V3): V3 { return Math.abs(fn[0]) ? [0, 0, -fn[0]] as V3 : [1, 0, 0]; }
  private anyDn(fn: V3, r: V3): V3 { return [fn[1] * r[2] - fn[2] * r[1], fn[2] * r[0] - fn[0] * r[2], fn[0] * r[1] - fn[1] * r[0]].map((x) => -x) as V3; }

  private words(g: Ctx2D, cam: Cam, M: M3, fn: V3, L: CLine, t: number, mask: boolean, alpha: number): void {
    const reduce = this.s.reduceMotion;
    const loc = (x: number, y: number): V3 => [fn[0] * (HALF + 0.01) + L.r[0] * (x - HALF) + L.dn[0] * (y - HALF), fn[1] * (HALF + 0.01) + L.r[1] * (x - HALF) + L.dn[1] * (y - HALF), fn[2] * (HALF + 0.01) + L.r[2] * (x - HALF) + L.dn[2] * (y - HALF)];
    const wr = mv(M, L.r), wd = mv(M, L.dn), sc = Math.hypot(wr[0], wr[1], wr[2]);
    const R: V3 = [wr[0] / sc, wr[1] / sc, wr[2] / sc], DN: V3 = [wd[0] / sc, wd[1] / sc, wd[2] / sc];
    const UPv: V3 = [-DN[0], -DN[1], -DN[2]];
    for (const cw of L.words) {
      const age = t - cw.w.land;
      if (age < 0) continue;
      const o = mv(M, loc(cw.o[0], cw.o[1])), cap = cw.cap * sc;
      const r = cw.s.vert ? UPv : R, dn = cw.s.vert ? R : DN;
      const fill = cw.col ? L.face.acc : L.face.ink;
      if (reduce) { word3D(g, cam, cw.w.text, cw.key, cap, o, r, dn, fill, mask, age, alpha * clamp01(age / 0.2)); continue; }
      if (cw.slam) {
        const n = cw.s.len / cw.s.cap / 2, kk = (a: number) => 1 + 0.9 * (1 - easeOutQuint(a / 0.18));
        const fx = (k: number) => (_i: number, _n: number, xc: number) => ({ dx: (xc - n) * (k - 1), dy: 0.5 - 0.5 * k, s: k, a: 1 });
        if (!mask && age < 0.26) for (let j = 3; j >= 1; j--) { const a = age - j * 0.022; if (a > 0 && kk(a) > 1.004) word3D(g, cam, cw.w.text, cw.key, cap, o, r, dn, fill, false, age, alpha * 0.22 * (1 - j / 4), fx(kk(a))); }
        word3D(g, cam, cw.w.text, cw.key, cap, o, r, dn, fill, mask, age, alpha * clamp01(age / 0.05), fx(kk(age)));
      } else {
        const off = cw.from * 1.4 * (1 - outCubic(age / 0.22));
        word3D(g, cam, cw.w.text, cw.key, cap, o, r, dn, fill, mask, age, alpha * clamp01(age / 0.12), () => ({ dx: off, dy: 0, s: 1, a: 1 }));
      }
    }
  }

  /** the dark room the cube floats in, and its soft shadow on the floor far below */
  private backdrop(g: Ctx2D, cam: Cam): void {
    const { W, H } = this;
    const gr = g.createRadialGradient(W / 2, H * 0.42, 0, W / 2, H * 0.5, Math.hypot(W, H) * 0.62);
    gr.addColorStop(0, this.P.bg[0]); gr.addColorStop(1, this.P.bg[1]);
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    const c = project(cam, [0, -9, 0]), px = project(cam, [8, -9, 0]), pz = project(cam, [0, -9, 8]);
    if (c && px && pz) {
      const rxp = Math.max(4, Math.hypot(px.x - c.x, px.y - c.y)), ryp = Math.max(2, Math.hypot(pz.x - c.x, pz.y - c.y));
      g.save(); g.translate(c.x, c.y); g.scale(1, ryp / rxp);
      const sh = g.createRadialGradient(0, 0, 0, 0, 0, rxp);
      sh.addColorStop(0, 'rgba(0,0,0,0.55)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = sh; g.beginPath(); g.arc(0, 0, rxp, 0, Math.PI * 2); g.fill();
      g.restore();
    }
  }
}
registerEffect(Cube);
