// NEON CITY — a flight through a rainy night city where the lyrics are holograms. A procedural avenue of towers
// (lit windows that flicker on the beat, neon roof trims, vertical neon bars) recedes into fog under a magenta glow.
// The camera weaves down the avenue, banking into its turns, and changes altitude with the song: street level in
// choruses, mid-height in verses, above the rooftops in the bridge; it climbs before a drop and dives back to the
// street on it. Each lyric line is a holographic sign across the avenue at the camera's height, which it flies
// through as the next line begins; signs reflect in the wet street. Rain streaks past.
// Reduce motion: steady altitude changes, no dive, no banking.
import { Canvas2DEffect, type EffectContext, type EffectMeta, select, range, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { maskFill } from './common.ts';
import { type Ctx2D, clamp01, lineAt, subtitle } from '../render/textkit.ts';
import { font, sizeForCap } from '../render/sdf.ts';
import { hash01, lowerBound, sample } from '../analysis/dsp.ts';
import { type Tok, type Fit, tokens, fit, punch } from './kit2d.ts';
import { type V3, type Cam, norm, cross, basisCam, project, projectPoly, integrate, tableAt, buildUp, since, UP } from './kit3d.ts';

const HZ = 30, AVE = 7;
interface Bld { x0: number; x1: number; side: number; d: number; h: number; tone: number; trim: number; bar: number; seed: number }
interface Sign { li: number; t: number; c: V3; toks: Tok[]; f: Fit }
const PALS: Record<string, { sky0: string; sky1: string; fog: string; a: string; b: string; win: [string, string] }> = {
  Tokyo: { sky0: '#05030F', sky1: '#2A0D3A', fog: '#1C0A2C', a: '#FF2BD6', b: '#00E5FF', win: ['#FFD28A', '#7FE7FF'] },
  Amber: { sky0: '#070406', sky1: '#3A1606', fog: '#2A1206', a: '#FF7A1A', b: '#FFD24A', win: ['#FFE0A0', '#FF9A5A'] },
  Arctic: { sky0: '#02060C', sky1: '#0A2A3A', fog: '#0A1C26', a: '#6BE7FF', b: '#B6FF6B', win: ['#DDF6FF', '#9FFFE0'] },
};

export class NeonCity extends Canvas2DEffect {
  static meta: EffectMeta = {
    id: 'neoncity', name: 'Neon City', kind: '2d',
    description: 'Fly through a rainy neon city: weave down the avenue, rise over the rooftops and dive back to the street, flying through each lyric as a hologram.',
    affinity: aff(0.85, 0.5, 0.5, 0.55, 0.65, 0.75, 0.55, 0.8),
    supportsTransparent: false, ownsTitle: false,
    params: [
      select('palette', 'Palette', 'Look', 'Tokyo', ['Tokyo', 'Amber', 'Arctic']),
      range('speed', 'Speed', 'Motion', 1, 0.4, 2, 0.01, false),
      range('rain', 'Rain', 'Weather', 1, 0, 2, 0.01),
    ],
  };
  readonly meta = NeonCity.meta;
  private sTab: Float32Array = new Float32Array(1);
  private alt: Float32Array = new Float32Array(1);
  private blds: Bld[] = [];
  private signs: Sign[] = [];

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const a = this.a, ly = this.ly, reduce = this.s.reduceMotion;
    let sm = sample(a.loud, 0);
    this.sTab = integrate(a.duration, HZ, (t) => { sm += (sample(a.loud, t) - sm) * 0.05; return 10 * this.num('speed') * (0.55 + 0.8 * sm); });
    // altitude: a target per section, a climb through each build-up and a dive on the drop, smoothed
    const n = this.sTab.length; this.alt = new Float32Array(n);
    let y = 30;
    for (let k = 0; k < n; k++) {
      const t = k / HZ, lab = a.sections.find((s) => t >= s.start && t < s.end)?.label ?? 'verse';
      let target = lab === 'chorus' || lab === 'drop' ? 2.4 : lab === 'bridge' ? 78 : lab === 'outro' ? 46 : lab === 'intro' ? 34 : lab === 'breakdown' ? 22 : 9;
      if (!reduce) { const bu = buildUp(a.drops, t, 3); if (bu > 0) target = 70; if (since(a.drops, t) < 2) target = 2.4; }
      y += (target - y) * (reduce ? 0.015 : since(a.drops, t) < 2 ? 0.09 : 0.03);
      this.alt[k] = y;
    }
    // the city: blocks down both sides of the avenue, with alleys and cross streets
    const xmax = this.sAt(a.duration) + 400;
    this.blds = [];
    for (const side of [-1, 1]) {
      let x = -20, k = 0;
      while (x < xmax) {
        const r = (j: number) => hash01(this.seed + side * 977, k, j);
        const len = 8 + 9 * r(1);
        const tall = 0.5 + 0.5 * Math.sin(x * 0.011 + side * 1.7);
        this.blds.push({ x0: x, x1: x + len, side, d: 8 + 7 * r(2), h: 10 + 45 * tall * r(3) + (r(4) < 0.12 ? 40 : 0), tone: r(5), trim: r(6), bar: r(7), seed: k * 31 + side });
        x += len + (r(8) < 0.16 ? 14 : 2.5);
        k++;
      }
    }
    // a hologram per line, where the camera will be as the next line begins
    this.signs = ly.lines.map((line, li) => {
      const tp = Math.min(ly.lines[li + 1]?.start ?? line.end + 1.2, line.end + 1.2);
      const toks = tokens(ly, line, this.s, 'montserrat');
      const portrait = this.H > this.W;
      return { li, t: tp, c: this.camPos(tp), toks, f: portrait ? fit(toks, 8.6, 7.2, 4) : fit(toks, 15, 5.6, 3) };
    });
  }

  private sAt(t: number): number { return tableAt(this.sTab, HZ, t); }
  private camPos(t: number): V3 { const s = this.sAt(t); return [s, tableAt(this.alt, HZ, t), 3 * Math.sin(s * 0.018)]; }

  private camera(t: number): Cam {
    const { W, H } = this, reduce = this.s.reduceMotion;
    const p = this.camPos(t), p2 = this.camPos(t + 0.4), p0 = this.camPos(t - 0.4);
    const vz = (p2[2] - p0[2]) / 0.8, az = (p2[2] - 2 * p[2] + p0[2]) / 0.16;
    const high = clamp01((p[1] - 20) / 40);
    const f = norm([1, -0.42 * high + 0.03 + (p2[1] - p0[1]) * 0.02, vz * 0.05]);
    const r = norm(cross(f, UP)), u = cross(r, f);
    const roll = reduce ? 0 : Math.max(-0.3, Math.min(0.3, -az * 0.04 + 0.02 * this.beatPulse(t, 8)));
    return basisCam(p, f, r, u, Math.min(W, H) * 0.85, W, H, roll, 0.2);
  }

  protected draw(t: number, g: Ctx2D, mask: boolean): void {
    const { W, H } = this, P = PALS[this.str('palette')] ?? PALS.Tokyo, antic = this.s.anticipationMs / 1000;
    const cam = this.camera(t);
    if (!mask) {
      const sky = g.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, P.sky0); sky.addColorStop(0.65, P.sky1); sky.addColorStop(1, P.fog);
      g.fillStyle = sky; g.fillRect(0, 0, W, H);
      this.street(g, cam, P);
      this.buildings(g, cam, t, P);
    }
    this.holograms(g, cam, t, antic, mask, P);
    if (mask) return;
    this.rain(g, t, cam);
    subtitle(g, this.ly.lines[lineAt(this.ly, t)], t, this.s, W, H, '#fff');
  }

  private street(g: Ctx2D, cam: Cam, P: { a: string; b: string }): void {
    const x0 = cam.pos[0], far = x0 + 300;
    const q = projectPoly(cam, [[x0, 0, -AVE - 30], [far, 0, -AVE - 30], [far, 0, AVE + 30], [x0, 0, AVE + 30]]);
    if (q) { g.fillStyle = '#07060C'; g.beginPath(); q.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath(); g.fill(); }
    // dashed centre line and kerbs
    g.save(); g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 1.5;
    for (let x = Math.floor(x0 / 6) * 6; x < x0 + 160; x += 6) {
      const a = project(cam, [x, 0, 0]), b = project(cam, [x + 3, 0, 0]);
      if (a && b) { g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); }
    }
    for (const z of [-AVE, AVE]) {
      g.strokeStyle = hexA(z < 0 ? P.a : P.b, 0.35); g.beginPath(); let pen = false;
      for (let x = x0; x < x0 + 220; x += 4) { const p = project(cam, [x, 0.05, z]); if (!p) { pen = false; continue; } if (pen) g.lineTo(p.x, p.y); else { g.moveTo(p.x, p.y); pen = true; } }
      g.stroke();
    }
    g.restore();
  }

  private poly(g: Ctx2D, cam: Cam, pts: V3[], fill: string): boolean {
    const q = projectPoly(cam, pts);
    if (!q) return false;
    g.fillStyle = fill; g.beginPath(); q.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath(); g.fill();
    return true;
  }

  private buildings(g: Ctx2D, cam: Cam, t: number, P: { fog: string; a: string; b: string; win: [string, string] }): void {
    const cx = cam.pos[0], cy = cam.pos[1];
    const lo = cx - 30, hi = cx + 280;
    const vis = this.blds.filter((b) => b.x1 > lo && b.x0 < hi).sort((p, q) => (q.x0 + q.x1) - (p.x0 + p.x1));
    const bi = lowerBound(this.a.beats, t + 1e-6);
    for (const b of vis) {
      const zi = b.side * AVE, zo = b.side * (AVE + b.d);
      const dist = Math.max(1, (b.x0 + b.x1) / 2 - cx);
      const fogK = clamp01(dist / 280);
      const base = mixHex(['#0B0E1E', '#140A22', '#0A1420'][Math.floor(b.tone * 3)], P.fog, fogK);
      // the face toward the camera, the face along the avenue, the roof if we are above it
      if (cx < b.x0) this.poly(g, cam, [[b.x0, 0, zi], [b.x0, 0, zo], [b.x0, b.h, zo], [b.x0, b.h, zi]], mixHex(base, '#000000', 0.25));
      this.poly(g, cam, [[b.x0, 0, zi], [b.x1, 0, zi], [b.x1, b.h, zi], [b.x0, b.h, zi]], base);
      if (cy > b.h) this.poly(g, cam, [[b.x0, b.h, zi], [b.x1, b.h, zi], [b.x1, b.h, zo], [b.x0, b.h, zo]], mixHex(base, '#FFFFFF', 0.04));
      // windows on the avenue face, flickering on the beat (near buildings only)
      if (dist < 110) {
        const fadeW = 1 - fogK * 1.2;
        for (let y = 2.5; y < b.h - 1.5; y += 3.4) for (let x = b.x0 + 1.2; x < b.x1 - 1.2; x += 2.8) {
          const hsh = hash01(b.seed, Math.round(x * 7), Math.round(y * 3));
          let on = hsh > 0.42;
          if (hsh > 0.42 && hsh < 0.48) on = (bi + b.seed) % 2 === 0;
          if (!on) continue;
          const q = projectPoly(cam, [[x, y, zi], [x + 1.5, y, zi], [x + 1.5, y + 1.9, zi], [x, y + 1.9, zi]]);
          if (!q) continue;
          g.fillStyle = hexA(hsh > 0.8 ? P.win[1] : P.win[0], 0.55 * fadeW + 0.1); g.beginPath(); q.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath(); g.fill();
        }
      }
      // neon: a roof trim on some towers, a vertical bar on others
      g.save(); g.globalCompositeOperation = 'lighter';
      if (b.trim > 0.62) {
        const col = b.trim > 0.82 ? P.a : P.b;
        const e = [[b.x0, b.h, zi], [b.x1, b.h, zi]].map((p) => project(cam, p as V3));
        if (e[0] && e[1]) for (const [w, al] of [[6, 0.15], [2, 0.9]] as const) { g.strokeStyle = hexA(col, al * (1 - fogK)); g.lineWidth = Math.max(1, w * Math.min(2, 30 / dist)); g.beginPath(); g.moveTo(e[0].x, e[0].y); g.lineTo(e[1].x, e[1].y); g.stroke(); }
      }
      if (b.bar > 0.7 && dist < 160) {
        const x = b.x0 + 1, col = b.bar > 0.85 ? P.a : P.b;
        const top = Math.min(b.h - 2, 8 + 14 * b.bar);
        const q = projectPoly(cam, [[x, 3, zi - b.side * 0.4], [x + 0.8, 3, zi - b.side * 0.4], [x + 0.8, top, zi - b.side * 0.4], [x, top, zi - b.side * 0.4]]);
        if (q) { g.fillStyle = hexA(col, 0.75 * (1 - fogK)); g.beginPath(); q.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath(); g.fill(); }
      }
      g.restore();
    }
  }

  /** each line as a hologram across the avenue, at the camera's height when it will pass through */
  private holograms(g: Ctx2D, cam: Cam, t: number, antic: number, mask: boolean, P: { a: string; b: string }): void {
    const list = this.signs.filter((sg) => sg.c[0] - cam.pos[0] > 0.4 && sg.c[0] - cam.pos[0] < 170 && sg.toks.some((p) => t >= p.w.start - antic)).sort((p, q) => q.c[0] - p.c[0]);
    for (const sg of list) {
      const [w, h] = this.H > this.W ? [9.6, 8.4] : [16.5, 6.8], c = sg.c; // narrower, taller in portrait
      const O = project(cam, [c[0], c[1] + h / 2, c[2] - w / 2]), R = project(cam, [c[0], c[1] + h / 2, c[2] - w / 2 + 1]), D = project(cam, [c[0], c[1] + h / 2 - 1, c[2] - w / 2]);
      if (!O || !R || !D) continue;
      const dist = c[0] - cam.pos[0], al = clamp01((dist - 0.4) / 2.5) * clamp01(1.3 - dist / 170);
      g.save();
      g.globalAlpha = al;
      g.setTransform(R.x - O.x, R.y - O.y, D.x - O.x, D.y - O.y, O.x, O.y);
      if (!mask) {
        // the panel: translucent, scanlined, edged in neon, with its reflection-coloured glow
        g.fillStyle = hexA(P.b, 0.08); g.fillRect(0, 0, w, h);
        g.fillStyle = hexA(P.b, 0.08); for (let y = 0; y < h; y += 0.18) g.fillRect(0, y, w, 0.05);
        g.globalCompositeOperation = 'lighter';
        g.strokeStyle = hexA(P.a, 0.85); g.lineWidth = 0.06; g.strokeRect(0, 0, w, h);
        g.strokeStyle = hexA(P.a, 0.2); g.lineWidth = 0.25; g.strokeRect(0, 0, w, h);
        g.globalCompositeOperation = 'source-over';
      }
      const f = sg.f, y0 = h / 2 - (f.rows * f.cap * 1.18 - f.cap * 0.18) / 2;
      for (const tk of sg.toks) {
        const a0 = t - (tk.w.start - antic);
        if (a0 < 0) continue;
        const cap = f.cap * tk.scale, wd = tk.u * cap;
        const x = w / 2 - f.rowW[tk.row] / 2 + tk.x, base = y0 + tk.row * f.cap * 1.18 + f.cap;
        const k = punch(a0, this.s.reduceMotion, 0.8);
        g.save(); g.translate(x + wd / 2, base - cap / 2); g.scale(k, k); g.translate(-(x + wd / 2), -(base - cap / 2));
        g.font = font('montserrat', sizeForCap('montserrat', cap)); g.textBaseline = 'alphabetic';
        if (mask) { g.fillStyle = maskFill(a0); g.fillText(tk.text, x, base); }
        else {
          g.globalCompositeOperation = 'lighter'; g.strokeStyle = hexA(tk.hero ? P.a : P.b, 0.4); g.lineWidth = cap * 0.18; g.lineJoin = 'round'; g.strokeText(tk.text, x, base);
          g.globalCompositeOperation = 'source-over'; g.fillStyle = tk.hero ? '#FFE6FA' : '#EFFFFF'; g.fillText(tk.text, x, base);
        }
        g.restore();
      }
      g.restore();
      // its glow reflected in the wet street when we are low
      if (!mask && cam.pos[1] < 8) {
        const rp = project(cam, [c[0], -c[1], c[2]]);
        if (rp) { const r = Math.min(this.H, 6 * rp.s); const gr = g.createRadialGradient(rp.x, rp.y, 0, rp.x, rp.y, r); gr.addColorStop(0, hexA(P.b, 0.18 * al)); gr.addColorStop(1, hexA(P.b, 0)); g.fillStyle = gr; g.fillRect(rp.x - r, rp.y - r, r * 2, r * 2); }
      }
    }
  }

  private rain(g: Ctx2D, t: number, cam: Cam): void {
    const { W, H } = this, k = this.num('rain');
    if (k <= 0) return;
    g.save(); g.strokeStyle = 'rgba(200,220,255,0.22)'; g.lineWidth = 1;
    const n = Math.round(140 * k), slant = cam.sr * 0.8 + 0.15;
    g.beginPath();
    for (let i = 0; i < n; i++) {
      const x = hash01(i, 1) * W * 1.2 - W * 0.1, sp = 0.9 + hash01(i, 2) * 0.8;
      const y = ((hash01(i, 3) + t * sp * 1.6) % 1) * H * 1.2 - H * 0.1, len = H * (0.03 + 0.04 * hash01(i, 4));
      g.moveTo(x, y); g.lineTo(x - len * slant, y + len);
    }
    g.stroke(); g.restore();
  }
}

function hexA(hex: string, a: number): string { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`; }
function mixHex(a: string, b: string, k: number): string {
  const x = parseInt(a.slice(1), 16), y = parseInt(b.slice(1), 16);
  const c = (s: number) => Math.round(((x >> s) & 255) + ((((y >> s) & 255) - ((x >> s) & 255)) * k));
  return '#' + ((c(16) << 16) | (c(8) << 8) | c(0)).toString(16).padStart(6, '0');
}
registerEffect(NeonCity);
