// LASER — a concert laser show. Beams fan out of emitters along the foot of the stage through haze, sweeping with the
// beat and spreading wide on drops; the words are traced in glowing laser line by a scanning dot, then hold, buzzing
// faintly. Additive light throughout.
// Reduce motion: beams hold their angles and words are drawn without the scan.
import { Canvas2DEffect, type EffectContext, type EffectMeta, select, range, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { maskFill } from './common.ts';
import { type Ctx2D, easeOutCubic, subtitle, lineAt } from '../render/textkit.ts';
import { font, sizeForCap } from '../render/sdf.ts';
import { hash01, lowerBound, sample } from '../analysis/dsp.ts';
import { type RowLine, buildLines, sceneClock } from './kit2d.ts';

const RIGS: Record<string, string[]> = {
  Club: ['57,255,20', '0,229,255', '255,0,170', '255,40,40'],
  Green: ['57,255,20', '120,255,80', '57,255,20', '200,255,120'],
  Sunset: ['255,60,40', '255,160,0', '255,0,120', '255,220,60'],
};

export class Laser extends Canvas2DEffect {
  static meta: EffectMeta = {
    id: 'laser', name: 'Laser', kind: '2d',
    description: 'Concert laser show: beams sweep through haze on the beat and fan wide on drops; words are traced in glowing laser line by a scanning dot.',
    affinity: aff(0.95, 0.3, 0.4, 0.6, 0.55, 0.75, 0.5, 0.9),
    supportsTransparent: true, ownsTitle: false,
    params: [
      select('rig', 'Colours', 'Lasers', 'Club', ['Club', 'Green', 'Sunset']),
      range('beams', 'Beams per emitter', 'Lasers', 5, 1, 9, 1, false),
      range('haze', 'Haze', 'Stage', 1, 0, 2, 0.01),
    ],
  };
  readonly meta = Laser.meta;
  private lines: RowLine[] = [];

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    this.lines = buildLines(this.ly, this.s, this.a.sections, (li) => this.ly.lines[li].section, 'montserrat', this.W * 0.8, this.H * 0.42, 3, this.seed);
  }

  protected draw(t: number, g: Ctx2D, mask: boolean): void {
    const { W, H } = this, ly = this.ly, antic = this.s.anticipationMs / 1000, reduce = this.s.reduceMotion;
    const rig = RIGS[this.str('rig')] ?? RIGS.Club;
    const ck = sceneClock(ly, t, antic + 0.05, this.a.duration);
    const L = ck.brk ? null : this.lines[ck.li];
    const transparent = this.s.transparentBackground;
    if (!mask) {
      if (!transparent) {
        g.fillStyle = '#020204'; g.fillRect(0, 0, W, H);
        const hz = this.num('haze');
        const fog = g.createLinearGradient(0, H, 0, H * 0.2); fog.addColorStop(0, `rgba(60,70,90,${0.28 * hz})`); fog.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = fog; g.fillRect(0, 0, W, H);
      }
      this.beams(g, t, rig, reduce);
    }
    if (L) this.trace(g, t, L, antic, mask, rig, reduce);
    if (!mask) subtitle(g, ly.lines[lineAt(ly, t)], t, this.s, W, H, '#fff');
  }

  private beams(g: Ctx2D, t: number, rig: string[], reduce: boolean): void {
    const { W, H } = this, a = this.a;
    const loud = sample(a.loud, t);
    const sec = a.sections.find((s) => t >= s.start && t < s.end), big = sec?.label === 'chorus' || sec?.label === 'drop';
    const bi = lowerBound(a.beats, t + 1e-6) - 1, sinceBeat = bi >= 0 ? t - a.beats[bi] : 9;
    const n = Math.round(this.num('beams'));
    const emitters = 6;
    g.save(); g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
    for (let e = 0; e < emitters; e++) {
      const ex = W * (0.1 + (0.8 * e) / (emitters - 1)), ey = H * 1.01;
      const col = rig[e % rig.length];
      // the fan swings with time and kicks on each beat; it spreads wider in choruses
      const swing = reduce ? 0 : Math.sin(t * 0.9 + e * 1.3) * 0.35 + Math.sin((bi + e) * 2.1) * 0.25 * Math.exp(-sinceBeat / 0.25);
      const spread = (big ? 0.9 : 0.45) * (0.6 + 0.6 * loud);
      for (let k = 0; k < n; k++) {
        const ang = -Math.PI / 2 + swing + (n > 1 ? (k / (n - 1) - 0.5) * spread : 0);
        const len = H * 1.6, x2 = ex + Math.cos(ang) * len, y2 = ey + Math.sin(ang) * len;
        const on = big || (k + bi + e) % 3 !== 0 || reduce;
        if (!on) continue;
        const int = 0.35 + 0.65 * loud;
        for (const [w, al] of [[H * 0.012, 0.04], [H * 0.004, 0.12], [Math.max(1, H * 0.0012), 0.75]] as const) {
          g.strokeStyle = `rgba(${col},${al * int})`; g.lineWidth = w;
          g.beginPath(); g.moveTo(ex, ey); g.lineTo(x2, y2); g.stroke();
        }
      }
      // the emitter's hot spot
      const hs = g.createRadialGradient(ex, ey, 0, ex, ey, H * 0.05); hs.addColorStop(0, `rgba(${col},0.7)`); hs.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = hs; g.beginPath(); g.arc(ex, ey, H * 0.05, 0, Math.PI * 2); g.fill();
    }
    g.restore();
  }

  /** each word is traced by a scanning dot (a clip sweeping left to right), then glows */
  private trace(g: Ctx2D, t: number, L: RowLine, antic: number, mask: boolean, rig: string[], reduce: boolean): void {
    const { W, H } = this, f = L.f;
    const y0 = H * 0.42 - (f.rows * f.cap * 1.2 - f.cap * 0.2) / 2;
    L.toks.forEach((p, i) => {
      const a0 = t - (p.w.start - antic);
      if (a0 < 0) return;
      const cap = f.cap * p.scale, wd = p.u * cap;
      const x = W / 2 - f.rowW[p.row] / 2 + p.x, base = y0 + p.row * f.cap * 1.2 + f.cap;
      const u = reduce ? 1 : easeOutCubic(a0 / 0.2);
      g.save(); g.font = font('montserrat', sizeForCap('montserrat', cap)); g.textBaseline = 'alphabetic';
      if (mask) { g.fillStyle = maskFill(a0); g.fillText(p.text, x, base); g.restore(); return; }
      g.beginPath(); g.rect(x - cap * 0.2, base - cap * 1.4, (wd + cap * 0.4) * u, cap * 1.8); g.clip();
      const col = rig[(i + (p.hero ? 1 : 0)) % rig.length];
      const buzz = reduce ? 1 : 0.85 + 0.15 * hash01(Math.floor(t * 30), i, 3);
      g.globalCompositeOperation = 'lighter'; g.lineJoin = 'round';
      for (const [w, al] of [[cap * 0.14, 0.12], [cap * 0.06, 0.35], [Math.max(1, cap * 0.022), 0.95]] as const) {
        g.strokeStyle = `rgba(${col},${al * buzz})`; g.lineWidth = w; g.strokeText(p.text, x, base);
      }
      g.restore();
      // the scanning dot
      if (!reduce && u < 1) {
        const sx = x + wd * u, sy = base - cap * 0.5;
        g.save(); g.globalCompositeOperation = 'lighter';
        const gr = g.createRadialGradient(sx, sy, 0, sx, sy, cap * 0.5); gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.2, `rgba(${col},0.6)`); gr.addColorStop(1, `rgba(${col},0)`);
        g.fillStyle = gr; g.beginPath(); g.arc(sx, sy, cap * 0.5, 0, Math.PI * 2); g.fill(); g.restore();
      }
    });
  }
}
registerEffect(Laser);
