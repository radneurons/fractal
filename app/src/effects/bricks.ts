// BRICKS — words built from chunky toy bricks. Each word is a pixel bitmap; every brick drops in from above with a
// bounce, bottom rows first, landing as the word is sung; studs on top, shaded sides, a studded baseplate and soft
// shadows. When a new line starts the old bricks topple and tumble out of frame.
// Reduce motion: bricks appear in place and the old line simply clears.
import { Canvas2DEffect, type EffectContext, type EffectMeta, select, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { maskFill } from './common.ts';
import { type Ctx2D, clamp01, easeInCubic, cleanDisplay, subtitle, lineAt } from '../render/textkit.ts';
import { hash01 } from '../analysis/dsp.ts';
import { sceneClock, bitmap } from './kit2d.ts';

const SETS: Record<string, string[]> = {
  Classic: ['#D01012', '#F6C800', '#0055BF', '#237841', '#FE8A18', '#F4F4F4'],
  Pastel: ['#F7A8B8', '#A8E6CF', '#FFD3B6', '#B5C7FF', '#FFF3B0', '#E0BBE4'],
  Dark: ['#1B1B1E', '#5C2D91', '#00A3DA', '#E4002B', '#FFD100', '#3A3A3D'],
};
interface Brick { gx: number; gy: number; word: number; land: number; colour: string }
interface Built { bricks: Brick[]; gw: number; gh: number; start: number }

export class Bricks extends Canvas2DEffect {
  static meta: EffectMeta = {
    id: 'bricks', name: 'Bricks', kind: '2d',
    description: 'Words built from chunky toy bricks that drop in with a bounce as they are sung, studs and all; old lines topple out of frame.',
    affinity: aff(0.75, 0.55, 0.6, 0.45, 0.7, 0.3, 0.95, 0.65),
    supportsTransparent: true, ownsTitle: false,
    params: [select('set', 'Bricks', 'Look', 'Classic', ['Classic', 'Pastel', 'Dark'])],
  };
  readonly meta = Bricks.meta;
  private built: Built[] = [];

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const ly = this.ly, antic = this.s.anticipationMs / 1000, set = SETS[this.str('set')] ?? SETS.Classic;
    const portrait = this.H > this.W;
    const maxCols = portrait ? 34 : 64;
    this.built = ly.lines.map((line, li) => {
      // words laid out in brick rows, wrapping when a row would pass maxCols
      const bricks: Brick[] = [];
      let cx = 0, row = 0, gw = 0;
      const rowsH = 11;
      line.words.forEach((wi, k) => {
        const w = ly.words[wi], txt = cleanDisplay(w, 'upper');
        const b = bitmap(txt, 9, 'bebas');
        if (cx > 0 && cx + b.w > maxCols) { row++; cx = 0; }
        const colour = set[(li + k) % set.length];
        for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) if (b.on[y * b.w + x]) bricks.push({ gx: cx + x, gy: row * rowsH + y, word: k, land: w.start - antic, colour });
        cx += b.w + 2; gw = Math.max(gw, cx - 2);
      });
      return { bricks, gw, gh: (row + 1) * rowsH, start: line.start - antic };
    });
  }

  protected draw(t: number, g: Ctx2D, mask: boolean): void {
    const { W, H } = this, ly = this.ly, antic = this.s.anticipationMs / 1000, reduce = this.s.reduceMotion;
    const ck = sceneClock(ly, t, antic + 0.05, this.a.duration);
    const B = ck.brk ? null : this.built[ck.li];
    const P = !ck.brk && ck.li > 0 ? this.built[ck.li - 1] : null;
    const opaque = !mask && !this.s.transparentBackground;
    if (opaque) {
      const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#F3EDE2'); bg.addColorStop(1, '#D8CFBF');
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
    }
    const unitFor = (b: Built) => Math.min((W * 0.86) / Math.max(1, b.gw), (H * 0.62) / Math.max(1, b.gh));
    if (opaque) this.plate(g, H * 0.86);
    // the old line topples out during the first half-second of the new one
    if (P && B && !mask) {
      const k = t - B.start;
      if (k < 0.7 && !reduce) this.build(g, t, P, unitFor(P), false, k);
    }
    if (B) this.build(g, t, B, unitFor(B), mask, -1);
    if (!mask) subtitle(g, ly.lines[lineAt(ly, t)], t, this.s, W, H, '#fff');
  }

  /** draw a built line; `fall` ≥ 0 makes it topple (seconds since it started falling) */
  private build(g: Ctx2D, t: number, b: Built, u: number, mask: boolean, fall: number): void {
    const { W, H } = this, reduce = this.s.reduceMotion;
    const ox = W / 2 - (b.gw * u) / 2, oy = H * 0.86 - b.gh * u;
    const dx = u * 0.32, dy = -u * 0.28; // the brick's depth offset (up and to the right)
    // bottom rows first, then left to right, so nearer faces cover the ones behind
    const order = [...b.bricks].sort((p, q) => q.gy - p.gy || p.gx - q.gx);
    for (const br of order) {
      let x = ox + br.gx * u, y = oy + br.gy * u, rot = 0;
      let age = t - br.land;
      if (fall >= 0) {
        // topple: each brick flies off with its own spin and gravity
        const k = fall, dir = hash01(br.gx, br.gy, 3) - 0.5;
        x += dir * W * 0.6 * k; y += -H * 0.3 * k + H * 2.2 * k * k; rot = dir * 6 * k; age = 9;
      } else {
        // drop in: bottom rows first; land on the word's onset with a small bounce
        const delay = (b.gh - br.gy) * 0.012 + (br.gx % 4) * 0.006;
        const tl = br.land - 0.08 + delay * 0.4;
        if (t < tl - 0.25) continue;
        if (!reduce) {
          const v = clamp01((t - (tl - 0.25)) / 0.25);
          y -= (1 - easeInCubic(v)) * H * 0.7;
          if (t > tl && t < tl + 0.18) y -= Math.sin(((t - tl) / 0.18) * Math.PI) * u * 0.35;
        } else if (t < tl) continue;
      }
      g.save();
      if (rot) { g.translate(x + u / 2, y + u / 2); g.rotate(rot); g.translate(-(x + u / 2), -(y + u / 2)); }
      if (mask) { g.fillStyle = maskFill(Math.max(0, age)); g.fillRect(x, y, u, u); g.restore(); continue; }
      const c = br.colour;
      // top and right faces, then the front with a stud on top
      g.fillStyle = shade(c, 1.2);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + dx, y + dy); g.lineTo(x + u + dx, y + dy); g.lineTo(x + u, y); g.closePath(); g.fill();
      g.fillStyle = shade(c, 0.72);
      g.beginPath(); g.moveTo(x + u, y); g.lineTo(x + u + dx, y + dy); g.lineTo(x + u + dx, y + u + dy); g.lineTo(x + u, y + u); g.closePath(); g.fill();
      g.fillStyle = c; g.fillRect(x, y, u, u);
      g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = Math.max(1, u * 0.04); g.strokeRect(x, y, u, u);
      g.fillStyle = shade(c, 1.3);
      g.beginPath(); g.ellipse(x + u / 2 + dx / 2, y + dy / 2, u * 0.26, u * 0.12, 0, 0, Math.PI * 2); g.fill();
      g.restore();
    }
  }

  /** a studded baseplate under the words */
  private plate(g: Ctx2D, y: number): void {
    const { W, H } = this, u = Math.max(8, H * 0.03);
    g.fillStyle = '#3C8D3A'; g.fillRect(0, y, W, H - y);
    g.fillStyle = '#4FA84C';
    for (let yy = y + u * 0.5; yy < H; yy += u) for (let x = u * 0.5; x < W; x += u) { g.beginPath(); g.ellipse(x, yy, u * 0.28, u * 0.14, 0, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, y, W, Math.max(2, H * 0.006));
  }
}

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16), r = (n >> 16) & 255, gg = (n >> 8) & 255, b = n & 255;
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(k > 1 ? v + (255 - v) * (k - 1) : v * k)));
  return `rgb(${f(r)},${f(gg)},${f(b)})`;
}
registerEffect(Bricks);
