// PRISM — a beam of white light enters a glass prism and fans out into a spectrum that falls across the words. The
// type itself disperses: seven wavelengths of each letter separate along the direction of the light, wider on the beat
// and when a word lands, with a soft spectral bloom. The prism turns a little with the music.
// Reduce motion: the prism holds still and the dispersion stays narrow.
import type { Target } from '../render/glhost.ts';
import { type EffectMeta, range, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { FS_HEAD, GLSL_NOISE } from '../render/gl.ts';
import { LineShader } from './lineshader.ts';

const FS = FS_HEAD + GLSL_NOISE + `
uniform sampler2D uTex; uniform vec2 uRes; uniform float uT, uRot, uDisp, uBeam, uPortrait;
vec3 hsv(float h){ return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
vec3 spectral(float k){ return hsv(0.78 * (1.0 - k)); } // k 0..1 = violet..red
float segD(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
void main(){
  vec2 uv = vUv, p0 = uv * uRes;
  // portrait: work in a frame turned a quarter so the beam comes down from the top
  vec2 R = uPortrait > 0.5 ? uRes.yx : uRes;
  vec2 p = uPortrait > 0.5 ? vec2(uRes.y - p0.y, p0.x) : p0;
  float S = min(R.x, R.y);
  // the prism: an equilateral triangle, slightly turning
  vec2 c = vec2(R.x * 0.2, R.y * 0.5);
  float r = S * 0.13;
  vec2 v0 = c + r * vec2(cos(uRot + 1.5708), sin(uRot + 1.5708));
  vec2 v1 = c + r * vec2(cos(uRot + 3.6652), sin(uRot + 3.6652));
  vec2 v2 = c + r * vec2(cos(uRot + 5.7596), sin(uRot + 5.7596));
  float dEdge = min(segD(p, v0, v1), min(segD(p, v1, v2), segD(p, v2, v0)));
  vec3 col = vec3(0.01, 0.012, 0.02) + 0.02 * fbm3(p0 * 0.004 + uT * 0.02);
  // the incoming white beam
  vec2 inA = vec2(-10.0, c.y + S * 0.06), inB = c;
  col += vec3(1.0) * (exp(-segD(p, inA, inB) / (S * 0.004)) * 0.9 + exp(-segD(p, inA, inB) / (S * 0.02)) * 0.12) * uBeam;
  // the spectrum fan leaving the prism toward the words
  vec2 dir = p - c; float ang = atan(dir.y, dir.x);
  if (dir.x > 0.0) {
    float spread = 0.32;
    float k = (ang + spread) / (2.0 * spread);
    if (k > 0.0 && k < 1.0) col += spectral(1.0 - k) * 0.2 * uBeam * smoothstep(r * 0.8, r * 2.0, length(dir)) * (0.7 + 0.3 * fbm3(vec2(ang * 40.0, length(dir) * 0.01 - uT)));
  }
  // the glass: bright edges, faint body, a hot spot where the beam enters
  col += vec3(0.75, 0.85, 1.0) * (exp(-dEdge / (S * 0.0025)) * 0.9 + exp(-dEdge / (S * 0.015)) * 0.15);
  // dispersed type: seven wavelengths offset along the light direction
  vec2 ldG = normalize(p - c + 1e-3);
  vec2 ld = (uPortrait > 0.5 ? vec2(ldG.y, -ldG.x) : ldG) / uRes;
  vec3 tcol = vec3(0.0); float wsum = 0.0;
  for (int i = 0; i < 7; i++) {
    float k = float(i) / 6.0;
    vec2 off = ld * (k - 0.5) * uDisp * S;
    float a = texture(uTex, uv + off).a;
    float bloom = textureLod(uTex, uv + off * 1.5, 3.5).a;
    tcol += spectral(k) * (a * 1.0 + bloom * 0.6);
    wsum += 1.0;
  }
  tcol = tcol / wsum * 2.6;
  float core = texture(uTex, uv).a;
  col += tcol + vec3(core) * 0.3;
  o = vec4(col, 1.0);
}`;

export class Prism extends LineShader {
  static meta: EffectMeta = {
    id: 'prism', name: 'Prism', kind: 'gl',
    description: 'White light through a turning glass prism fans into a spectrum across the words; the letters themselves split into seven wavelengths on the beat.',
    affinity: aff(0.6, 0.7, 0.5, 0.5, 0.75, 0.6, 0.7, 0.55),
    supportsTransparent: false, ownsTitle: false,
    params: [
      range('dispersion', 'Dispersion', 'Light', 1, 0, 2.5, 0.01),
      range('beam', 'Beam', 'Light', 1, 0, 2, 0.01),
    ],
  };
  readonly meta = Prism.meta;
  protected box: [number, number, number] = [0.56, 0.5, 3];

  protected paint(t: number, g: Parameters<LineShader['paint']>[1], mask: boolean): void {
    // the words sit to the right of the prism, where the spectrum falls
    const portrait = this.H > this.W;
    g.save(); if (portrait) g.translate(0, this.H * 0.14); else g.translate(this.W * 0.17, 0); super.paint(t, g, mask); g.restore();
  }

  protected shade(t: number, target: Target, text: WebGLTexture): void {
    const reduce = this.s.reduceMotion;
    const kick = reduce ? 0 : Math.exp(-this.sinceBeat(t, this.a.downbeats) / 0.2);
    this.scope.pass(this.scope.program(FS), target, {
      uTex: text, uRes: [this.W, this.H], uT: t, uPortrait: this.H > this.W ? 1 : 0,
      uRot: reduce ? 0 : Math.sin(t * 0.35) * 0.18 + kick * 0.08,
      uDisp: this.num('dispersion') * (0.009 + (reduce ? 0 : 0.012 * Math.exp(-this.sinceLanding(t) / 0.18) + 0.006 * this.beatPulse(t, 8) * this.react)),
      uBeam: this.num('beam') * (0.75 + 0.35 * this.sample(this.a.loud, t)),
    });
  }
}
registerEffect(Prism);
