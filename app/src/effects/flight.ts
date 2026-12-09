// FLIGHT — a camera flight through 3D space. A glowing comet leads the way along a swooping route (its speed surges
// with the music's loudness), trailing a light ribbon and a translucent curtain. Each lyric line hangs on a gate ahead
// of the camera and fills in word by word as it is sung; the camera flies through the gate as the next line begins,
// so the words rush past the frame. Shots change on every line with a quick snap — chasing through the gates,
// tracking alongside, low, high, and a top-down dive into choruses — banking into curves and pushing in on the beat,
// with dust and a floor grid for depth. At the end the camera pulls back to reveal the whole route and every lyric.
// Reduce motion: no banking, beat push or dives; shot changes ease slowly.
import { Canvas2DEffect, type EffectContext, type EffectMeta, select, range, toggle, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { maskFill } from './common.ts';
import { type Ctx2D, clamp01, easeOutCubic, easeInOutQuad, subtitle, lineAt } from '../render/textkit.ts';
import { font, sizeForCap } from '../render/sdf.ts';
import { hash01, lowerBound, sample } from '../analysis/dsp.ts';
import { type Tok, type Fit, tokens, fit, punch } from './kit2d.ts';
import { type V3, type Cam, add, mul, norm, cross, mix3, lookAt, project, Path3, UP } from './kit3d.ts';

const HZ = 30;
/** in a chase shot the camera trails the comet by about this many seconds */
const LAG = 1.25;
const FLOOR = -3.4;
interface Shot { yaw: number; pitch: number; dist: number; roll: number }
const SHOTS: Record<string, Shot> = {
  chase: { yaw: 0.1, pitch: 0.14, dist: 3.4, roll: 0 },
  quarter: { yaw: 0.6, pitch: 0.22, dist: 4.4, roll: 0.05 },
  side: { yaw: 1.1, pitch: 0.05, dist: 5.4, roll: 0 },
  low: { yaw: 0.38, pitch: -0.3, dist: 3.4, roll: -0.07 },
  high: { yaw: 0.45, pitch: 0.75, dist: 5.8, roll: 0.04 },
  dive: { yaw: 0.2, pitch: 0.72, dist: 4.8, roll: 0.1 },
};
const ORDER = ['chase', 'quarter', 'side', 'low', 'high', 'chase', 'quarter'];
const PALS: Record<string, { a: string; b: string; gate: string; bg0: string; bg1: string }> = {
  Comet: { a: '#7FE7FF', b: '#FF5FA2', gate: '#FFB347', bg0: '#03050B', bg1: '#140A24' },
  Ember: { a: '#FFC04A', b: '#FF4A3D', gate: '#FFE0A3', bg0: '#070302', bg1: '#24090A' },
  Mint: { a: '#5CFFB5', b: '#3DA2FF', gate: '#C8FFE6', bg0: '#020806', bg1: '#06202A' },
};
interface Gate { li: number; t: number; c: V3; tan: V3; toks: Tok[]; f: Fit; shot: Shot; tShot: number; loud: boolean }

export class Flight extends Canvas2DEffect {
  static meta: EffectMeta = {
    id: 'flight', name: 'Flight', kind: '2d',
    description: 'A camera flight through 3D space: a comet leads the way, each lyric hangs on a gate the camera flies through, shots snap, bank and dive, and the end reveals the whole route.',
    affinity: aff(0.8, 0.6, 0.5, 0.5, 0.75, 0.6, 0.65, 0.75),
    supportsTransparent: false, ownsTitle: false,
    params: [
      select('palette', 'Palette', 'Look', 'Comet', ['Comet', 'Ember', 'Mint']),
      range('speed', 'Flight speed', 'Motion', 1, 0.4, 2, 0.01, false),
      toggle('grid', 'Floor grid', 'Space', true),
      toggle('reveal', 'Reveal the route at the end', 'Motion', true),
    ],
  };
  readonly meta = Flight.meta;
  private path!: Path3;
  private gates: Gate[] = [];
  private tReveal = Infinity;
  private revealStart = Infinity;

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const a = this.a, ly = this.ly, dur = Math.max(1, a.duration), antic = this.s.anticipationMs / 1000;
    // the route: forward distance integrates a speed that surges with loudness; height and side swoop smoothly
    const n = Math.ceil(dur * HZ) + 3, X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n);
    const base = 2.7 * this.num('speed'), sd = (this.seed % 97) * 0.37;
    let s = 0, sm = sample(a.loud, 0);
    for (let k = 0; k < n; k++) {
      sm += (sample(a.loud, k / HZ) - sm) * 0.04;
      s += (base * (0.7 + 0.8 * sm)) / HZ;
      X[k] = s;
      Y[k] = 1.3 * Math.sin(s * 0.045 + sd) + 0.55 * Math.sin(s * 0.12 + 2 * sd);
      Z[k] = 3.2 * Math.sin(s * 0.028 + 0.7 * sd) + 1.1 * Math.sin(s * 0.077 + 1.3);
    }
    this.path = new Path3(HZ, X, Y, Z);
    // a gate per line, placed so the chasing camera passes it as the next line begins
    let k = Math.floor(hash01(this.seed, 1) * ORDER.length);
    let prev = '';
    this.gates = ly.lines.map((line, li) => {
      const next = ly.lines[li + 1];
      const tg = Math.max(line.start + 0.5, Math.min(next ? next.start : line.end + 1.6, line.end + 1.4) - LAG);
      const toks = tokens(ly, line, this.s, 'montserrat');
      const portrait = this.H > this.W;
      const f = portrait ? fit(toks, 3.0, 3.2, 4) : fit(toks, 4.2, 2.0, 3);
      const sec = a.sections[line.section], label = sec?.label ?? 'verse';
      const firstOfSection = li === 0 || ly.lines[li - 1].section !== line.section;
      const loud = label === 'chorus' || label === 'drop';
      let name: string;
      if (loud && firstOfSection) name = 'dive';
      else { name = ORDER[k++ % ORDER.length]; if (name === prev) name = ORDER[k++ % ORDER.length]; }
      prev = name;
      return { li, t: tg, c: this.path.at(tg), tan: this.path.tangent(tg), toks, f, shot: SHOTS[name], tShot: line.start - antic - 0.25, loud };
    });
    const last = ly.lines[ly.lines.length - 1];
    this.tReveal = last ? last.end + 1.2 : Infinity;
    this.revealStart = Math.min(this.tReveal, dur - 5);
  }

  private get pal() { return PALS[this.str('palette')] ?? PALS.Comet; }

  /** the camera at t: the current shot blended from the previous one, banked into curves, pushed on beats */
  private camera(t: number): { cam: Cam; roll: number } {
    const { W, H } = this, reduce = this.s.reduceMotion, path = this.path;
    const gi = lowerBound(this.gates.map((g) => g.tShot), t + 1e-6) - 1;
    const cur = this.gates[gi]?.shot ?? SHOTS.quarter, prv = this.gates[gi - 1]?.shot ?? cur;
    const u = gi >= 0 ? (reduce ? easeInOutQuad((t - this.gates[gi].tShot) / 1.2) : easeOutCubic((t - this.gates[gi].tShot) / 0.55)) : 1;
    let S: Shot = { yaw: prv.yaw + (cur.yaw - prv.yaw) * u, pitch: prv.pitch + (cur.pitch - prv.pitch) * u, dist: prv.dist + (cur.dist - prv.dist) * u, roll: prv.roll + (cur.roll - prv.roll) * u };
    if (reduce) S = { ...S, pitch: Math.min(S.pitch, 0.5), roll: 0 };
    const yaw = S.yaw * (H > W ? 0.55 : 1) + 0.05 * Math.sin(t * 0.37), pitch = S.pitch + 0.03 * Math.sin(t * 0.29);
    const dist = S.dist * (1 - (reduce ? 0 : 0.035 * this.beatPulse(t, 8) * this.react));
    const head = path.at(t), fwd = path.tangent(t);
    // look further ahead in steep shots so the gates ahead stay in frame
    let target = add(head, mul(fwd, 1.6 + 1.0 * clamp01((pitch - 0.5) / 0.4)));
    // aim partly at the gate carrying the current lyric (more in a narrow portrait frame), so the words stay in shot
    const gc = this.gates[gi], gp = this.gates[gi - 1] ?? gc;
    if (gc) target = mix3(target, mix3(gp.c, gc.c, u), H > W ? 0.75 : 0.3);
    const right = norm(cross(fwd, UP));
    const off = add(add(mul(fwd, -Math.cos(pitch) * Math.cos(yaw) * dist), mul(right, Math.cos(pitch) * Math.sin(yaw) * dist)), mul(UP, Math.sin(pitch) * dist));
    let pos = add(target, off), tgt = target;
    // bank into the curve
    const turn = cross(fwd, path.tangent(t + 0.6))[1];
    let roll = reduce ? 0 : Math.max(-0.25, Math.min(0.25, S.roll - turn * 1.4));
    // the reveal: pull back and up until the whole route is in view
    const r0 = this.revealStart;
    if (this.bool('reveal') && t > r0) {
      // rise and pull back over the last stretch of the route; distance grows geometrically so it reads as one move
      const k = easeInOutQuad((t - r0) / Math.max(2.5, this.a.duration - r0 - 0.2));
      const c = this.path.at(Math.max(0, r0 - 12));
      const L = Math.abs(this.path.at(r0)[0] - this.path.at(Math.max(0, r0 - 40))[0]);
      const d1 = Math.max(10, L * 0.17) * (H > W ? 1.7 : 1), d0 = Math.hypot(...(off as [number, number, number]));
      const dir0 = norm(off), dir1 = norm([-0.35, 0.55, 0.85]);
      const dir = norm(mix3(dir0, dir1, k)), d = Math.exp(Math.log(d0) + (Math.log(d1) - Math.log(d0)) * k);
      tgt = mix3(target, c, k); pos = add(tgt, mul(dir, d)); roll *= 1 - k;
    }
    return { cam: lookAt(pos, tgt, Math.min(W, H) * 1.05, W, H, roll), roll };
  }

  protected draw(t: number, g: Ctx2D, mask: boolean): void {
    const { W, H } = this, P = this.pal, ly = this.ly, antic = this.s.anticipationMs / 1000;
    const { cam, roll } = this.camera(t);
    const loud = sample(this.a.loud, t);
    const sec = this.a.sections.find((x) => t >= x.start && t < x.end), hot = sec?.label === 'chorus' || sec?.label === 'drop';
    if (!mask) {
      const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, P.bg0); bg.addColorStop(1, P.bg1);
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      // a glow far down the route, tinted by the section
      const far = project(cam, this.path.at(t + 8));
      if (far) { const r = H * 0.7, gr = g.createRadialGradient(far.x, far.y, 0, far.x, far.y, r); gr.addColorStop(0, hexA(hot ? P.b : P.a, 0.14)); gr.addColorStop(1, hexA(P.a, 0)); g.fillStyle = gr; g.fillRect(0, 0, W, H); }
      if (this.bool('grid')) this.grid(g, cam, t, P.gate);
      this.dust(g, cam, t);
      this.gateFrames(g, cam, t, P.gate);
      this.trail(g, cam, t, P, loud);
    }
    this.signs(g, cam, t, antic, mask, roll, P);
    if (!mask) subtitle(g, ly.lines[lineAt(ly, t)], t, this.s, W, H, '#fff');
  }

  private grid(g: Ctx2D, cam: Cam, t: number, col: string): void {
    const head = this.path.at(t), x0 = Math.floor(head[0] / 4) * 4 - 24, x1 = x0 + 110, z0 = Math.round(head[2]);
    g.save(); g.strokeStyle = hexA(col, 0.09); g.lineWidth = 1;
    for (let z = -10; z <= 10; z += 2) this.polyline(g, cam, (k) => [x0 + k * 2, FLOOR, z0 + z], Math.round((x1 - x0) / 2));
    for (let x = x0; x <= x1; x += 4) this.polyline(g, cam, (k) => [x, FLOOR, z0 - 10 + k * 2], 10);
    g.restore();
  }

  /** a 3D polyline, broken wherever it passes behind the camera */
  private polyline(g: Ctx2D, cam: Cam, at: (k: number) => V3, n: number): void {
    g.beginPath(); let pen = false;
    for (let k = 0; k <= n; k++) { const p = project(cam, at(k)); if (!p) { pen = false; continue; } if (pen) g.lineTo(p.x, p.y); else { g.moveTo(p.x, p.y); pen = true; } }
    g.stroke();
  }

  private dust(g: Ctx2D, cam: Cam, t: number): void {
    const head = this.path.at(t), c0 = Math.floor((head[0] - 20) / 3), c1 = c0 + 34;
    g.save(); g.fillStyle = '#ffffff';
    for (let c = c0; c <= c1; c++) for (let i = 0; i < 5; i++) {
      const p = project(cam, [c * 3 + hash01(c, i, 1) * 3, (hash01(c, i, 2) - 0.5) * 8, (hash01(c, i, 3) - 0.5) * 18]);
      if (!p || p.z > 70) continue;
      const sz = Math.max(1, Math.min(4, 0.035 * p.s));
      g.globalAlpha = clamp01(0.55 - p.z / 120); g.fillRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
    }
    g.restore();
  }

  /** gates: two rectangles a little apart along the route, so each reads as a 3D frame; brighter on the beat */
  private gateFrames(g: Ctx2D, cam: Cam, t: number, col: string): void {
    const pulse = this.beatPulse(t, 8) * this.react;
    g.save(); g.globalCompositeOperation = 'lighter'; g.lineJoin = 'round';
    for (const gt of this.gates) {
      if (gt.t < t - 4 || gt.t > t + 14) continue;
      const N = norm(cross(gt.tan, UP));
      for (const depth of [0, 0.5]) {
        const c = add(gt.c, mul(gt.tan, depth));
        const [gw, gh] = this.H > this.W ? [1.9, 2.2] : [2.6, 1.6]; // tall gates in portrait
        const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => project(cam, add(add(c, mul(N, a * gw)), mul(UP, b * gh))));
        if (pts.some((p) => !p)) continue;
        const z = Math.min(...pts.map((p) => p!.z));
        const al = clamp01(1.2 - z / 40) * (depth ? 0.35 : 0.85) * (0.75 + 0.4 * pulse);
        for (const [w, a] of [[3, 0.18], [1.2, 1]] as const) {
          g.strokeStyle = hexA(col, al * a); g.lineWidth = Math.max(0.6, w * Math.min(2.5, 40 / z));
          g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p!.x, p!.y) : g.moveTo(p!.x, p!.y))); g.closePath(); g.stroke();
        }
      }
    }
    g.restore();
  }

  /** the comet: a translucent curtain under its trail, the glowing trail, and the head */
  private trail(g: Ctx2D, cam: Cam, t: number, P: { a: string; b: string }, loud: number): void {
    const t0 = Math.max(0, t - 7), step = 1 / HZ;
    const pts: ({ p: ReturnType<typeof project>; f: ReturnType<typeof project>; age: number })[] = [];
    for (let tt = t0; tt <= t + 1e-6; tt += step) { const w = this.path.at(tt); pts.push({ p: project(cam, w), f: project(cam, [w[0], FLOOR, w[2]]), age: t - tt }); }
    g.save();
    // the curtain, in chunks of consecutive visible points
    g.fillStyle = hexA(P.a, 0.07);
    for (let i = 0; i < pts.length - 1; i++) {
      const A = pts[i], B = pts[i + 1];
      if (!A.p || !B.p || !A.f || !B.f) continue;
      g.beginPath(); g.moveTo(A.p.x, A.p.y); g.lineTo(B.p.x, B.p.y); g.lineTo(B.f.x, B.f.y); g.lineTo(A.f.x, A.f.y); g.closePath(); g.fill();
    }
    // the trail: wide glow, mid glow, bright core; colour runs from the tail colour to the head colour
    g.globalCompositeOperation = 'lighter'; g.lineCap = 'butt'; g.lineJoin = 'round';
    for (const [w, a] of [[0.4, 0.12], [0.16, 0.35], [0.055, 1]] as const) {
      for (let i = 0; i < pts.length - 1; i += 6) {
        const run = pts.slice(i, i + 7).filter((q) => q.p);
        if (run.length < 2) continue;
        const mid = run[Math.floor(run.length / 2)];
        const k = clamp01(1 - mid.age / 7);
        g.strokeStyle = hexA(mixHex(P.b, P.a, k), a * (0.25 + 0.75 * k)); g.lineWidth = Math.max(0.8, w * mid.p!.s);
        g.beginPath(); run.forEach((q, j) => (j ? g.lineTo(q.p!.x, q.p!.y) : g.moveTo(q.p!.x, q.p!.y))); g.stroke();
      }
    }
    // the head: a bloom that swells with loudness and a white core
    const hp = project(cam, this.path.at(t));
    if (hp) {
      const r = Math.min(this.H * 0.6, 1.1 * hp.s * (0.7 + 0.7 * loud));
      const gr = g.createRadialGradient(hp.x, hp.y, 0, hp.x, hp.y, r); gr.addColorStop(0, hexA(P.a, 0.55)); gr.addColorStop(0.35, hexA(P.a, 0.18)); gr.addColorStop(1, hexA(P.a, 0));
      g.fillStyle = gr; g.beginPath(); g.arc(hp.x, hp.y, r, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ffffff'; g.beginPath(); g.arc(hp.x, hp.y, Math.max(2, 0.08 * hp.s), 0, Math.PI * 2); g.fill();
    }
    g.restore();
  }

  /** each line on its gate: words fill in as they land, facing the camera, sized by distance */
  private signs(g: Ctx2D, cam: Cam, t: number, antic: number, mask: boolean, roll: number, P: { a: string }): void {
    const reveal = this.bool('reveal') && t > this.revealStart;
    const list = this.gates
      .filter((gt) => (reveal || (gt.t > t - 4 && gt.t < t + 14)) && gt.toks.some((p) => t >= p.w.start - antic))
      .map((gt) => ({ gt, p: project(cam, gt.c) }))
      .filter((x) => x.p)
      .sort((x, y) => y.p!.z - x.p!.z);
    for (const { gt, p } of list) {
      const s = p!.s, f = gt.f;
      if (f.cap * s < 2.5) continue;
      // fade in the distance and as the gate rushes past the lens
      const al = clamp01(1.3 - p!.z / 45) * clamp01((p!.z - 0.5) / 1.2);
      if (al <= 0.01) continue;
      g.save();
      g.translate(p!.x, p!.y); g.rotate(-roll); g.scale(s, s);
      g.globalAlpha = al;
      const y0 = -(f.rows * f.cap * 1.18 - f.cap * 0.18) / 2;
      for (const tk of gt.toks) {
        const a0 = t - (tk.w.start - antic);
        if (a0 < 0) continue;
        const cap = f.cap * tk.scale, wd = tk.u * cap;
        const x = -f.rowW[tk.row] / 2 + tk.x, base = y0 + tk.row * f.cap * 1.18 + f.cap;
        const k = punch(a0, this.s.reduceMotion, tk.hero ? 1.1 : 0.7);
        g.save(); g.translate(x + wd / 2, base - cap / 2); g.scale(k, k); g.translate(-(x + wd / 2), -(base - cap / 2));
        g.font = font('montserrat', sizeForCap('montserrat', cap)); g.textBaseline = 'alphabetic';
        if (mask) { g.fillStyle = maskFill(a0); g.fillText(tk.text, x, base); }
        else {
          g.globalCompositeOperation = 'lighter'; g.strokeStyle = hexA(P.a, 0.35); g.lineWidth = cap * 0.16; g.lineJoin = 'round'; g.strokeText(tk.text, x, base);
          g.globalCompositeOperation = 'source-over'; g.fillStyle = tk.hero ? P.a : '#FFFFFF'; g.fillText(tk.text, x, base);
        }
        g.restore();
      }
      g.restore();
    }
  }
}

function hexA(hex: string, a: number): string { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`; }
function mixHex(a: string, b: string, k: number): string {
  const x = parseInt(a.slice(1), 16), y = parseInt(b.slice(1), 16);
  const c = (s: number) => Math.round(((x >> s) & 255) + ((((y >> s) & 255) - ((x >> s) & 255)) * k));
  return '#' + ((c(16) << 16) | (c(8) << 8) | c(0)).toString(16).padStart(6, '0');
}
registerEffect(Flight);
