// WORMHOLE — a first-person flight down a twisting tunnel whose walls carry the lyrics. The shader works out, for every
// pixel, where its ray meets the tunnel wall (how far ahead, at what angle around) and reads an unrolled wall texture
// redrawn each frame: panel seams, rushing light rings, and the current line repeated in a ring around the portal
// ahead. The line you are about to burst through floats in the middle and grows as you approach it; you fly through
// as the next line begins. The tunnel swerves and twists, its walls flare on the bass, it narrows through a build-up,
// and on a drop it jumps to warp speed (depth smear, colour split, a whip-roll) before opening out again.
// Reduce motion: no warp, whip-roll or narrowing; gentle twist.
import { GLEffect, type EffectContext, type EffectMeta, select, range, aff } from './types.ts';
import type { Target } from '../render/glhost.ts';
import { FS_HEAD, GLSL_NOISE, hexToRgb } from '../render/gl.ts';
import { FS_MASK_BLIT } from './common.ts';
import { registerEffect } from './registry.ts';
import { type Ctx2D, clamp01, easeOutCubic, lineAt, subtitle } from '../render/textkit.ts';
import { font, sizeForCap } from '../render/sdf.ts';
import { sample } from '../analysis/dsp.ts';
import { type RowLine, buildLines, drawRows } from './kit2d.ts';
import { integrate, tableAt, buildUp, since } from './kit3d.ts';

const AW = 2048, AH = 1024;   // wall atlas: x = angle around the tunnel, y = depth ahead (compressed)
const DEPTH = 70, KZ = 14;     // atlas reach and depth compression: v = (1 - e^(-z/KZ)) / (1 - e^(-DEPTH/KZ))
const HZ = 60;
const PALS: Record<string, [string, string, string]> = {
  Plasma: ['#00E5FF', '#FF2BD6', '#0A0618'],
  Solar: ['#FFB000', '#FF3D2E', '#120604'],
  Toxic: ['#7CFF4F', '#00B3FF', '#03100A'],
};

const FS = FS_HEAD + GLSL_NOISE + `
uniform sampler2D uWall, uFront; uniform vec2 uRes;
uniform float uT, uR, uF, uRoll, uS, uWarp, uTwist, uBend, uBass, uBeat;
uniform vec3 uA, uB, uBg;
const float KZ = ${KZ.toFixed(1)}, DEPTH = ${DEPTH.toFixed(1)};
vec3 wallAt(vec2 d, float zmul){
  float rxy = max(length(d), 1e-4);
  float z = uR / rxy * zmul;
  // the tunnel's centre line drifts with depth: one correction step bends the hit point
  vec2 off = uBend * vec2(sin((uS + z) * 0.07) - sin(uS * 0.07), cos((uS + z) * 0.05) - cos(uS * 0.05));
  vec2 q = d * z - off;
  z *= uR / max(length(q), 1e-3);
  float ang = atan(q.y, q.x) + uTwist * z;
  float u = fract(-ang / 6.28318 + 0.25);  // increasing atlas x runs clockwise, so wall text reads forwards
  float v = (1.0 - exp(-z / KZ)) / (1.0 - exp(-DEPTH / KZ));
  if (v >= 1.0) return uBg;
  vec3 w = textureLod(uWall, vec2(u, 1.0 - v), 0.0).rgb;
  // light rings rushing past, brighter on the beat; the walls flare with the bass
  float ring = smoothstep(0.86, 1.0, fract((uS + z) / 6.0));
  w += mix(uA, uB, 0.5 + 0.5 * sin(z * 0.08 + uT)) * ring * (0.35 + 0.8 * uBeat);
  w *= 0.75 + 0.6 * uBass;
  return mix(uBg, w, exp(-z / 34.0));
}
void main(){
  vec2 p = vUv * uRes - 0.5 * uRes;
  p = rot(uRoll) * p;
  vec2 d = p / uF;
  vec3 col;
  if (uWarp > 0.02) {
    // warp: smear along depth and split the colours
    col = vec3(0.0);
    for (int i = 0; i < 6; i++) {
      float k = 1.0 + float(i) * 0.09 * uWarp;
      col.r += wallAt(d * (1.0 + 0.02 * uWarp), k).r;
      col.g += wallAt(d, k).g;
      col.b += wallAt(d * (1.0 - 0.02 * uWarp), k).b;
    }
    col /= 6.0;
  } else col = wallAt(d, 1.0);
  // the light at the end of the tunnel
  float c = length(d);
  col += mix(uA, uB, 0.5) * exp(-c * 9.0) * (0.6 + 0.6 * uBass);
  // the lyric in front
  vec4 f = texture(uFront, vUv);
  col = col * (1.0 - f.a) + f.rgb;
  o = vec4(col, 1.0);
}`;

export class Wormhole extends GLEffect {
  static meta: EffectMeta = {
    id: 'wormhole', name: 'Wormhole', kind: 'gl',
    description: 'First-person flight down a twisting tunnel whose walls carry the lyrics; burst through each line as the next begins, narrow on build-ups and jump to warp on drops.',
    affinity: aff(0.95, 0.35, 0.45, 0.55, 0.65, 0.7, 0.5, 0.9),
    supportsTransparent: false, ownsTitle: false,
    params: [
      select('palette', 'Palette', 'Look', 'Plasma', ['Plasma', 'Solar', 'Toxic']),
      range('speed', 'Speed', 'Motion', 1, 0.4, 2, 0.01, false),
      range('twist', 'Twist', 'Motion', 1, 0, 2, 0.01),
    ],
  };
  readonly meta = Wormhole.meta;
  private sTab: Float32Array = new Float32Array(1);
  private lines: RowLine[] = [];
  private portals: number[] = [];

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const a = this.a, ly = this.ly, reduce = this.s.reduceMotion;
    const drops = a.drops;
    // speed: surges with loudness, slows a little through a build-up, jumps after a drop
    let sm = sample(a.loud, 0);
    this.sTab = integrate(a.duration, HZ, (t) => {
      sm += (sample(a.loud, t) - sm) * 0.03;
      const warp = reduce ? 0 : 3 * Math.exp(-since(drops, t) / 0.7);
      return 6 * this.num('speed') * (0.55 + 0.9 * sm) * (1 - 0.4 * (reduce ? 0 : buildUp(drops, t))) * (1 + warp);
    });
    this.lines = buildLines(ly, this.s, a.sections, (li) => ly.lines[li].section, 'montserrat', 1000, 460, 3, this.seed);
    // you pass through line i's portal as line i+1 begins
    this.portals = ly.lines.map((line, i) => this.sAt(Math.min(ly.lines[i + 1]?.start ?? line.end + 1, line.end + 1.5)));
  }

  private sAt(t: number): number { return tableAt(this.sTab, HZ, t); }
  private R(t: number): number { return 2.4 * (1 - (this.s.reduceMotion ? 0 : 0.35 * buildUp(this.a.drops, t))); }

  protected drawGL(t: number, target: Target, mask: boolean): void {
    const { W, H } = this, ly = this.ly, antic = this.s.anticipationMs / 1000, reduce = this.s.reduceMotion;
    const P = PALS[this.str('palette')] ?? PALS.Plasma;
    const li = lineAt(ly, t + antic + 0.05);
    const L = li >= 0 ? this.lines[li] : null;
    const sCam = this.sAt(t), R = this.R(t), F = Math.min(W, H) * 0.9;
    // the front layer: the current line at its portal, sized by distance but never too small to read
    const front = this.layer('front');
    const fg = front.g;
    if (mask) { fg.fillStyle = '#000'; fg.fillRect(0, 0, W, H); } else fg.clearRect(0, 0, W, H);
    if (L) {
      const zp = Math.max(0.05, this.portals[L.li] - sCam);
      const wpx = Math.max(Math.min(W, H * 1.3) * 0.62, Math.min(W * 3, (F * 1.7 * R) / zp));
      const al = clamp01((zp - 0.5) / 1.6);
      if (al > 0.01) {
        fg.save(); fg.globalAlpha = al; fg.translate(W / 2, H / 2); fg.rotate(-this.roll(t)); fg.scale(wpx / 1000, wpx / 1000);
        const [A] = P;
        drawRows(fg, L, t, antic, mask, 0, 0, { reduce, key: 'montserrat', colour: (p) => (p.hero ? A : '#FFFFFF'), stroke: () => (mask ? undefined : 'rgba(0,0,0,0.55)'), sw: 0.12 });
        fg.restore();
      }
    }
    if (!mask) subtitle(fg, ly.lines[lineAt(ly, t)], t, this.s, W, H, '#fff');
    const ftex = this.scope.upload('front', front.c as HTMLCanvasElement, {});
    if (mask) { this.scope.pass(this.scope.program(FS_MASK_BLIT), target, { uTex: ftex }); return; }
    // the wall atlas for the stretch of tunnel ahead
    const wall = this.layer('wall', AW, AH), g = wall.g;
    this.paintWall(g, t, sCam, R, P, L);
    const wtex = this.scope.upload('wall', wall.c as HTMLCanvasElement, {});
    const sd = since(this.a.drops, t);
    this.scope.pass(this.scope.program(FS), target, {
      uWall: wtex, uFront: ftex, uRes: [W, H], uT: t, uR: R, uF: F, uRoll: this.roll(t), uS: sCam,
      uWarp: reduce ? 0 : Math.exp(-sd / 0.6), uTwist: (reduce ? 0.004 : 0.012 * Math.sin(t * 0.13)) * this.num('twist'),
      uBend: reduce ? 0.6 : 1.4, uBass: sample(this.a.bands.bass, t) * this.react, uBeat: this.beatPulse(t, 8) * this.react,
      uA: hexToRgb(P[0]), uB: hexToRgb(P[1]), uBg: hexToRgb(P[2]),
    });
  }

  /** a slow roll, a kick on downbeats and a full whip-roll on drops */
  private roll(t: number): number {
    if (this.s.reduceMotion) return 0.1 * Math.sin(t * 0.2);
    const sd = since(this.a.drops, t), db = since(this.a.downbeats, t);
    return 0.35 * Math.sin(t * 0.27) + 0.06 * Math.exp(-db / 0.2) + (sd < 1.2 ? Math.PI * 2 * easeOutCubic(sd / 1.2) : 0) * this.num('twist');
  }

  /** the unrolled wall: panels and seams, and the current and next lines repeated in a ring at their portals */
  private paintWall(g: Ctx2D, t: number, sCam: number, R: number, P: [string, string, string], L: RowLine | null): void {
    const yOf = (z: number) => ((1 - Math.exp(-z / KZ)) / (1 - Math.exp(-DEPTH / KZ))) * AH;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = mixHex(P[2], '#000000', 0.2); g.fillRect(0, 0, AW, AH);
    // panels: alternate shades between seams, seams in the accent colour
    const panels = 16;
    for (let k = 0; k < panels; k++) { g.fillStyle = k % 2 ? 'rgba(255,255,255,0.035)' : 'rgba(255,255,255,0.0)'; g.fillRect((k * AW) / panels, 0, AW / panels, AH); }
    g.fillStyle = hexA(P[0], 0.35);
    for (let k = 0; k < panels; k++) g.fillRect((k * AW) / panels - 1.5, 0, 3, AH);
    // ring seams every 3 units
    const first = Math.ceil(sCam / 3) * 3;
    for (let s = first; s < sCam + DEPTH; s += 3) { const y = yOf(s - sCam); g.fillStyle = hexA(P[1], 0.22); g.fillRect(0, y - 1, AW, 2); }
    // the lyric rings at the portals of the current and next line
    const ly = this.ly, antic = this.s.anticipationMs / 1000;
    for (const li of L ? [L.li] : []) {
      const zp = this.portals[li] - sCam;
      if (zp < -2 || zp > DEPTH) continue;
      const line = this.lines[li];
      const text = line.toks.filter((p) => t >= p.w.start - antic).map((p) => p.text).join(' ');
      // a glowing band where the portal is, then the words around the wall just before it
      const yb = yOf(Math.max(0.01, zp));
      g.fillStyle = hexA(P[0], 0.9); g.fillRect(0, yb - 3, AW, 6);
      if (!text) continue;
      const z0 = Math.max(0.05, zp - 2.2), z1 = Math.max(0.1, zp - 0.4);
      const y0 = yOf(z0), y1 = yOf(z1), hpx = Math.max(2, y1 - y0);
      const circ = 2 * Math.PI * R, pxPerUnit = AW / circ, capPx = 0.9 * pxPerUnit;
      g.save();
      g.font = font('montserrat', sizeForCap('montserrat', capPx)); g.textBaseline = 'alphabetic';
      const tw = g.measureText(text + '   ').width;
      g.translate(0, y1); g.scale(1, hpx / capPx);
      g.fillStyle = hexA(P[1], 0.95);
      for (let x = -((sCam * 3) % tw); x < AW; x += tw) g.fillText(text + '   ', x, 0);
      g.restore();
      void ly;
    }
  }
}

function hexA(hex: string, a: number): string { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; }
function mixHex(a: string, b: string, k: number): string {
  const x = parseInt(a.slice(1), 16), y = parseInt(b.slice(1), 16);
  const c = (s: number) => Math.round(((x >> s) & 255) + ((((y >> s) & 255) - ((x >> s) & 255)) * k));
  return '#' + ((c(16) << 16) | (c(8) << 8) | c(0)).toString(16).padStart(6, '0');
}
registerEffect(Wormhole);
