// Base for "a lyric line drawn as a text layer, then shaded on the GPU" effects (MARBLE, HOLOFOIL, THERMAL, PRISM,
// STAINED GLASS, AURORA, GLITCH, SCORCH). Lines are laid out once; paint() draws the current line's landed words, and
// subclasses write their look as a fragment shader in shade(). In mask mode the words are drawn white on black.
import type { EffectContext } from './types.ts';
import type { Target } from '../render/glhost.ts';
import { TextShaderEffect } from './common.ts';
import { type Ctx2D, lineAt, subtitle } from '../render/textkit.ts';
import { type RowLine, type Tok, buildLines, drawRows, sceneClock, type Clock } from './kit2d.ts';
import { hash01, lowerBound } from '../analysis/dsp.ts';

export abstract class LineShader extends TextShaderEffect {
  protected lines: RowLine[] = [];
  /** layout box as fractions of the frame, max rows, font, vertical centre */
  protected box: [number, number, number] = [0.82, 0.5, 3];
  protected key = 'bebas';
  protected cyK = 0.5;

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const portrait = this.H > this.W;
    const [bw, bh, rows] = this.box;
    this.lines = buildLines(this.ly, this.s, this.a.sections, (li) => this.ly.lines[li].section, this.key, this.W * (portrait ? Math.min(0.9, bw + 0.08) : bw), this.H * bh, portrait ? rows + 1 : rows, this.seed);
    this.setup();
  }
  /** per-effect preparation after the lines are laid out */
  protected setup(): void {}

  protected get antic(): number { return this.s.anticipationMs / 1000; }
  protected clock(t: number): { ck: Clock; L: RowLine | null } {
    const ck = sceneClock(this.ly, t, this.antic + 0.05, this.a.duration);
    return { ck, L: ck.brk ? null : this.lines[ck.li] ?? null };
  }
  /** text colour per word (the shader usually reads only alpha) */
  protected wordColour(_p: Tok, _age: number): string { return '#ffffff'; }
  protected wordAlpha(_p: Tok, _age: number, _L: RowLine, _t: number): number { return 1; }

  protected paint(t: number, g: Ctx2D, mask: boolean): void {
    const { L } = this.clock(t);
    if (L) drawRows(g, L, t, this.antic, mask, this.W / 2, this.H * this.cyK, { reduce: this.s.reduceMotion, key: this.key, colour: (p, a) => this.wordColour(p, a), alpha: (p, a) => this.wordAlpha(p, a, L, t) });
    if (!mask) this.paintExtra(t, g, L);
    if (!mask) subtitle(g, this.ly.lines[lineAt(this.ly, t)], t, this.s, this.W, this.H, '#fff');
  }
  protected paintExtra(_t: number, _g: Ctx2D, _L: RowLine | null): void {}

  /** seconds since the most recent landing in the current line (large if none) */
  protected sinceLanding(t: number): number {
    const { L } = this.clock(t);
    if (!L) return 99;
    let best = 99;
    for (const p of L.toks) { const a = t - (p.w.start - this.antic); if (a >= 0 && a < best) best = a; }
    return best;
  }
  protected sinceBeat(t: number, arr = this.a.beats): number { const i = lowerBound(arr, t + 1e-6) - 1; return i >= 0 ? t - arr[i] : 99; }
  protected sectionLabel(t: number): string { return this.a.sections.find((s) => t >= s.start && t < s.end)?.label ?? 'verse'; }
  protected h(a: number, b = 0, c = 0): number { return hash01(a, b, c); }
  protected abstract shade(t: number, target: Target, text: WebGLTexture): void;
}
