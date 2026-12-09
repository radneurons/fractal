// HOLOFOIL — words foil-stamped into dark card stock: an embossed surface built from the blurred letter shape, a
// thin-film rainbow that shifts with the surface angle, a specular light that sweeps across on the beat, glints that
// sparkle when a word lands, and a faint holographic sheen in the card itself.
// Reduce motion: the light sweep slows and glints are off.
import type { Target } from '../render/glhost.ts';
import { type EffectMeta, select, range, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { FS_HEAD, GLSL_NOISE, hexToRgb } from '../render/gl.ts';
import { LineShader } from './lineshader.ts';

const CARDS: Record<string, string> = { Onyx: '#0E0F13', Navy: '#0B1530', Ivory: '#E9E4D8', Plum: '#1E0F24' };
const FS = FS_HEAD + GLSL_NOISE + `
uniform sampler2D uTex; uniform vec2 uRes; uniform float uT, uSweep, uGlint, uSheen, uLight;
uniform vec3 uCard;
vec3 film(float ph){ return 0.5 + 0.5 * cos(6.28318 * (ph + vec3(0.0, 0.33, 0.67))); }
float A(vec2 uv, float lod){ return textureLod(uTex, uv, lod).a; }
void main(){
  vec2 uv = vUv, p = uv * uRes, e = vec2(1.0) / uRes;
  float a = A(uv, 0.0);
  // embossed height: a soft dome over each stroke
  float hgt = A(uv, 1.5) * 0.6 + A(uv, 2.5) * 0.4;
  float gx = (A(uv + vec2(e.x * 3.0, 0.0), 1.5) - A(uv - vec2(e.x * 3.0, 0.0), 1.5));
  float gy = (A(uv + vec2(0.0, e.y * 3.0), 1.5) - A(uv - vec2(0.0, e.y * 3.0), 1.5));
  vec3 n = normalize(vec3(-gx * 1.6, -gy * 1.6, 1.0));
  vec3 L = normalize(vec3(cos(uSweep) * 0.9, sin(uSweep * 0.7) * 0.6, 1.0));
  float diff = clamp(dot(n, L), 0.0, 1.0);
  float spec = pow(max(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0), 36.0);
  // thin-film colour: changes with the surface tilt, position and the light
  float ph = dot(n.xy, vec2(0.7, 0.5)) * 1.1 + uv.x * 0.9 - uv.y * 0.4 + uSweep * 0.25 + hgt * 0.35;
  vec3 foil = mix(vec3(0.85, 0.87, 0.9), film(ph), 0.78) * (0.7 + 0.55 * diff) + spec * 1.1 * uLight;
  // the card: grain, a diagonal holographic sheen and a fine embossed line pattern
  float grain = (hash21(floor(p)) - 0.5) * 0.04;
  float lines = smoothstep(0.85, 1.0, abs(sin((p.x + p.y) * 0.35))) * 0.03;
  vec3 card = uCard + grain + lines + film(uv.x * 0.8 + uv.y * 0.4 + uSweep * 0.1) * uSheen * (0.5 + 0.5 * fbm3(p * 0.004));
  // the stamped edge throws a little shadow into the card
  float shade = A(uv - vec2(e.x * 2.0, -e.y * 2.0), 2.0);
  card *= 1.0 - shade * 0.35 * (1.0 - a);
  vec3 col = mix(card, foil, a);
  // glints twinkle over the foil when a word lands
  vec2 cell = floor(p / 18.0);
  float tw = hash21(cell), ph2 = hash21(cell + 7.0);
  float glint = pow(max(0.0, sin(uT * 9.0 + ph2 * 40.0)), 40.0) * step(0.86, tw) * a * uGlint;
  vec2 f = fract(p / 18.0) - 0.5;
  col += glint * (smoothstep(0.08, 0.0, abs(f.x)) + smoothstep(0.08, 0.0, abs(f.y))) * smoothstep(0.5, 0.0, length(f)) * 1.6;
  o = vec4(col, 1.0);
}`;

export class Holofoil extends LineShader {
  static meta: EffectMeta = {
    id: 'holofoil', name: 'Holofoil', kind: 'gl',
    description: 'Iridescent foil-stamped type: an embossed rainbow surface, a light that sweeps on the beat, glints when words land, holographic card.',
    affinity: aff(0.6, 0.65, 0.6, 0.55, 0.7, 0.45, 0.8, 0.55),
    supportsTransparent: false, ownsTitle: false,
    params: [
      select('card', 'Card', 'Look', 'Onyx', ['Onyx', 'Navy', 'Ivory', 'Plum']),
      range('sheen', 'Card sheen', 'Look', 1, 0, 2, 0.01),
      range('glints', 'Glints', 'Look', 1, 0, 2, 0.01),
    ],
  };
  readonly meta = Holofoil.meta;
  protected box: [number, number, number] = [0.8, 0.52, 3];
  protected key = 'montserrat'; // heavy letters give the foil room to shine

  protected shade(t: number, target: Target, text: WebGLTexture): void {
    const reduce = this.s.reduceMotion;
    // the light drifts, and swings further on each downbeat
    const sweep = t * (reduce ? 0.15 : 0.45) + (reduce ? 0 : 1.2 * Math.exp(-this.sinceBeat(t, this.a.downbeats) / 0.25));
    this.scope.pass(this.scope.program(FS), target, {
      uTex: text, uRes: [this.W, this.H], uT: t, uSweep: sweep,
      uGlint: reduce ? 0 : this.num('glints') * (0.35 + 1.2 * Math.exp(-this.sinceLanding(t) / 0.35)),
      uSheen: 0.06 * this.num('sheen'), uLight: 0.7 + 0.5 * this.beatPulse(t, 8) * this.react,
      uCard: hexToRgb(CARDS[this.str('card')] ?? CARDS.Onyx),
    });
  }
}
registerEffect(Holofoil);
