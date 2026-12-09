// OUTRUN — synthwave. A purple-to-orange sunset sky with stars, a striped sun sinking behind wireframe mountains, and
// a neon perspective grid rushing toward the camera at the song's tempo, flaring on the beat. Words are 80s chrome
// italics with a pink rim; the strongest word of a line is hot-pink neon script. VHS scanlines and a slight colour
// shift on landings.
// Reduce motion: the grid stops rushing and there is no colour shift.
import { Canvas2DEffect, type EffectContext, type EffectMeta, select, range, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { maskFill } from './common.ts';
import { type Ctx2D, subtitle, lineAt } from '../render/textkit.ts';
import { font, sizeForCap } from '../render/sdf.ts';
import { hash01, sample } from '../analysis/dsp.ts';
import { type RowLine, buildLines, sceneClock, punch, fbm2, unit, fit } from './kit2d.ts';

const SKIES: Record<string, [string, string, string, string]> = {
  Sunset: ['#0B0221', '#3B0A5A', '#B3127A', '#FF7A3D'],
  Midnight: ['#02010C', '#0B0B3A', '#3A1078', '#B0126B'],
  Miami: ['#140433', '#4A0F8C', '#FF3DA8', '#FFC86B'],
};

export class Outrun extends Canvas2DEffect {
  static meta: EffectMeta = {
    id: 'outrun', name: 'Outrun', kind: '2d',
    description: 'Synthwave: a striped sun over wireframe mountains, a neon grid rushing at the tempo, 80s chrome italics and hot-pink neon script.',
    affinity: aff(0.8, 0.55, 0.45, 0.55, 0.65, 0.55, 0.85, 0.75),
    supportsTransparent: false, ownsTitle: false,
    params: [
      select('sky', 'Sky', 'Look', 'Sunset', ['Sunset', 'Midnight', 'Miami']),
      range('speed', 'Grid speed', 'Motion', 1, 0, 3, 0.01),
    ],
  };
  readonly meta = Outrun.meta;
  private lines: RowLine[] = [];

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    this.lines = buildLines(this.ly, this.s, this.a.sections, (li) => this.ly.lines[li].section, 'barlowCondIt', this.W * 0.84, this.H * 0.36, 2, this.seed);
    // hero words are set in neon script: measure them in that font and lay the line out again
    for (const L of this.lines) { for (const p of L.toks) if (p.hero) p.u = unit(p.text, 'pacifico') * 0.86; L.f = fit(L.toks, this.W * 0.84, this.H * 0.36, 2); }
  }

  protected draw(t: number, g: Ctx2D, mask: boolean): void {
    const { W, H } = this, ly = this.ly, antic = this.s.anticipationMs / 1000, reduce = this.s.reduceMotion;
    const ck = sceneClock(ly, t, antic + 0.05, this.a.duration);
    const L = ck.brk ? null : this.lines[ck.li];
    const hz = H * 0.6;
    if (!mask) {
      const [c0, c1, c2, c3] = SKIES[this.str('sky')] ?? SKIES.Sunset;
      const sky = g.createLinearGradient(0, 0, 0, hz); sky.addColorStop(0, c0); sky.addColorStop(0.45, c1); sky.addColorStop(0.8, c2); sky.addColorStop(1, c3);
      g.fillStyle = sky; g.fillRect(0, 0, W, hz);
      g.fillStyle = '#fff';
      for (let i = 0; i < 90; i++) { const y = hash01(i, 2) * hz * 0.6; g.globalAlpha = 0.3 + 0.7 * hash01(i, Math.floor(t * 4), 3); g.fillRect(hash01(i, 1) * W, y, 1.5, 1.5); }
      g.globalAlpha = 1;
      this.sun(g, t, hz, reduce, sky);
      this.mountains(g, hz);
      this.grid(g, t, hz, reduce);
    }
    if (L) this.words(g, t, L, antic, mask, reduce);
    if (!mask) {
      g.fillStyle = 'rgba(0,0,0,0.12)'; for (let y = 0; y < H; y += 3) g.fillRect(0, y, W, 1);
      subtitle(g, ly.lines[lineAt(ly, t)], t, this.s, W, H, '#fff');
    }
  }

  /** the striped sun, slits growing toward its base and drifting down */
  private sun(g: Ctx2D, t: number, hz: number, reduce: boolean, sky: CanvasGradient): void {
    const { W, H } = this, cx = W / 2, R = H * 0.24, cy = hz - R * 0.35;
    g.save();
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.clip();
    const gr = g.createLinearGradient(0, cy - R, 0, cy + R); gr.addColorStop(0, '#FFF06A'); gr.addColorStop(0.55, '#FF8A3D'); gr.addColorStop(1, '#FF2E8A');
    g.fillStyle = gr; g.fillRect(cx - R, cy - R, R * 2, R * 2);
    const drift = reduce ? 0 : (t * 0.06) % 1;
    for (let i = 0; i < 9; i++) {
      const k = (i + drift) / 9, y = cy + R * (k * 1.05 - 0.05), th = R * 0.012 + R * 0.07 * k * k;
      g.fillStyle = sky; g.fillRect(cx - R, y, R * 2, th); // the sky shows through the slits
    }
    g.restore();
    const glow = g.createRadialGradient(cx, cy, R * 0.8, cx, cy, R * 1.8); glow.addColorStop(0, 'rgba(255,90,140,0.35)'); glow.addColorStop(1, 'rgba(255,90,140,0)');
    g.fillStyle = glow; g.beginPath(); g.arc(cx, cy, R * 1.8, 0, Math.PI * 2); g.fill();
  }

  /** wireframe mountains along the horizon */
  private mountains(g: Ctx2D, hz: number): void {
    const { W, H } = this;
    g.save();
    for (const [amp, off, col] of [[0.16, 3.1, '#2A0A4A'], [0.1, 7.7, '#1A0630']] as const) {
      g.beginPath(); g.moveTo(0, hz);
      for (let x = 0; x <= W; x += W / 60) { const k = Math.abs(x - W / 2) / (W / 2); g.lineTo(x, hz - H * amp * fbm2(x / W * 6 + off, off, 3) * (0.25 + k)); }
      g.lineTo(W, hz); g.closePath();
      g.fillStyle = col; g.fill(); g.strokeStyle = 'rgba(255,60,200,0.7)'; g.lineWidth = Math.max(1, H * 0.002); g.stroke();
    }
    g.restore();
  }

  /** the neon floor grid */
  private grid(g: Ctx2D, t: number, hz: number, reduce: boolean): void {
    const { W, H } = this;
    const fl = g.createLinearGradient(0, hz, 0, H); fl.addColorStop(0, '#16032B'); fl.addColorStop(1, '#05010D');
    g.fillStyle = fl; g.fillRect(0, hz, W, H - hz);
    const beat = this.beatPulse(t, 9) * this.react;
    const speed = reduce ? 0 : (this.a.bpm / 60) * 0.5 * this.num('speed');
    g.save(); g.globalCompositeOperation = 'lighter';
    const col = (a: number) => `rgba(255,${60 + 80 * beat},220,${a})`;
    for (const [w, a] of [[H * 0.008, 0.08], [Math.max(1, H * 0.0025), 0.8]] as const) {
      g.strokeStyle = col(a * (0.7 + 0.6 * beat)); g.lineWidth = w;
      // converging lines
      for (let i = -24; i <= 24; i++) { g.beginPath(); g.moveTo(W / 2 + i * W * 0.02, hz); g.lineTo(W / 2 + i * W * 0.22, H * 1.2); g.stroke(); }
      // rushing cross lines (perspective spacing)
      for (let k = 0; k < 18; k++) {
        const z = ((k + (t * speed) % 1) / 18);
        const y = hz + (H - hz) * Math.pow(z, 2.2);
        g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
      }
    }
    g.restore();
  }

  private words(g: Ctx2D, t: number, L: RowLine, antic: number, mask: boolean, reduce: boolean): void {
    const { W, H } = this, f = L.f;
    const y0 = H * 0.3 - (f.rows * f.cap * 1.12 - f.cap * 0.12) / 2;
    L.toks.forEach((p) => {
      const a0 = t - (p.w.start - antic);
      if (a0 < 0) return;
      const neon = p.hero;
      const key = neon ? 'pacifico' : 'barlowCondIt';
      const cap = f.cap * p.scale * (neon ? 0.86 : 1), wd = p.u * f.cap * p.scale; // p.u already in the word's own font
      const x = W / 2 - f.rowW[p.row] / 2 + p.x, base = y0 + p.row * f.cap * 1.12 + f.cap;
      const k = punch(a0, reduce, neon ? 1.2 : 0.8);
      g.save(); g.translate(x + wd / 2, base - cap / 2); g.scale(k, k); g.translate(-(x + wd / 2), -(base - cap / 2));
      g.font = font(key, sizeForCap(key, cap)); g.textBaseline = 'alphabetic'; g.lineJoin = 'round';
      if (mask) { g.fillStyle = maskFill(a0); g.fillText(p.text, x, base); g.restore(); return; }
      const shift = reduce ? 0 : cap * 0.04 * Math.exp(-a0 / 0.12);
      if (shift > 0.5) { g.globalCompositeOperation = 'lighter'; g.fillStyle = 'rgba(0,255,255,0.5)'; g.fillText(p.text, x - shift, base); g.fillStyle = 'rgba(255,0,120,0.5)'; g.fillText(p.text, x + shift, base); g.globalCompositeOperation = 'source-over'; }
      if (neon) {
        g.globalCompositeOperation = 'lighter';
        for (const [w, a] of [[cap * 0.2, 0.15], [cap * 0.09, 0.4]] as const) { g.strokeStyle = `rgba(255,40,160,${a})`; g.lineWidth = w; g.strokeText(p.text, x, base); }
        g.globalCompositeOperation = 'source-over';
        g.fillStyle = '#FFE3F4'; g.fillText(p.text, x, base);
      } else {
        // chrome: sky above the horizon line, ground below, a white highlight at the split
        const gr = g.createLinearGradient(0, base - cap, 0, base);
        gr.addColorStop(0, '#E9F6FF'); gr.addColorStop(0.48, '#6EA8FF'); gr.addColorStop(0.5, '#FFFFFF'); gr.addColorStop(0.52, '#2B1460'); gr.addColorStop(1, '#FF9CD6');
        g.strokeStyle = '#FF3DA8'; g.lineWidth = cap * 0.1; g.strokeText(p.text, x, base);
        g.fillStyle = gr; g.fillText(p.text, x, base);
      }
      g.restore();
    });
  }
}
registerEffect(Outrun);
