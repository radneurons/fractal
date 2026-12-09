// SCORCH — every word burns into the surface. A ragged burn front sweeps through the letters with a glowing ember
// edge; the letters smoulder orange while they are sung and cool to charcoal afterwards; smoke curls up from them,
// sparks rise, and a scorch halo darkens the wood (or parchment) around each word. The text layer carries each word's
// burn progress in red and its heat in green.
// Reduce motion: no smoke drift or sparks; the burn front is quicker.
import type { Target } from '../render/glhost.ts';
import { type EffectMeta, select, range, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { FS_HEAD, GLSL_NOISE } from '../render/gl.ts';
import { clamp01 } from '../render/textkit.ts';
import type { Tok } from './kit2d.ts';
import { LineShader } from './lineshader.ts';

const FS = FS_HEAD + GLSL_NOISE + `
uniform sampler2D uTex; uniform vec2 uRes; uniform float uT, uMove, uSurface, uSmoke;
vec3 wood(vec2 p){
  float grain = fbm(vec2(p.x * 0.004, p.y * 0.045)) ;
  float rings = 0.5 + 0.5 * sin((p.y * 0.03 + grain * 9.0));
  vec3 c = mix(vec3(0.52, 0.34, 0.18), vec3(0.72, 0.52, 0.3), rings * 0.6 + grain * 0.4);
  c *= 0.9 + 0.1 * sin(p.y * 0.9 + grain * 40.0);  // fine grain lines
  return c * (0.85 + 0.15 * fbm3(p * 0.02));
}
vec3 parchment(vec2 p){ float n = fbm(p * 0.006); return mix(vec3(0.86, 0.78, 0.6), vec3(0.72, 0.6, 0.42), n) * (0.9 + 0.1 * fbm3(p * 0.05)); }
vec3 ember(float h){ return mix(vec3(0.5, 0.05, 0.0), mix(vec3(1.0, 0.45, 0.05), vec3(1.0, 0.92, 0.6), smoothstep(0.6, 1.0, h)), smoothstep(0.2, 0.7, h)); }
void main(){
  vec2 uv = vUv, p = uv * uRes;
  vec3 col = uSurface < 0.5 ? wood(p) : parchment(p);
  vec4 tx = texture(uTex, uv);
  float a = tx.a, prog = tx.r / max(a, 1e-3), heat = tx.g / max(a, 1e-3); // the text layer is premultiplied
  // the scorch halo around the words
  float halo = textureLod(uTex, uv, 3.0).a * 0.8 + textureLod(uTex, uv, 4.5).a * 0.6;
  col *= 1.0 - clamp(halo, 0.0, 1.0) * 0.55;
  // the burn front: a noisy threshold sweeping through each letter as its progress rises
  float n = fbm(p * 0.03) * 0.8 + 0.1;
  float burnt = smoothstep(n - 0.04, n + 0.02, prog);
  float front = smoothstep(0.12, 0.0, abs(prog - n)) * step(prog, 0.999);
  vec3 charC = vec3(0.04, 0.03, 0.025) + 0.05 * fbm3(p * 0.08);
  float glow = heat * (0.55 + 0.45 * fbm(p * 0.05 + vec2(0.0, -uT * 1.5 * uMove)));
  vec3 letter = mix(charC, ember(glow), clamp(glow * 1.15, 0.0, 1.0));
  col = mix(col, letter, a * burnt);
  col += ember(1.0) * front * a * 1.4;
  // heat bloom
  col += vec3(1.0, 0.4, 0.05) * textureLod(uTex, uv, 3.5).g * 0.35;
  // smoke curling upward from the letters
  vec2 su = uv - vec2(0.0, 0.09 + 0.03 * sin(uT * 0.7 * uMove));
  float src = textureLod(uTex, su, 4.0).a;
  float smoke = src * fbm(p * 0.012 + vec2(sin(p.y * 0.01) * 0.6, -uT * 0.45 * uMove)) * uSmoke;
  col = mix(col, vec3(0.6, 0.57, 0.55), clamp(smoke * 0.3, 0.0, 0.3));
  // sparks rising from hot letters
  for (int i = 0; i < 24; i++) {
    float fi = float(i);
    float x = hash11(fi * 1.7) * uRes.x;
    float sp = 0.15 + hash11(fi * 3.3) * 0.35;
    float y = fract(hash11(fi * 5.1) + uT * sp * uMove) * uRes.y;
    float hot = textureLod(uTex, vec2(x / uRes.x, max(0.0, y / uRes.y - 0.1)), 4.0).g;
    float d = length(p - vec2(x + sin(uT * 3.0 + fi) * 6.0, y));
    col += vec3(1.0, 0.6, 0.15) * exp(-d / 2.0) * hot * 2.0 * uMove;
  }
  o = vec4(col, 1.0);
}`;

export class Scorch extends LineShader {
  static meta: EffectMeta = {
    id: 'scorch', name: 'Scorch', kind: 'gl',
    description: 'Words burn into wood or parchment: a ragged ember front sweeps through each letter, the letters smoulder while sung and cool to charcoal, with smoke and rising sparks.',
    affinity: aff(0.75, 0.6, 0.6, 0.55, 0.7, 0.8, 0.35, 0.6),
    supportsTransparent: false, ownsTitle: false,
    params: [
      select('surface', 'Surface', 'Look', 'Wood', ['Wood', 'Parchment']),
      range('burn', 'Burn time', 'Fire', 0.35, 0.1, 1.2, 0.01),
      range('smoke', 'Smoke', 'Fire', 1, 0, 2, 0.01),
    ],
  };
  readonly meta = Scorch.meta;
  protected box: [number, number, number] = [0.82, 0.52, 3];

  /** red = burn progress, green = heat (white-hot while sung, cooling after) */
  protected wordColour(p: Tok, age: number): string {
    const antic = this.antic, land = p.w.start - antic, t = land + age;
    const prog = this.s.reduceMotion ? 1 : clamp01(age / this.num('burn'));
    const heat = clamp01(0.25 + 0.75 * Math.exp(-Math.max(0, t - p.w.end) / 1.6));
    return `rgb(${Math.round(prog * 255)},${Math.round(heat * 255)},0)`;
  }

  protected shade(t: number, target: Target, text: WebGLTexture): void {
    const reduce = this.s.reduceMotion;
    this.scope.pass(this.scope.program(FS), target, {
      uTex: text, uRes: [this.W, this.H], uT: t, uMove: reduce ? 0 : 1,
      uSurface: this.str('surface') === 'Parchment' ? 1 : 0, uSmoke: this.num('smoke') * (reduce ? 0 : 1),
    });
  }
}
registerEffect(Scorch);
