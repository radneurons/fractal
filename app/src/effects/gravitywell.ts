// GRAVITY WELL — words in orbit around a black hole. The scene is drawn in two layers — things in front of the hole
// and things behind it — and the shader bends everything behind with a point-lens (the Einstein ring: far words,
// stars and the back of the accretion disk arch over the hole), draws the hot, Doppler-brightened disk analytically,
// and lays the front layer on top. The current line sits on an arc in front of the hole, facing the camera; sung
// lines are released into slower orbits that carry them round the back, where they are lensed. The camera circles,
// spiralling closer and faster in choruses; a drop is a flash that flings every word outward before they gather again.
// Reduce motion: slow orbits, no flash or fling.
import { GLEffect, type EffectContext, type EffectMeta, select, range, aff } from './types.ts';
import type { Target } from '../render/glhost.ts';
import { FS_HEAD, GLSL_NOISE, hexToRgb } from '../render/gl.ts';
import { FS_MASK_BLIT, maskFill } from './common.ts';
import { registerEffect } from './registry.ts';
import { type Ctx2D, clamp01, easeOutCubic, lineAt, subtitle } from '../render/textkit.ts';
import { font, sizeForCap } from '../render/sdf.ts';
import { sample } from '../analysis/dsp.ts';
import { type Tok, tokens, punch } from './kit2d.ts';
import { type V3, type Cam, lookAt, project, since } from './kit3d.ts';

const PALS: Record<string, { disk: [string, string]; word: string; hero: string }> = {
  Interstellar: { disk: ['#FFE6B0', '#FF7A1A'], word: '#FFFFFF', hero: '#FFC46B' },
  Violet: { disk: ['#E9D6FF', '#8A3CFF'], word: '#FFFFFF', hero: '#C79BFF' },
  Ice: { disk: ['#E6FBFF', '#2E9BFF'], word: '#FFFFFF', hero: '#8FE3FF' },
};
const FS = FS_HEAD + GLSL_NOISE + `
uniform sampler2D uBack, uFront; uniform vec2 uRes, uC;
uniform float uT, uE, uRh, uDisk, uSinI, uFlash, uSpin;
uniform vec3 uD0, uD1;
// the accretion disk at a source-plane point q (pixels from the hole): an ellipse ring, hotter inside, brighter on the approaching side
vec4 disk(vec2 q){
  float rho = length(vec2(q.x, q.y / max(uSinI, 0.08)));
  float rin = uDisk * 0.42, rout = uDisk;
  if (rho < rin || rho > rout) return vec4(0.0);
  float k = (rho - rin) / (rout - rin);
  float ang = atan(q.y / max(uSinI, 0.08), q.x);
  float swirl = 0.55 + 0.45 * fbm(vec2(ang * 3.0 - uT * uSpin * 1.5, k * 6.0));
  float dop = 1.0 + 0.65 * (-q.x / max(rho, 1.0));
  vec3 c = mix(uD0, uD1, k) * swirl * dop;
  float a = smoothstep(0.0, 0.12, k) * smoothstep(1.0, 0.7, k);
  return vec4(c * a * 1.4, a);
}
void main(){
  vec2 p = vUv * uRes;
  vec2 th = p - uC;
  float r2 = max(dot(th, th), 1.0);
  vec2 beta = th - th * (uE * uE / r2);              // point-lens mapping back to the source plane
  vec3 col = vec3(0.0);
  // stars, seen through the lens
  vec2 sp = (uC + beta) * 0.6;
  vec2 cell = floor(sp / 3.0);
  float st = hash21(cell);
  col += vec3(0.85, 0.9, 1.0) * step(0.9965, st) * (0.6 + 0.4 * sin(uT * 2.0 + st * 50.0));
  col += vec3(0.05, 0.04, 0.09) * fbm3(sp * 0.004);
  // the back layer, lensed
  vec2 bu = (uC + beta) / uRes;
  if (bu.x > 0.0 && bu.x < 1.0 && bu.y > 0.0 && bu.y < 1.0) { vec4 b = textureLod(uBack, bu, 0.0); col = col * (1.0 - b.a) + b.rgb; }
  // the far half of the disk is lensed up and over the hole
  vec4 dk = disk(beta);
  if (beta.y > 0.0) col = col * (1.0 - dk.a) + dk.rgb;
  // the photon ring and the event horizon
  float r = sqrt(r2);
  col += uD0 * exp(-abs(r - uE) / 2.0) * 0.6;
  if (r < uRh) col = vec3(0.0);
  // the near half of the disk passes in front of the hole, unlensed
  vec4 dn = disk(th);
  if (th.y <= 0.0) col = col * (1.0 - dn.a) + dn.rgb;
  // the front layer
  vec4 f = texture(uFront, vUv);
  col = col * (1.0 - f.a) + f.rgb;
  col += uD0 * uFlash * exp(-r / (uE * 3.0));
  o = vec4(col, 1.0);
}`;

interface Orb { tok: Tok; li: number; k: number; n: number; land: number; release: number; r: number; incl: number; spd: number; ax: number; ay: number }

export class GravityWell extends GLEffect {
  static meta: EffectMeta = {
    id: 'gravitywell', name: 'Gravity Well', kind: 'gl',
    description: 'Words orbit a black hole: the current line faces you in front, sung lines swing round the back and are bent by gravitational lensing; a drop flings everything outward.',
    affinity: aff(0.55, 0.85, 0.55, 0.45, 0.8, 0.8, 0.45, 0.45),
    supportsTransparent: false, ownsTitle: false,
    params: [
      select('palette', 'Palette', 'Look', 'Interstellar', ['Interstellar', 'Violet', 'Ice']),
      range('lens', 'Lensing', 'Space', 1, 0.3, 2, 0.01),
    ],
  };
  readonly meta = GravityWell.meta;
  private orbs: Orb[] = [];
  private camAz: Float32Array = new Float32Array(1);

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const a = this.a, ly = this.ly, antic = this.s.anticipationMs / 1000;
    // camera azimuth: a slow circle that speeds up in choruses
    const hz = 30, n = Math.ceil(a.duration * hz) + 3;
    this.camAz = new Float32Array(n);
    for (let k = 1; k < n; k++) {
      const t = k / hz, lab = a.sections.find((s) => t >= s.start && t < s.end)?.label;
      this.camAz[k] = this.camAz[k - 1] + ((lab === 'chorus' || lab === 'drop' ? 0.22 : 0.08) * (this.s.reduceMotion ? 0.4 : 1)) / hz;
    }
    this.orbs = [];
    ly.lines.forEach((line, li) => {
      const toks = tokens(ly, line, this.s, 'montserrat');
      const next = ly.lines[li + 1];
      // lay the line out along the arc by real word widths (world units), wrapping into rows
      const CAP = 0.62, GAP = 0.32, MAXW = 8.5;
      const rows: { k: number; x: number; w: number }[][] = [[]];
      let x = 0;
      toks.forEach((tok, k) => { const w = tok.u * CAP; if (x > 0 && x + w > MAXW) { rows.push([]); x = 0; } rows[rows.length - 1].push({ k, x, w }); x += w + GAP; });
      const ax: number[] = [], ay: number[] = [];
      rows.forEach((row, ri) => { const rw = row.length ? row[row.length - 1].x + row[row.length - 1].w : 0; for (const c of row) { ax[c.k] = c.x + c.w / 2 - rw / 2; ay[c.k] = (rows.length - 1) * 0.55 - ri * 1.1 + 0.4; } });
      toks.forEach((tok, k) => this.orbs.push({ ax: ax[k], ay: ay[k],
        tok, li, k, n: toks.length, land: tok.w.start - antic, release: Math.min(next ? next.start - antic : line.end + 1, line.end + 1.2),
        r: 10 + 6 * this.h(li, k, 1), incl: (this.h(li, k, 2) - 0.5) * 0.9, spd: 0.25 + 0.25 * this.h(li, k, 3),
      }));
    });
  }

  private h(a: number, b: number, c: number): number { const x = Math.sin(a * 127.1 + b * 311.7 + c * 74.7 + this.seed) * 43758.5453; return x - Math.floor(x); }
  private az(t: number): number { const hz = 30, k = Math.max(0, Math.min(this.camAz.length - 1.001, t * hz)), i = Math.floor(k); return this.camAz[i] + (this.camAz[i + 1] - this.camAz[i]) * (k - i); }

  private camera(t: number): Cam {
    const { W, H } = this, a = this.a;
    const lab = a.sections.find((s) => t >= s.start && t < s.end)?.label ?? 'verse';
    const close = lab === 'chorus' || lab === 'drop';
    const dist = (close ? 18 : 22) + 1.5 * Math.sin(t * 0.17);
    const el = lab === 'bridge' ? 0.42 : close ? 0.16 : 0.24;
    const az = this.az(t);
    const pos: V3 = [Math.cos(az) * Math.cos(el) * dist, Math.sin(el) * dist, Math.sin(az) * Math.cos(el) * dist];
    return lookAt(pos, [0, 0, 0], Math.min(W, H) * 1.1, W, H, 0.04 * Math.sin(t * 0.21));
  }

  /** where a word is at t: arriving from the camera into its slot on the arc, then released into a slower orbit */
  private place(o: Orb, t: number, cam: Cam): V3 | null {
    if (t < o.land - 0.05) return null;
    const az = this.az(t), front = az;               // the side the camera is on
    const R = 8.5, th = front - o.ax / R, y = o.ay;  // seen from the camera, increasing angle runs leftward
    const slot: V3 = [Math.cos(th) * R, y, Math.sin(th) * R];
    if (t < o.release) {
      const u = this.s.reduceMotion ? 1 : easeOutCubic((t - o.land) / 0.35);
      const from: V3 = [cam.pos[0] * 0.5, cam.pos[1] * 0.5 + 1, cam.pos[2] * 0.5];
      return [from[0] + (slot[0] - from[0]) * u, from[1] + (slot[1] - from[1]) * u, from[2] + (slot[2] - from[2]) * u];
    }
    // released: an orbit slower than the camera, so the word falls behind and swings round the back of the hole
    const dt = t - o.release;
    if (dt > 8) return null;
    const thr = this.az(o.release) + (th - front) + (o.spd - 0.1) * dt * 0.6 + dt * 0.05;
    const grow = easeOutCubic(Math.min(1, dt / 0.8));
    let r = R + (o.r - R) * grow;
    const sd = since(this.a.drops, t);
    if (!this.s.reduceMotion && sd < 2.5) r *= 1 + 1.6 * Math.exp(-sd / 0.5);
    const yy = y * (1 - grow) + Math.sin(thr * 1.3 + o.incl) * o.incl * r * grow;
    return [Math.cos(thr) * r, yy, Math.sin(thr) * r];
  }

  protected drawGL(t: number, target: Target, mask: boolean): void {
    const { W, H } = this, P = PALS[this.str('palette')] ?? PALS.Interstellar;
    const cam = this.camera(t), dist = Math.hypot(...cam.pos);
    const back = this.layer('back'), front = this.layer('front');
    for (const L of [back, front]) { L.g.setTransform(1, 0, 0, 1, 0, 0); if (mask) { L.g.fillStyle = '#000'; L.g.fillRect(0, 0, W, H); } else L.g.clearRect(0, 0, W, H); }
    const li = lineAt(this.ly, t + this.s.anticipationMs / 1000 + 0.05);
    // words, far to near, into the layer they belong to
    const items: { o: Orb; p: NonNullable<ReturnType<typeof project>> }[] = [];
    for (const o of this.orbs) {
      if (o.li < li - 1 || o.li > li) continue;
      const w = this.place(o, t, cam);
      if (!w) continue;
      const p = project(cam, w);
      if (p) items.push({ o, p });
    }
    items.sort((a, b) => b.p.z - a.p.z);
    for (const { o, p } of items) {
      const behind = p.z > dist;
      const g = (behind && !mask ? back : front).g;
      const age = t - o.land, cur = t < o.release;
      const fade = cur ? 1 : clamp01(1 - (t - o.release) / 8) * 0.4;
      const cap = 0.62 * p.s * (cur ? 1 : 0.7);
      if (cap < 2) continue;
      const k = punch(age, this.s.reduceMotion, 1.2);
      g.save(); g.translate(p.x, p.y); g.scale(k, k); g.globalAlpha = fade;
      g.font = font('montserrat', sizeForCap('montserrat', cap)); g.textAlign = 'center'; g.textBaseline = 'middle';
      if (mask) { g.fillStyle = maskFill(age); g.fillText(o.tok.text, 0, 0); }
      else {
        g.lineJoin = 'round'; g.lineWidth = cap * 0.14; g.strokeStyle = 'rgba(0,0,0,0.6)'; g.strokeText(o.tok.text, 0, 0);
        g.fillStyle = o.tok.hero ? P.hero : P.word; g.fillText(o.tok.text, 0, 0);
      }
      g.restore();
    }
    if (!mask) subtitle(front.g, this.ly.lines[lineAt(this.ly, t)], t, this.s, W, H, '#fff');
    const ftex = this.scope.upload('front', front.c as HTMLCanvasElement, {});
    if (mask) { this.scope.pass(this.scope.program(FS_MASK_BLIT), target, { uTex: ftex }); return; }
    const btex = this.scope.upload('back', back.c as HTMLCanvasElement, {});
    const c = project(cam, [0, 0, 0])!;
    const px = cam.F / dist;                         // pixels per unit at the hole
    const sd = since(this.a.drops, t);
    const el = Math.asin(Math.max(-1, Math.min(1, cam.pos[1] / dist)));
    this.scope.pass(this.scope.program(FS), target, {
      uBack: btex, uFront: ftex, uRes: [W, H], uC: [c.x, H - c.y], uT: t,
      uE: 2.1 * px * this.num('lens'), uRh: 1.35 * px, uDisk: 5.2 * px, uSinI: Math.max(0.08, Math.sin(el)),
      uSpin: this.s.reduceMotion ? 0.3 : 1 + sample(this.a.loud, t),
      uFlash: this.s.reduceMotion ? 0 : 0.9 * Math.exp(-sd / 0.25) * this.flash(t),
      uD0: hexToRgb(P.disk[0]), uD1: hexToRgb(P.disk[1]),
    });
  }
}
registerEffect(GravityWell);
