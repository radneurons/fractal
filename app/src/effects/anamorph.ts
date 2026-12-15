// ANAMORPH — every line is an anamorphic sculpture. Its words hang in 3D space at very different depths, near and
// far, each sized so that from exactly one viewpoint (the line's "sweet spot") they line up into a clean justified
// lockup. The camera flies from sweet spot to sweet spot: in flight, the last line's words come apart into a field of
// floating type at all depths, the new line's words drift past… and then the camera arrives and they snap into
// alignment, framed by viewfinder corners. Dust and a faint floor grid give the space depth; in long breaks the
// camera wanders off so the line dissolves, and the ending orbits away from the last line.
// Reduce motion: shorter, gentler flights; words fade in; no drift.
import { Canvas2DEffect, type EffectContext, type EffectMeta, select, toggle, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { type Ctx2D, clamp01, easeOutQuint, subtitle, lineAt } from '../render/textkit.ts';
import { hash01, mulberry32 } from '../analysis/dsp.ts';
import { type V3, type Cam, lookAt, project, add, mul, sub } from './kit3d.ts';
import { type KW, type Slot, lineWords, titleWords, chunks, justify, word3D, inOut } from './kinetic.ts';

interface Pal { bg: [string, string]; ink: string; acc: string; dust: string; grid: string; sub: string }
const PALS: Record<string, Pal> = {
  Noir: { bg: ['#17171C', '#030304'], ink: '#F4F1EA', acc: '#E8322B', dust: 'rgba(255,255,255,0.55)', grid: 'rgba(255,255,255,0.075)', sub: '#ffffff' },
  Neon: { bg: ['#1C0B40', '#04020C'], ink: '#EAF6FF', acc: '#FF2FD2', dust: 'rgba(127,231,255,0.7)', grid: 'rgba(255,47,210,0.17)', sub: '#ffffff' },
  Paper: { bg: ['#F4EFE5', '#D6CEBE'], ink: '#161616', acc: '#E04A1F', dust: 'rgba(0,0,0,0.32)', grid: 'rgba(0,0,0,0.085)', sub: '#111111' },
};
const RAD = 16;

interface AW { w: KW; key: string; o: V3; r: V3; dn: V3; cap: number; z0: number; col: boolean; s: Slot }
interface AL { words: AW[]; start: number; lastLand: number; end: number; pos: V3; arrive: number; leave: number; box: [number, number, number, number]; pose: number[] }

export class Anamorph extends Canvas2DEffect {
  static meta: EffectMeta = {
    id: 'anamorph', name: 'Anamorph', kind: '2d',
    description: 'Each line is an anamorphic sculpture: its words float at very different depths and only line up into a clean lockup from one viewpoint; the camera flies between viewpoints, so lines shatter into floating type and snap together again.',
    affinity: aff(0.7, 0.55, 0.6, 0.55, 0.7, 0.6, 0.55, 0.6),
    supportsTransparent: false, ownsTitle: true,
    params: [
      select('palette', 'Palette', 'Look', 'Noir', ['Noir', 'Neon', 'Paper']),
      toggle('grid', 'Floor grid', 'Look', true),
    ],
  };
  readonly meta = Anamorph.meta;
  private lines: AL[] = [];
  private starts: number[] = [];
  private keys: { t: number; dur: number; from: number[]; to: number[]; fly: boolean }[] = [];
  private dust: V3[] = [];
  private P: Pal = PALS.Noir;
  private F = 800;

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const ly = this.ly, s = this.s, a = this.a, reduce = s.reduceMotion, { W, H } = this;
    this.P = PALS[this.str('palette')] ?? PALS.Noir;
    this.F = 1.1 * Math.min(W, H);
    const title = s.title || ly.meta?.title || '';
    const seq: KW[][] = [];
    const first = ly.lines[0]?.start ?? a.duration;
    if (title && first > 2.4) { const ws = titleWords(title, s, 0.5, 0.32); if (ws.length) seq.push(ws); }
    ly.lines.forEach((_l, li) => { const ws = lineWords(ly, li, s); if (ws.length) seq.push(ws); });
    this.lines = [];
    this.keys = [];
    let th = hash01(this.seed, 1, 0) * Math.PI * 2, pose = [th, 0.1, RAD, 0], prevLast = -Infinity, dir = 1;
    seq.forEach((ws, qi) => {
      const h = (b: number, c = 0) => hash01(this.seed * 17 + qi * 499 + 3, b, c);
      if (qi) { if (h(1) < 0.3) dir = -dir; th += dir * (0.75 + 0.5 * h(2)); }
      const ph = -0.3 + 0.75 * h(3), roll = (h(4) - 0.5) * 0.5;
      const to = [th, ph, RAD, roll];
      const arrive = ws[0].land + 0.05;
      const fly = Math.min(reduce ? 0.9 : 1.5, Math.max(0.55, arrive - Math.max(prevLast + 0.25, arrive - 1.5)));
      if (qi === 0) pose = to.slice();
      else this.keys.push({ t: arrive - fly, dur: fly, from: [], to, fly: true });
      const L = this.layout(ws, qi, to);
      L.arrive = qi ? arrive : -1e9;
      this.lines.push(L);
      prevLast = ws[ws.length - 1].land;
      // a long break: the camera wanders off and the line comes apart in depth
      const next = seq[qi + 1], end = L.end;
      if (next && next[0].land - end >= 4.5) this.keys.push({ t: end + 0.6, dur: Math.min(5, next[0].land - end - 2.4), from: [], to: [th + dir * 0.55, ph + 0.18, RAD * 1.3, roll], fly: false });
      if (!next) this.keys.push({ t: end + 1.2, dur: 7, from: [], to: [th + dir * 1.1, Math.min(0.6, ph + 0.35), RAD * 1.55, roll * 0.3], fly: false });
    });
    // resolve where each move starts from
    let cur = pose;
    this.keys.sort((x, y) => x.t - y.t);
    for (let i = 0; i < this.keys.length; i++) {
      const k = this.keys[i], nk = this.keys[i + 1];
      k.from = cur.slice();
      if (nk && nk.t < k.t + k.dur) {
        // cut short by the next move: that move starts from wherever this one had got to
        const e = inOut((nk.t - k.t) / k.dur);
        k.to = k.from.map((v, j) => v + (k.to[j] - v) * e);
        k.dur = Math.max(0.05, nk.t - k.t);
      }
      cur = k.to.slice();
    }
    this.keys.unshift({ t: -1e9, dur: 0, from: pose, to: pose, fly: false });
    this.lines.forEach((l) => { l.leave = this.keys.find((k) => k.t > l.arrive + 1e-3)?.t ?? Infinity; });
    this.starts = this.lines.map((l) => l.start);
    const rng = mulberry32(this.seed * 31 + 7);
    this.dust = Array.from({ length: 320 }, () => { const u = rng() * 2 - 1, p = rng() * Math.PI * 2, rr = 6 + 40 * Math.cbrt(rng()); const q = Math.sqrt(1 - u * u); return [rr * q * Math.cos(p), rr * u * 0.6, rr * q * Math.sin(p)] as V3; });
  }

  private camAt(pose: readonly number[], roll: number): Cam {
    const [th, ph, R] = pose, { W, H } = this;
    const pos: V3 = [R * Math.cos(ph) * Math.sin(th), R * Math.sin(ph), R * Math.cos(ph) * Math.cos(th)];
    return lookAt(pos, [0, 0, 0], this.F, W, H, roll, 0.2);
  }

  /** screen point (sx, sy) at depth z in front of camera c, back in the world */
  private unproject(c: Cam, sx: number, sy: number, z: number): V3 {
    const X = sx - c.cx, Y = c.cy - sy, xc = X * c.cr + Y * c.sr, yc = -X * c.sr + Y * c.cr;
    return add(add(add(c.pos, mul(c.r, (xc * z) / c.F)), mul(c.u, (yc * z) / c.F)), mul(c.f, z));
  }

  private layout(ws: KW[], qi: number, pose: number[]): AL {
    const { W, H } = this, h = (b: number, c = 0) => hash01(this.seed * 23 + qi * 307 + 11, b, c);
    const cam = this.camAt(pose, pose[3]);
    const heroKey = ['barlowCondIt', 'bebas', 'abril', 'montserrat'][Math.floor(h(1) * 4)];
    const keys = ws.map((w) => (w.small ? 'montserrat600' : w.hero ? heroKey : 'montserrat'));
    const Bp = Math.min(W * 0.74, H * 1.05);
    const J = justify(ws, chunks(ws, (i) => h(11, i) < 0.3), { B: Bp, maxNat: 6.2, capMax: 0.3 * Bp, lead: 0.12, small: 0.4, gap: 0.17, key: (i) => keys[i] });
    const k = Math.min(1, (0.6 * H) / Math.max(1e-6, J.h));
    const x0 = W / 2 - (Bp * k) / 2, y0 = H / 2 - (J.h * k) / 2;
    let hi = -1;
    ws.forEach((w, i) => { if (w.hero && (hi < 0 || w.text.length > ws[hi].text.length)) hi = i; });
    const words: AW[] = ws.map((w, i) => {
      const s = J.slots[i], sx = x0 + s.ox * k, sy = y0 + s.oy * k, capP = s.cap * k;
      // the depth this word hangs at: anywhere from much nearer to much farther than the lockup seems to be
      const lam = i === hi ? 1 : 0.55 + 1.05 * h(7, i), z = RAD * lam;
      const o = this.unproject(cam, sx, sy, z);
      const ex = sub(this.unproject(cam, sx + 1, sy, z), o), ey = sub(this.unproject(cam, sx, sy + 1, z), o);
      const px = Math.hypot(ex[0], ex[1], ex[2]);
      const R: V3 = mul(ex, 1 / px), D: V3 = mul(ey, 1 / px);
      return { w, key: keys[i], o, r: s.vert ? mul(D, -1) : R, dn: s.vert ? R : D, cap: capP * px, z0: z, col: i === hi && h(5) < 0.85, s };
    });
    const m = 0.035 * Math.min(W, H);
    return { words, start: ws[0].land, lastLand: ws[ws.length - 1].land, end: Math.max(ws[ws.length - 1].end, ws[0].land + 0.5), pos: cam.pos, arrive: 0, leave: Infinity, box: [x0 - m, y0 - m, x0 + Bp * k + m, y0 + J.h * k + m], pose };
  }

  /** the camera: eased flights between sweet spots, swinging wide and banking in mid-flight */
  private camera(t: number): Cam {
    let lo = 0, hi = this.keys.length - 1, i = 0;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (this.keys[m].t <= t) { i = m; lo = m + 1; } else hi = m - 1; }
    const k = this.keys[i], u = k.dur > 0 ? clamp01((t - k.t) / k.dur) : 1, e = inOut(u);
    const p = k.from.map((v, j) => v + (k.to[j] - v) * e);
    if (k.fly && u < 1) {
      const bulge = Math.sin(Math.PI * u), reduce = this.s.reduceMotion;
      p[2] *= 1 + (reduce ? 0.06 : 0.22) * bulge;
      p[3] += (reduce ? 0 : 0.2) * bulge * (k.to[0] > k.from[0] ? 1 : -1);
    }
    if (!this.s.reduceMotion) { p[0] += 0.012 * Math.sin(t * 0.41); p[1] += 0.008 * Math.sin(t * 0.33 + 1); }
    return this.camAt(p, p[3]);
  }

  protected draw(t: number, g: Ctx2D, mask: boolean): void {
    const { W, H } = this, P = this.P, reduce = this.s.reduceMotion;
    const cam = this.camera(t);
    if (!mask) {
      const gr = g.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H / 2, Math.hypot(W, H) * 0.6);
      gr.addColorStop(0, P.bg[0]); gr.addColorStop(1, P.bg[1]);
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
      if (this.bool('grid')) this.grid(g, cam);
      this.dustField(g, cam);
    }
    let lo = 0, hi = this.starts.length - 1, li = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (this.starts[m] <= t + 1e-4) { li = m; lo = m + 1; } else hi = m - 1; }
    // the current line, and the one before it while it comes apart
    const items: { L: AL; w: AW; a: number; d: number }[] = [];
    for (const j of [li - 1, li]) {
      const L = this.lines[j];
      if (!L) continue;
      const nx = this.lines[j + 1];
      const fade = nx && t >= nx.start ? 1 - clamp01((t - nx.start) / 0.9) : 1;
      if (fade <= 0) continue;
      for (const w of L.words) {
        if (t < w.w.land) continue;
        const d = Math.hypot(w.o[0] - cam.pos[0], w.o[1] - cam.pos[1], w.o[2] - cam.pos[2]);
        items.push({ L, w, a: fade, d });
      }
    }
    items.sort((x, y) => y.d - x.d);
    for (const it of items) {
      const { L, w } = it, age = t - w.w.land, fill = w.col ? P.acc : P.ink;
      if (reduce) { word3D(g, cam, w.w.text, w.key, w.cap, w.o, w.r, w.dn, fill, mask, age, it.a * clamp01(age / 0.25)); continue; }
      // the word flies in along its own line of sight from the sweet spot, from near the lens to its depth
      const at = (a: number) => { const k = 0.45 + 0.55 * easeOutQuint(a / 0.3); return { o: add(L.pos, mul(sub(w.o, L.pos), k)), cap: w.cap * k }; };
      if (!mask && age < 0.3) for (let j = 3; j >= 1; j--) { const a = age - j * 0.03; if (a > 0) { const q = at(a); word3D(g, cam, w.w.text, w.key, q.cap, q.o, w.r, w.dn, fill, false, age, it.a * 0.2 * (1 - j / 4)); } }
      const q = at(age);
      word3D(g, cam, w.w.text, w.key, q.cap, q.o, w.r, w.dn, fill, mask, age, it.a * clamp01(age / 0.06));
    }
    // viewfinder corners while the camera sits on the sweet spot
    const L = this.lines[li];
    if (!mask && L) {
      const on = clamp01((t - L.arrive) / 0.35) * (1 - clamp01((t - L.leave) / 0.25));
      if (on > 0) this.corners(g, L.box, on);
    }
    if (!mask) subtitle(g, this.ly.lines[lineAt(this.ly, t)], t, this.s, W, H, P.sub);
  }

  private corners(g: Ctx2D, b: [number, number, number, number], a: number): void {
    const { W, H } = this, L = 0.045 * Math.min(W, H), grow = (1 - a) * 0.02 * Math.min(W, H);
    g.strokeStyle = this.P.ink; g.globalAlpha = 0.55 * a; g.lineWidth = Math.max(1.5, (Math.min(W, H) / 720) * 2.2); g.lineCap = 'square';
    const [x0, y0, x1, y1] = [b[0] - grow, b[1] - grow, b[2] + grow, b[3] + grow];
    g.beginPath();
    g.moveTo(x0, y0 + L); g.lineTo(x0, y0); g.lineTo(x0 + L, y0);
    g.moveTo(x1 - L, y0); g.lineTo(x1, y0); g.lineTo(x1, y0 + L);
    g.moveTo(x1, y1 - L); g.lineTo(x1, y1); g.lineTo(x1 - L, y1);
    g.moveTo(x0 + L, y1); g.lineTo(x0, y1); g.lineTo(x0, y1 - L);
    g.stroke();
    g.globalAlpha = 1; g.lineCap = 'butt';
  }

  private dustField(g: Ctx2D, cam: Cam): void {
    g.fillStyle = this.P.dust;
    const k = Math.min(this.W, this.H) / 720;
    for (const p of this.dust) {
      const q = project(cam, p);
      if (!q || q.x < -10 || q.y < -10 || q.x > this.W + 10 || q.y > this.H + 10) continue;
      const r = Math.min(4 * k, 0.05 * q.s);
      g.globalAlpha = clamp01(1.4 - q.z / 45) * 0.8;
      g.fillRect(q.x - r / 2, q.y - r / 2, r, r);
    }
    g.globalAlpha = 1;
  }

  private grid(g: Ctx2D, cam: Cam): void {
    const Y = -9, N = 14, S = 5;
    g.strokeStyle = this.P.grid; g.lineWidth = Math.max(1, this.W / 1280);
    g.beginPath();
    for (let i = -N; i <= N; i++) for (let j = -N; j < N; j++) {
      for (const [a, b] of [[[i * S, Y, j * S], [i * S, Y, (j + 1) * S]], [[j * S, Y, i * S], [(j + 1) * S, Y, i * S]]] as [V3, V3][]) {
        const pa = project(cam, a), pb = project(cam, b);
        if (!pa || !pb) continue;
        g.moveTo(pa.x, pa.y); g.lineTo(pb.x, pb.y);
      }
    }
    g.stroke();
  }
}
registerEffect(Anamorph);
