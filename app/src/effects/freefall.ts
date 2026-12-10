// FREEFALL — a dive straight down through the sky. Lyric lines are floating banners lying in the sky below, placed so
// each sits whole in the middle of the view while its last words are read; you fall past it as the next line begins.
// Clouds rush up out of the depths and past the lens, speed streaks fan outward, and every chorus punches through a
// cloud deck into a new sky — dawn, storm, night, aurora. The camera spins and tumbles in energetic parts and steadies
// in calm ones; the outro slows to a float. Built for vertical video as much as for widescreen.
// Reduce motion: no spin or tumble, gentle speed, softer cloud punches.
import { Canvas2DEffect, type EffectContext, type EffectMeta, range, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { maskFill } from './common.ts';
import { type Ctx2D, clamp01, lineAt, subtitle } from '../render/textkit.ts';
import { font, sizeForCap } from '../render/sdf.ts';
import { hash01, lowerBound, sample } from '../analysis/dsp.ts';
import { type Tok, type Fit, tokens, fit, punch, helperCanvas } from './kit2d.ts';
import { type V3, type Cam, add, mul, cross, norm, basisCam, project, integrate, tableAt } from './kit3d.ts';

const HZ = 30;
const SKIES = [
  { deep: '#3B2A6E', haze: '#FFB38A', cloud: '255,236,225' },   // dawn
  { deep: '#1A222E', haze: '#7C8A9C', cloud: '210,220,232' },   // storm
  { deep: '#02040F', haze: '#1E2A5E', cloud: '150,165,220' },   // night
  { deep: '#03140F', haze: '#1F6B5A', cloud: '200,255,235' },   // aurora
];
interface Banner { li: number; t: number; out: number; c: V3; right: V3; down: V3; toks: Tok[]; f: Fit }
const PITCH = 1.42;  // row pitch in caps: room for hero words, outlines and the landing punch

export class Freefall extends Canvas2DEffect {
  static meta: EffectMeta = {
    id: 'freefall', name: 'Freefall', kind: '2d',
    description: 'A dive straight down through the sky past lyric banners and clouds; each chorus punches through a cloud deck into a new sky.',
    affinity: aff(0.8, 0.6, 0.45, 0.5, 0.75, 0.55, 0.75, 0.7),
    supportsTransparent: false, ownsTitle: false,
    params: [range('speed', 'Fall speed', 'Motion', 1, 0.4, 2, 0.01, false), range('spin', 'Spin', 'Motion', 1, 0, 2, 0.01, false)],
  };
  readonly meta = Freefall.meta;
  private sTab: Float32Array = new Float32Array(1);
  private psi: Float32Array = new Float32Array(1);
  private decks: number[] = [];
  private banners: Banner[] = [];
  private puff: HTMLCanvasElement | OffscreenCanvas | null = null;

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const a = this.a, ly = this.ly, reduce = this.s.reduceMotion;
    const lastEnd = ly.lines.length ? ly.lines[ly.lines.length - 1].end : a.duration;
    let sm = sample(a.loud, 0);
    // fall speed: surges with loudness, eases to a float after the last line
    this.sTab = integrate(a.duration, HZ, (t) => { sm += (sample(a.loud, t) - sm) * 0.04; const float = t > lastEnd ? Math.max(0.15, 1 - (t - lastEnd) / 4) : 1; return 9 * this.num('speed') * (reduce ? 0.7 : 0.6 + 0.8 * sm) * float; });
    // spin: an integrated yaw rate, fast in energetic sections
    const n = this.sTab.length; this.psi = new Float32Array(n);
    for (let k = 1; k < n; k++) { const t = k / HZ, lab = a.sections.find((s) => t >= s.start && t < s.end)?.label ?? 'verse'; const rate = reduce ? 0 : (lab === 'chorus' || lab === 'drop' ? 0.45 : lab === 'outro' ? 0.03 : 0.08) * this.num('spin'); this.psi[k] = this.psi[k - 1] + rate / HZ; }
    // cloud decks at the start of each chorus
    this.decks = a.sections.filter((s, i) => (s.label === 'chorus' || s.label === 'drop') && a.sections[i - 1]?.label !== s.label).map((s) => s.start);
    // a banner per line. It lies below on the camera's line of sight, far enough down that the whole banner is in
    // frame just after its last word lands; the camera falls past it after that (usually as the next line begins).
    const antic = this.s.anticipationMs / 1000, portrait = this.H > this.W;
    const [bw, bh] = portrait ? [8.4, 7.2] : [13.4, 5.6];
    this.banners = ly.lines.map((line, li) => {
      const next = ly.lines[li + 1];
      const toks = tokens(ly, line, this.s, 'montserrat');
      const ps = this.psiAt((line.start + line.end) / 2);   // oriented to read the right way up mid-line
      const right: V3 = [Math.cos(ps), 0, Math.sin(ps)], down: V3 = [-Math.sin(ps), 0, Math.cos(ps)];
      const lastLand = toks.reduce((m, p) => Math.max(m, p.w.start - antic), line.start - antic);
      const tl = Math.min(lastLand + 0.6, line.end + 0.6), camL = this.camera(tl);
      const place = (tp: number): V3 => {
        const yb = -this.sAt(tp) - 0.6, k = (camL.pos[1] - yb) / Math.max(0.2, -camL.f[1]);
        return [camL.pos[0] + camL.f[0] * k, yb, camL.pos[2] + camL.f[2] * k];
      };
      const inFrame = (c: V3) => [[-1, -1], [1, -1], [-1, 1], [1, 1]].every(([sx, sy]) => {
        const q = project(camL, add(add(c, mul(right, (sx * bw) / 2)), mul(down, (sy * bh) / 2)));
        return !!q && q.x > this.W * 0.03 && q.x < this.W * 0.97 && q.y > this.H * 0.03 && q.y < this.H * 0.97;
      });
      let tp = Math.max(Math.min(next?.start ?? line.end + 1.2, line.end + 1.2), tl + 0.2);
      for (let i = 0; i < 120 && !inFrame(place(tp)); i++) tp += 1 / HZ;
      const out = next ? tokens(ly, next, this.s, 'montserrat').reduce((m, p) => Math.min(m, p.w.start - antic), next.start - antic) : Infinity;
      return { li, t: tp, out, c: place(tp), right, down, toks, f: portrait ? fit(toks, 7.6, 6.2, 4, PITCH) : fit(toks, 12.5, 4.8, 3, PITCH) };
    });
    // a soft cloud puff
    const { c, g } = helperCanvas(128, 128);
    for (let i = 0; i < 9; i++) {
      const x = 64 + (hash01(i, 3) - 0.5) * 60, y = 64 + (hash01(i, 4) - 0.5) * 34, r = 22 + 18 * hash01(i, 5);
      const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    }
    this.puff = c;
  }

  private sAt(t: number): number { return tableAt(this.sTab, HZ, t); }
  private psiAt(t: number): number { return tableAt(this.psi, HZ, t); }
  private camPos(t: number): V3 { const s = this.sAt(t); return [2 * Math.sin(s * 0.013), -s, 2 * Math.cos(s * 0.017)]; }

  private camera(t: number): Cam {
    const { W, H } = this, reduce = this.s.reduceMotion;
    const ps = this.psiAt(t);
    const f0: V3 = [0, -1, 0], r: V3 = [Math.cos(ps), 0, Math.sin(ps)];
    const u0 = cross(r, f0);
    // tumble: tilt the view away from straight down, more in energetic parts
    const energy = sample(this.a.loud, t);
    const al = reduce ? 0.12 : 0.14 + 0.22 * energy * Math.sin(t * 0.7) + 0.05 * Math.sin(t * 1.9);
    const f = norm(add(mul(f0, Math.cos(al)), mul(u0, Math.sin(al)))), u = norm(add(mul(u0, Math.cos(al)), mul(f0, -Math.sin(al))));
    return basisCam(this.camPos(t), f, r, u, Math.min(W, H) * 0.95, W, H, 0, 0.3);
  }

  /** which sky we are in: one more after each cloud deck */
  private skyIndex(t: number): number { return lowerBound(this.decks, t + 1e-6) % SKIES.length; }

  protected draw(t: number, g: Ctx2D, mask: boolean): void {
    const { W, H } = this, antic = this.s.anticipationMs / 1000;
    const cam = this.camera(t);
    const sky = SKIES[this.skyIndex(t)];
    if (!mask) {
      // looking down into the depths: deep at the vanishing point, hazier toward the edges
      const vp = project(cam, add(cam.pos, mul(cam.f, 1000))) ?? { x: W / 2, y: H / 2 };
      const bg = g.createRadialGradient(vp.x, vp.y, 0, vp.x, vp.y, Math.hypot(W, H) * 0.6); bg.addColorStop(0, sky.deep); bg.addColorStop(1, sky.haze);
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      this.skyDetail(g, t, cam, vp);
      this.scenery(g, t, cam, sky);
      this.streaks(g, t, cam);
    }
    this.bannerLayer(g, cam, t, antic, mask);
    if (mask) return;
    // punching through a cloud deck: the frame whites out for a moment
    const cy = cam.pos[1];
    for (const d of this.decks) { const dy = Math.abs(cy - -this.sAt(d)); if (dy < 6) { g.fillStyle = `rgba(${sky.cloud},${(1 - dy / 6) * (this.s.reduceMotion ? 0.5 : 0.92)})`; g.fillRect(0, 0, W, H); } }
    subtitle(g, this.ly.lines[lineAt(this.ly, t)], t, this.s, W, H, '#fff');
  }

  /** stars in the night sky, aurora bands, lightning in the storm (scaled by the flash guard) */
  private skyDetail(g: Ctx2D, t: number, cam: Cam, vp: { x: number; y: number }): void {
    const { W, H } = this, k = this.skyIndex(t), ps = this.psiAt(t);
    if (k === 2) {
      g.fillStyle = '#ffffff';
      for (let i = 0; i < 120; i++) { const a = hash01(i, 1) * 6.283 + ps, r = Math.pow(hash01(i, 2), 0.6) * Math.hypot(W, H) * 0.55; g.globalAlpha = 0.3 + 0.6 * hash01(i, Math.floor(t * 3), 3); g.fillRect(vp.x + Math.cos(a) * r, vp.y + Math.sin(a) * r, 1.5, 1.5); }
      g.globalAlpha = 1;
    }
    if (k === 3) {
      g.save(); g.globalCompositeOperation = 'lighter';
      // soft curtains: each band is stacked thin arcs, brightest in the middle, tapering to nothing at both ends
      const D = Math.hypot(W, H), LAY = 7;
      for (let i = 0; i < 3; i++) {
        const r = D * (0.18 + 0.12 * i + 0.03 * Math.sin(t * 0.5 + i)), lw = D * 0.07, a0 = ps + i, span = 2.2;
        const rgb = i % 2 ? '160,90,255' : '60,255,170';
        const cg = g.createConicGradient(a0, vp.x, vp.y), fr = span / (Math.PI * 2);
        cg.addColorStop(0, `rgba(${rgb},0)`); cg.addColorStop(fr * 0.5, `rgba(${rgb},1)`); cg.addColorStop(fr, `rgba(${rgb},0)`); cg.addColorStop(1, `rgba(${rgb},0)`);
        g.strokeStyle = cg; g.lineWidth = lw / LAY + 1;
        for (let j = 0; j < LAY; j++) {
          const v = (j + 0.5) / LAY - 0.5;
          g.globalAlpha = 0.07 * (1 - 2 * Math.abs(v));
          g.beginPath(); g.arc(vp.x, vp.y, r + v * lw, a0, a0 + span); g.stroke();
        }
      }
      g.globalAlpha = 1;
      g.restore();
    }
    if (k === 1 && !this.s.reduceMotion) {
      const di = lowerBound(this.a.downbeats, t + 1e-6) - 1, db = this.a.downbeats[di];
      if (db !== undefined && hash01(di, 7) < 0.25 && t - db < 0.12) { g.fillStyle = `rgba(230,240,255,${0.3 * (1 - (t - db) / 0.12) * this.flash(t)})`; g.fillRect(0, 0, W, H); }
    }
    void cam;
  }

  /** clouds, far to near */
  private scenery(g: Ctx2D, t: number, cam: Cam, sky: { cloud: string }): void {
    const cy = cam.pos[1], items: { p: V3; r: number }[] = [];
    const c0 = Math.floor((-cy) / 12) - 1, c1 = c0 + 14;
    for (let c = c0; c <= c1; c++) for (let i = 0; i < 3; i++) {
      const seed = c * 17 + i;
      const ang = hash01(seed, 1) * Math.PI * 2, rad = 6 + 26 * hash01(seed, 2);
      items.push({ p: [Math.cos(ang) * rad, -c * 12 - hash01(seed, 4) * 12, Math.sin(ang) * rad], r: 2 + 4 * hash01(seed, 5) });
    }
    // a dense layer at each cloud deck
    for (const d of this.decks) { const yd = -this.sAt(d); if (yd < cy + 4 && yd > cy - 170) for (let i = 0; i < 18; i++) { const ang = hash01(i, d * 10, 6) * 6.283, rad = 2 + 22 * hash01(i, d * 10, 7); items.push({ p: [Math.cos(ang) * rad, yd + (hash01(i, d * 10, 8) - 0.5) * 3, Math.sin(ang) * rad], r: 6 + 6 * hash01(i, d * 10, 9) }); } }
    const proj = items.map((it) => ({ it, q: project(cam, it.p) })).filter((x) => x.q && x.q.z < 180).sort((a, b) => b.q!.z - a.q!.z);
    for (const { it, q } of proj) {
      const fade = clamp01(1.4 - q!.z / 150);
      const sz = it.r * 4.2 * q!.s;
      if (sz < 2 || !this.puff) continue;
      g.globalAlpha = fade * clamp01(q!.z / 4) * 0.45;
      g.drawImage(this.puff as HTMLCanvasElement, q!.x - sz / 2, q!.y - sz / 2, sz, sz);
      g.globalAlpha = 1;
    }
    void sky; void t;
  }

  /** speed streaks: motes falling past, drawn with their motion so they fan out from the vanishing point */
  private streaks(g: Ctx2D, t: number, cam: Cam): void {
    const cy = cam.pos[1], speed = this.sAt(t + 0.05) - this.sAt(t);
    if (speed < 0.05) return;
    g.save(); g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 1.2; g.beginPath();
    const c0 = Math.floor(-cy / 4);
    for (let c = c0; c < c0 + 10; c++) for (let i = 0; i < 6; i++) {
      const seed = c * 13 + i, ang = hash01(seed, 21) * 6.283, rad = 1.5 + 9 * hash01(seed, 22);
      const p: V3 = [Math.cos(ang) * rad + cam.pos[0], -c * 4 - hash01(seed, 23) * 4, Math.sin(ang) * rad + cam.pos[2]];
      const a = project(cam, p), b = project(cam, [p[0], p[1] + speed * 6, p[2]]);
      if (a && b) { g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); }
    }
    g.stroke(); g.restore();
  }

  private bannerLayer(g: Ctx2D, cam: Cam, t: number, antic: number, mask: boolean): void {
    const cy = cam.pos[1];
    const list = this.banners.filter((b) => cy - b.c[1] > 0.4 && cy - b.c[1] < 140 && b.toks.some((p) => t >= p.w.start - antic)).sort((p, q) => p.c[1] - q.c[1]);
    for (const b of list) {
      const [w, h] = this.H > this.W ? [8.4, 7.2] : [13.4, 5.6]; // narrower, taller in portrait (as in prepare)
      const o = add(add(b.c, mul(b.right, -w / 2)), mul(b.down, -h / 2));
      const O = project(cam, o), R = project(cam, add(o, b.right)), D = project(cam, add(o, b.down));
      if (!O || !R || !D) continue;
      // fades in from the depths, out as you reach it, and out once the next line has begun
      const dy = cy - b.c[1], al = clamp01((dy - 0.4) / 2) * clamp01(1.3 - dy / 140) * (1 - clamp01((t - b.out - 0.1) / 0.35));
      if (al <= 0.003) continue;
      g.save(); g.globalAlpha = al;
      g.setTransform(R.x - O.x, R.y - O.y, D.x - O.x, D.y - O.y, O.x, O.y);
      if (!mask) {
        g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(0, 0, w, h);
        g.strokeStyle = 'rgba(255,255,255,0.7)'; g.lineWidth = 0.05; g.strokeRect(0, 0, w, h);
      }
      const f = b.f, y0 = h / 2 - (f.rows * f.cap * PITCH - f.cap * (PITCH - 1)) / 2;
      for (const tk of b.toks) {
        const a0 = t - (tk.w.start - antic);
        if (a0 < 0) continue;
        const cap = f.cap * tk.scale, wd = tk.u * cap;
        const x = w / 2 - f.rowW[tk.row] / 2 + tk.x, base = y0 + tk.row * f.cap * PITCH + f.cap;
        const k = punch(a0, this.s.reduceMotion, 0.9);
        g.save(); g.translate(x + wd / 2, base - cap / 2); g.scale(k, k); g.translate(-(x + wd / 2), -(base - cap / 2));
        g.font = font('montserrat', sizeForCap('montserrat', cap)); g.textBaseline = 'alphabetic';
        if (mask) { g.fillStyle = maskFill(a0); g.fillText(tk.text, x, base); }
        else { g.lineJoin = 'round'; g.lineWidth = cap * 0.16; g.strokeStyle = 'rgba(10,20,40,0.55)'; g.strokeText(tk.text, x, base); g.fillStyle = tk.hero ? '#FFE27A' : '#FFFFFF'; g.fillText(tk.text, x, base); }
        g.restore();
      }
      g.restore();
    }
  }
}
registerEffect(Freefall);
