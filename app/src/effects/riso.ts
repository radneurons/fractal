// RISO — a fluorescent risograph print. Two or three spot inks on cream paper overprint (multiply) into new colours
// where they cross; every ink is speckled; big halftone circles, bands and half-discs set each line's composition;
// words are printed in two passes whose misregistration jumps on every beat, laid down by a roller sweep as they land.
// Reduce motion: the registration stays put and words appear without the sweep.
import { Canvas2DEffect, type EffectContext, type EffectMeta, select, range, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { maskFill } from './common.ts';
import { type Ctx2D, easeOutCubic, subtitle, lineAt } from '../render/textkit.ts';
import { font, sizeForCap } from '../render/sdf.ts';
import { hash01, lowerBound } from '../analysis/dsp.ts';
import { type RowLine, buildLines, sceneClock, helperCanvas } from './kit2d.ts';

const INKS: Record<string, [string, string, string]> = {
  Fluoro: ['#FF48B0', '#FFE800', '#0078BF'],
  Sunset: ['#FF6C2F', '#FFB511', '#765BA7'],
  Mint: ['#00A95C', '#FF48B0', '#3255A4'],
};
const PAPER = '#F3EEE2';

export class Riso extends Canvas2DEffect {
  static meta: EffectMeta = {
    id: 'riso', name: 'Riso', kind: '2d',
    description: 'Fluorescent risograph print: spot inks overprint into new colours, halftone shapes, speckled ink, two-pass type whose registration jumps on the beat.',
    affinity: aff(0.7, 0.55, 0.65, 0.6, 0.6, 0.35, 0.9, 0.7),
    supportsTransparent: false, ownsTitle: false,
    params: [
      select('inks', 'Inks', 'Print', 'Fluoro', ['Fluoro', 'Sunset', 'Mint']),
      range('misreg', 'Misregistration', 'Print', 1, 0, 2.5, 0.01),
    ],
  };
  readonly meta = Riso.meta;
  private lines: RowLine[] = [];
  private pats: (HTMLCanvasElement | OffscreenCanvas)[] = [];
  private grain: HTMLCanvasElement | OffscreenCanvas | null = null;

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const { W, H } = this, ly = this.ly;
    this.lines = buildLines(ly, this.s, this.a.sections, (li) => ly.lines[li].section, 'bebas', W * 0.8, H * 0.6, 3, this.seed);
    // speckled ink: each ink colour with tiny unprinted specks
    this.pats = (INKS[this.str('inks')] ?? INKS.Fluoro).map((c, k) => {
      const { c: cv, g } = helperCanvas(96, 96);
      g.fillStyle = c; g.fillRect(0, 0, 96, 96);
      for (let i = 0; i < 260; i++) g.clearRect(hash01(i, k, 1) * 96, hash01(i, k, 2) * 96, 1 + hash01(i, k, 3) * 1.5, 1);
      return cv;
    });
    const gr = helperCanvas(200, 200);
    for (let i = 0; i < 2600; i++) { gr.g.fillStyle = `rgba(60,50,30,${0.03 + hash01(i, 9) * 0.07})`; gr.g.fillRect(hash01(i, 10) * 200, hash01(i, 11) * 200, 1, 1); }
    this.grain = gr.c;
  }

  private ink(g: Ctx2D, k: number): CanvasPattern { return g.createPattern(this.pats[k] as HTMLCanvasElement, 'repeat')!; }

  protected draw(t: number, g: Ctx2D, mask: boolean): void {
    const { W, H } = this, ly = this.ly, antic = this.s.anticipationMs / 1000, reduce = this.s.reduceMotion;
    const ck = sceneClock(ly, t, antic + 0.05, this.a.duration);
    const L = ck.brk ? null : this.lines[ck.li];
    const seed = L ? L.seed : 7;
    if (!mask) {
      g.fillStyle = PAPER; g.fillRect(0, 0, W, H);
      g.save(); g.globalCompositeOperation = 'multiply';
      this.shapes(g, t, seed, ck.age);
      g.restore();
    }
    if (L) this.words(g, t, L, antic, mask, reduce);
    if (mask) return;
    if (this.grain) { g.save(); g.globalCompositeOperation = 'multiply'; g.fillStyle = g.createPattern(this.grain as HTMLCanvasElement, 'repeat')!; g.fillRect(0, 0, W, H); g.restore(); }
    subtitle(g, ly.lines[lineAt(ly, t)], t, this.s, W, H, '#fff');
  }

  /** the composition behind the words: a halftone circle, a band and a half-disc in the other inks */
  private shapes(g: Ctx2D, t: number, seed: number, age: number): void {
    const { W, H } = this;
    const u = this.s.reduceMotion ? 1 : easeOutCubic(age / 0.25);
    // a big halftone circle in the second ink (dots grow toward its lower edge)
    const cx = W * (0.2 + 0.6 * hash01(seed, 1)), cy = H * (0.3 + 0.4 * hash01(seed, 2)), R = H * (0.35 + 0.15 * hash01(seed, 3)) * u;
    g.fillStyle = this.ink(g, 1);
    const step = Math.max(7, H * 0.022);
    for (let y = cy - R; y < cy + R; y += step) for (let x = cx - R; x < cx + R; x += step) {
      const d = Math.hypot(x - cx, y - cy) / Math.max(1, R);
      if (d > 1) continue;
      const r = step * 0.55 * Math.min(1, 0.25 + (y - cy + R) / (2 * R));
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
    // a band of the first ink across the page, and a half-disc of the third
    g.fillStyle = this.ink(g, 0);
    const by = H * (0.15 + 0.6 * hash01(seed, 4)), rot = (hash01(seed, 5) - 0.5) * 0.5;
    g.save(); g.translate(W / 2, by); g.rotate(rot); g.fillRect(-W * u, -H * 0.06, W * 2 * u, H * 0.12); g.restore();
    g.fillStyle = this.ink(g, 2); g.globalAlpha = 0.85;
    const hx = W * (hash01(seed, 6) < 0.5 ? 0.12 : 0.88), hy = H * (hash01(seed, 7) < 0.5 ? 0.0 : 1.0);
    g.beginPath(); g.arc(hx, hy, H * 0.28 * u, 0, Math.PI * 2); g.fill();
    g.globalAlpha = 1;
    void t;
  }

  /** two-pass type: the third ink, then the first ink offset by the current misregistration */
  private words(g: Ctx2D, t: number, L: RowLine, antic: number, mask: boolean, reduce: boolean): void {
    const { W, H } = this, f = L.f;
    const bi = lowerBound(this.a.beats, t + 1e-6);
    const mr = reduce ? 0 : f.cap * 0.05 * this.num('misreg');
    const dx = (hash01(bi, 21) - 0.5) * 2 * mr, dy = (hash01(bi, 22) - 0.5) * 2 * mr;
    const y0 = H / 2 - (f.rows * f.cap * 1.16 - f.cap * 0.16) / 2;
    for (const pass of mask ? [0] : [0, 1]) {
      g.save(); if (!mask) g.globalCompositeOperation = 'multiply';
      for (const p of L.toks) {
        const a0 = t - (p.w.start - antic);
        if (a0 < 0) continue;
        const cap = f.cap * p.scale, wd = p.u * cap;
        const x = W / 2 - f.rowW[p.row] / 2 + p.x, base = y0 + p.row * f.cap * 1.16 + f.cap;
        // a roller sweep lays the ink down from left to right
        const sweep = reduce ? 1 : easeOutCubic(a0 / 0.14);
        g.save(); g.beginPath(); g.rect(x - cap, base - cap * 1.3, (wd + cap * 2) * sweep, cap * 1.6); g.clip();
        g.font = font('bebas', sizeForCap('bebas', cap)); g.textBaseline = 'alphabetic';
        if (mask) { g.fillStyle = maskFill(a0); g.fillText(p.text, x, base); }
        else if (pass === 0) { g.fillStyle = this.ink(g, 2); g.fillText(p.text, x, base); }
        else if (p.hero || p.row === 0) { g.fillStyle = this.ink(g, 0); g.fillText(p.text, x + dx + cap * 0.04, base + dy); }
        g.restore();
      }
      g.restore();
    }
  }
}
registerEffect(Riso);
