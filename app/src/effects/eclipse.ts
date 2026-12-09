// ECLIPSE — line-art eclipse landscapes. Concentric rings ripple outward from a black sun whose corona flares with the
// loudness; contour-line dunes roll toward the camera with hidden-line occlusion; the scenery follows the song
// (dunes in verses, a mountain rising for choruses, a line-drawn city in the bridge, an empty plain at the end); and
// the lyric is pressed into the terrain so the contour lines trace the letters, with a clean caption for reading.
// Reduce motion: the terrain stops travelling and the rings hold still.
import { Canvas2DEffect, type EffectContext, type EffectMeta, select, toggle, range, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { type Ctx2D, clamp01, subtitle, lineAt, cleanDisplay } from '../render/textkit.ts';
import { lowerBound } from '../analysis/dsp.ts';
import { sample } from '../analysis/dsp.ts';
import { type RowLine, buildLines, drawRows, sceneClock, bitmap, fbm2, unit } from './kit2d.ts';

const PALS: Record<string, { bg: string; line: string; glow: string }> = {
  Mono: { bg: '#000000', line: '#F2F0EA', glow: '255,255,255' },
  Ember: { bg: '#070302', line: '#FFC48A', glow: '255,170,90' },
  Ice: { bg: '#00040A', line: '#BFE9FF', glow: '170,225,255' },
};
interface Relief { w: number; h: number; on: Uint8Array; ends: number[] }

export class Eclipse extends Canvas2DEffect {
  static meta: EffectMeta = {
    id: 'eclipse', name: 'Eclipse', kind: '2d',
    description: 'Line-art eclipse landscapes: rings ripple from a black sun, contour dunes roll in, a mountain or a city rises with the song, and the lyric is pressed into the terrain.',
    affinity: aff(0.55, 0.85, 0.55, 0.45, 0.85, 0.85, 0.35, 0.45),
    supportsTransparent: false, ownsTitle: false,
    params: [
      select('palette', 'Palette', 'Look', 'Mono', ['Mono', 'Ember', 'Ice']),
      range('lines', 'Contour lines', 'Terrain', 70, 30, 110, 1, false),
      toggle('relief', 'Words in the terrain', 'Terrain', true),
      toggle('caption', 'Caption', 'Type', true),
    ],
  };
  readonly meta = Eclipse.meta;
  private lines: RowLine[] = [];
  private relief: Relief[] = [];

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const { W, H } = this, ly = this.ly;
    this.lines = buildLines(ly, this.s, this.a.sections, (li) => ly.lines[li].section, 'montserrat300', W * 0.8, H * 0.07, 1, this.seed);
    // each line as a coarse relief map, with the column where each word ends
    this.relief = ly.lines.map((line) => {
      const words = line.words.map((i) => cleanDisplay(ly.words[i], 'upper'));
      const text = words.join(' ');
      const b = bitmap(text, 9, 'bebas');
      const total = unit(text, 'bebas');
      const ends: number[] = []; let acc = '';
      words.forEach((w, i) => { acc += (i ? ' ' : '') + w; ends.push((unit(acc, 'bebas') / Math.max(0.01, total)) * b.w); });
      return { ...b, ends };
    });
  }

  private scene(t: number): 'dunes' | 'mountain' | 'city' | 'plain' {
    const sec = this.a.sections.find((s) => t >= s.start && t < s.end);
    const lab = sec?.label ?? 'verse';
    return lab === 'chorus' || lab === 'drop' ? 'mountain' : lab === 'bridge' || lab === 'breakdown' ? 'city' : lab === 'outro' ? 'plain' : 'dunes';
  }

  protected draw(t: number, g: Ctx2D, mask: boolean): void {
    const { W, H } = this, P = PALS[this.str('palette')] ?? PALS.Mono, ly = this.ly;
    const reduce = this.s.reduceMotion, antic = this.s.anticipationMs / 1000;
    const ck = sceneClock(ly, t, antic + 0.05, this.a.duration);
    const L = ck.brk ? null : this.lines[ck.li];
    if (mask) { if (L && this.bool('caption')) this.caption(g, t, L, antic, true); return; }
    g.fillStyle = P.bg; g.fillRect(0, 0, W, H);
    const sx = W / 2, sy = H * 0.34, R = Math.min(W, H) * 0.13;
    const loud = sample(this.a.loud, t);
    // concentric rings, drifting outward, with a pulse travelling out from each beat
    const bi = lowerBound(this.a.beats, t + 1e-6) - 1, sinceBeat = bi >= 0 ? t - this.a.beats[bi] : 9;
    const spacing = Math.max(5, H * 0.017), phase = reduce ? 0 : (t * 0.35) % 1;
    const maxR = Math.hypot(W, H) * 0.75;
    g.lineWidth = Math.max(1, H * 0.0016);
    for (let k = 0; ; k++) {
      const r = R * 1.15 + (k + phase) * spacing;
      if (r > maxR) break;
      const pulse = reduce ? 0 : Math.exp(-Math.abs(r - (R * 1.15 + sinceBeat * H * 1.1)) / (spacing * 1.5)) * 0.5;
      g.strokeStyle = `rgba(${P.glow},${Math.min(1, 0.32 + pulse)})`;
      g.beginPath(); g.arc(sx, sy, r, 0, Math.PI * 2); g.stroke();
    }
    // corona: a soft glow and fine rays, flaring with loudness
    const cr = R * (1.25 + 0.5 * loud);
    const gr = g.createRadialGradient(sx, sy, R * 0.95, sx, sy, cr * 1.6);
    gr.addColorStop(0, `rgba(${P.glow},0.95)`); gr.addColorStop(0.25, `rgba(${P.glow},0.35)`); gr.addColorStop(1, `rgba(${P.glow},0)`);
    g.fillStyle = gr; g.beginPath(); g.arc(sx, sy, cr * 1.6, 0, Math.PI * 2); g.fill();
    g.strokeStyle = `rgba(${P.glow},0.25)`; g.lineWidth = 1;
    for (let i = 0; i < 48; i++) { const a = (i / 48) * Math.PI * 2, l = R * (1.1 + 0.6 * this.n1(i, 3) * (0.6 + loud)); g.beginPath(); g.moveTo(sx + Math.cos(a) * R, sy + Math.sin(a) * R); g.lineTo(sx + Math.cos(a) * l, sy + Math.sin(a) * l); g.stroke(); }
    g.fillStyle = P.bg; g.beginPath(); g.arc(sx, sy, R, 0, Math.PI * 2); g.fill();
    // the landscape
    const scene = this.scene(t);
    if (scene === 'city') this.city(g, P, sx, H * 0.6);
    this.terrain(g, t, P, scene, L, antic, reduce);
    if (L && this.bool('caption')) this.caption(g, t, L, antic, false);
    subtitle(g, ly.lines[lineAt(ly, t)], t, this.s, W, H, '#fff');
  }

  private n1(i: number, k: number): number { return fbm2(i * 1.37, k * 3.1, 1); }

  /** contour lines from the horizon to the foreground, far to near, each hiding what lies behind it */
  private terrain(g: Ctx2D, t: number, P: { bg: string; line: string; glow: string }, scene: string, L: RowLine | null, antic: number, reduce: boolean): void {
    const { W, H } = this, n = Math.round(this.num('lines')), y0 = H * 0.6;
    const travel = reduce ? 0 : t * 0.9;
    const rel = L && this.bool('relief') ? this.relief[L.li] : null;
    // how much of the line's relief has risen: up to the end of the last landed word
    let cols = 0;
    if (rel && L) L.toks.forEach((p, i) => { const a0 = t - (p.w.start - antic); if (a0 >= 0) cols = Math.max(cols, rel.ends[i] * Math.min(1, 0.3 + a0 / 0.25)); });
    const steps = Math.max(60, Math.round(W / 7));
    for (let i = 0; i < n; i++) {
      const z = i / (n - 1);                                   // 0 far … 1 near
      const yb = y0 + (H * 1.05 - y0) * Math.pow(z, 1.6);
      const amp = H * (0.025 + 0.16 * Math.pow(z, 1.3));
      const spread = 0.35 + 0.65 * z;
      const wz = (1 - z) * 14 - travel;
      const pts: number[] = [];
      for (let s = 0; s <= steps; s++) {
        const x = -W * 0.05 + (W * 1.1 * s) / steps;
        const X = (x - W / 2) / (W * spread);
        let h = scene === 'plain' ? 0.15 * fbm2(X * 1.2, wz * 0.25, 2) : fbm2(X * 1.6 + 3.3, wz * 0.32, 4) * (0.8 + 0.4 * Math.sin(X * 2 + wz * 0.2));
        if (scene === 'mountain' && z < 0.45) h += 4.2 * Math.exp(-(X * X) / 0.05) * (1 - z / 0.45) * (0.9 + 0.2 * fbm2(X * 8, i * 0.3, 2));
        // the lyric relief, pressed into the middle band of the terrain
        if (rel && z > 0.36 && z < 0.86) {
          // screen-space columns: the letters stand upright, like a sign carved into the hills
          const u = ((x / W) - 0.12) / 0.76 * rel.w, v = (z - 0.36) / 0.5 * rel.h;
          if (u >= 0 && u < rel.w && u < cols) {
            const ui = Math.floor(u), vi = Math.floor(v), fu = u - ui, fv = v - vi;
            const at = (a: number, b: number) => (a >= 0 && a < rel.w && b >= 0 && b < rel.h ? rel.on[b * rel.w + a] : 0);
            const m = (at(ui, vi) * (1 - fu) + at(ui + 1, vi) * fu) * (1 - fv) + (at(ui, vi + 1) * (1 - fu) + at(ui + 1, vi + 1) * fu) * fv;
            h += m * 0.9;
          }
        }
        pts.push(x, yb - h * amp);
      }
      // fill below with the background (hidden lines), then stroke the contour
      g.beginPath(); g.moveTo(pts[0], H + 10);
      for (let k = 0; k < pts.length; k += 2) g.lineTo(pts[k], pts[k + 1]);
      g.lineTo(pts[pts.length - 2], H + 10); g.closePath();
      g.fillStyle = P.bg; g.fill();
      g.beginPath(); for (let k = 0; k < pts.length; k += 2) (k ? g.lineTo(pts[k], pts[k + 1]) : g.moveTo(pts[k], pts[k + 1]));
      g.strokeStyle = P.line; g.globalAlpha = 0.35 + 0.6 * z; g.lineWidth = Math.max(1, H * (0.0012 + 0.0016 * z)); g.stroke(); g.globalAlpha = 1;
    }
  }

  /** a line-drawn skyline standing on the horizon */
  private city(g: Ctx2D, P: { bg: string; line: string }, cx: number, base: number): void {
    const { W, H } = this;
    g.strokeStyle = P.line; g.lineWidth = Math.max(1, H * 0.0014);
    for (let i = 0; i < 46; i++) {
      const x = cx + (i - 23) * W * 0.018 + (this.n1(i, 5) - 0.5) * W * 0.01, w = W * (0.012 + 0.02 * this.n1(i, 6));
      const h = H * (0.06 + 0.28 * Math.pow(this.n1(i, 7), 1.5) * Math.exp(-Math.pow((i - 23) / 14, 2)));
      g.fillStyle = P.bg; g.fillRect(x, base - h, w, h); g.strokeRect(x, base - h, w, h);
      for (let y = base - h + H * 0.012; y < base - H * 0.008; y += H * 0.014) { g.beginPath(); g.moveTo(x + w * 0.2, y); g.lineTo(x + w * 0.8, y); g.stroke(); }
    }
  }

  private caption(g: Ctx2D, t: number, L: RowLine, antic: number, mask: boolean): void {
    const { W, H } = this;
    if (!mask) { const gr = g.createLinearGradient(0, H * 0.82, 0, H); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.5, 'rgba(0,0,0,0.75)'); g.fillStyle = gr; g.fillRect(0, H * 0.8, W, H * 0.2); }
    drawRows(g, L, t, antic, mask, W / 2, H * 0.9, { reduce: this.s.reduceMotion, key: 'montserrat300', colour: () => (PALS[this.str('palette')] ?? PALS.Mono).line, alpha: () => clamp01(1) });
  }
}
registerEffect(Eclipse);
