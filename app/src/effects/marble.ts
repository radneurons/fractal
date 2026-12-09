// MARBLE — Turkish paper marbling (ebru). Strong words drop rings of ink onto the water; on downbeats a comb drags
// through and pulls the colours into feathers and swirls; the previous line dissolves into the marble while the
// current line floats sharp above it. The shader inverts every drop and comb stroke, newest first, for each pixel, so
// any frame is computed from t alone. Each section starts a fresh tray.
// Texture reads use an explicit level: with jumping or branch-dependent coordinates the automatic level is
// undefined and would make frames depend on scheduling.
// Reduce motion: combs are slower and gentler.
import type { Target } from '../render/glhost.ts';
import { type EffectMeta, select, range, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { FS_HEAD, GLSL_NOISE, hexToRgb } from '../render/gl.ts';
import { type Ctx2D } from '../render/textkit.ts';
import { drawRows, type RowLine } from './kit2d.ts';
import { LineShader } from './lineshader.ts';

const MAXE = 28;
const PALS: Record<string, string[]> = {
  Ebru: ['#1F3A93', '#C8102E', '#E3A72F', '#0E7C7B', '#5B2A86', '#F2E8D5'],
  Neon: ['#FF2E88', '#00E5FF', '#FFE600', '#7CFF4F', '#9D4DFF', '#101018'],
  Ocean: ['#023E8A', '#0096C7', '#48CAE4', '#F4A261', '#E76F51', '#EDF6F9'],
};
const FS = FS_HEAD + GLSL_NOISE + `
uniform sampler2D uTex; uniform vec2 uRes; uniform float uT, uN, uR;
uniform float uE[${MAXE * 4}];
uniform vec3 uC0, uC1, uC2, uC3, uC4, uPaper;
vec3 pal(float k){ k = mod(k, 5.0); return k < 0.5 ? uC0 : k < 1.5 ? uC1 : k < 2.5 ? uC2 : k < 3.5 ? uC3 : uC4; }
void main(){
  vec2 p = vUv * uRes;
  vec3 col = uPaper * (0.94 + 0.06 * fbm3(p * 0.004));
  bool hit = false;
  for (int i = ${MAXE - 1}; i >= 0; i--) {
    if (float(i) >= uN) continue;
    float kind = uE[i*4], te = uE[i*4+1];
    float age = uT - te;
    if (age < 0.0) continue;
    if (kind < 9.5) {                                   // an ink drop: everything older is pushed outward
      vec2 c = vec2(uE[i*4+2], uE[i*4+3]);
      float r = uR * (0.6 + 0.8 * hash11(te * 13.1)) * smoothstep(0.0, 0.35, age);
      vec2 d = p - c; float L2 = max(dot(d, d), 1e-3);
      if (L2 < r * r) { col = pal(kind); hit = true; break; }
      p = c + d * sqrt(max(0.0, 1.0 - r * r / L2));
    } else {                                            // a comb stroke: a shear that falls off away from each tine
      float sp = uE[i*4+2], A = uE[i*4+3] * smoothstep(0.0, 0.7, age);
      if (kind < 10.5) { float dy = abs(fract(p.y / sp + 0.5) - 0.5) * sp; p.x -= A * exp(-dy / (sp * 0.18)); }
      else { float dx = abs(fract(p.x / sp + 0.5) - 0.5) * sp; p.y -= A * exp(-dx / (sp * 0.18)); }
    }
  }
  // the previous line, written in the water, is carried by the same strokes (green channel of the text layer)
  vec2 q = p / uRes;
  if (!hit && q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) { float prev = textureLod(uTex, q, 0.0).g; col = mix(col, vec3(0.08, 0.07, 0.1), prev * 0.85); }
  // the current line floats sharp on top with a soft paper halo
  vec4 tx = texture(uTex, vUv);
  float cur = tx.r, halo = textureLod(uTex, vUv, 3.0).r;
  col = mix(col, uPaper, clamp(halo * 1.6, 0.0, 0.75));
  col = mix(col, vec3(0.06, 0.05, 0.08), cur);
  o = vec4(col, 1.0);
}`;

interface Ev { kind: number; t: number; a: number; b: number }

export class Marble extends LineShader {
  static meta: EffectMeta = {
    id: 'marble', name: 'Marble', kind: 'gl',
    description: 'Turkish paper marbling: words drop rings of ink on water, combs drag them into feathers on the downbeat, old lines dissolve into the swirl.',
    affinity: aff(0.45, 0.8, 0.6, 0.5, 0.75, 0.5, 0.7, 0.4),
    supportsTransparent: false, ownsTitle: false,
    params: [
      select('palette', 'Palette', 'Look', 'Ebru', ['Ebru', 'Neon', 'Ocean']),
      range('drop', 'Drop size', 'Ink', 1, 0.4, 2, 0.01, false),
      range('comb', 'Comb strength', 'Ink', 1, 0, 2, 0.01, false),
    ],
  };
  readonly meta = Marble.meta;
  private events: Ev[] = [];
  protected box: [number, number, number] = [0.8, 0.42, 3];

  protected setup(): void {
    const { W, H } = this, a = this.a, ly = this.ly, antic = this.antic;
    const ev: Ev[] = [];
    // drops on strong words (at most one per 0.6 s), near where the word sits
    let last = -9;
    this.lines.forEach((L) => L.toks.forEach((p, i) => {
      const land = p.w.start - antic;
      if ((!p.hero && i !== 0) || land - last < 0.6) return;
      last = land;
      ev.push({ kind: ev.length % 5, t: land, a: W * (0.12 + 0.76 * this.h(L.seed, i, 1)), b: H * (0.12 + 0.76 * this.h(L.seed, i, 2)) });
    }));
    // a comb on every second downbeat, alternating direction
    const reduce = this.s.reduceMotion;
    a.downbeats.forEach((d, k) => {
      if (k % 2) return;
      const vert = (k / 2) % 2 === 1;
      ev.push({ kind: vert ? 11 : 10, t: d, a: H * (0.09 + 0.08 * this.h(k, 3)), b: H * (0.05 + 0.08 * this.h(k, 4)) * this.num('comb') * (reduce ? 0.4 : 1) * (this.h(k, 5) < 0.5 ? -1 : 1) });
    });
    this.events = ev.sort((x, y) => x.t - y.t);
    void ly;
  }

  protected wordColour(): string { return '#ff0000'; }
  /** the previous line in the green channel, for the shader to marble */
  protected paintExtra(t: number, g: Ctx2D, L: RowLine | null): void {
    if (!L || L.li === 0) return;
    const P = this.lines[L.li - 1];
    g.save(); g.globalCompositeOperation = 'lighter';
    drawRows(g, P, Math.max(t, P.end + 5), this.antic, false, this.W / 2, this.H * this.cyK, { reduce: true, key: this.key, colour: () => '#00ff00' });
    g.restore();
  }

  protected shade(t: number, target: Target, text: WebGLTexture): void {
    // events of the current section only (a fresh tray), the latest MAXE
    const sec = this.a.sections.find((s) => t >= s.start && t < s.end);
    const t0 = sec ? sec.start - 0.5 : 0;
    const list = this.events.filter((e) => e.t >= t0 && e.t <= t).slice(-MAXE);
    const E = new Float32Array(MAXE * 4);
    list.forEach((e, i) => { E[i * 4] = e.kind; E[i * 4 + 1] = e.t; E[i * 4 + 2] = e.a; E[i * 4 + 3] = e.b; });
    const pal = (PALS[this.str('palette')] ?? PALS.Ebru).map(hexToRgb);
    this.scope.pass(this.scope.program(FS), target, {
      uTex: text, uRes: [this.W, this.H], uT: t, uN: list.length, uR: this.H * 0.16 * this.num('drop'), uE: E,
      uC0: pal[0], uC1: pal[1], uC2: pal[2], uC3: pal[3], uC4: pal[4], uPaper: pal[5],
    });
  }
}
registerEffect(Marble);
