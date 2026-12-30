// WebGL2 のシェーダー。テクスチャと描き先は、どれも「行 0 が絵の上」。画面へ出すときだけ上下を返す。透明は掛けた値（premultiplied）で持つ。
import { LUMA, COLOR } from './color.js';
import { BLEND_MODES } from '../project/v5.js';
import { MASK_SHAPES } from './names.js';

const f = (/** @type {number} */ x) => x.toFixed(6);
const HEAD = '#version 300 es\nprecision highp float;\nin vec2 v; out vec4 o;\n';
export const VERTEX = `#version 300 es
uniform bool uFlip; out vec2 v;
void main(){ vec2 p = vec2(float((gl_VertexID<<1)&2), float(gl_VertexID&2)); v = uFlip ? vec2(p.x, 1.0-p.y) : p; gl_Position = vec4(p*2.0-1.0, 0.0, 1.0); }`;

/** そのまま写す（縮小の 1 段にも使う）。 */
export const COPY = HEAD + 'uniform sampler2D tSrc; void main(){ o = texture(tSrc, v); }';

/** 背景を抜く → 明瞭度 → 色の調整。式は color.js と同じ。 */
export const PREP = HEAD + `
uniform sampler2D tSrc, tLow;
uniform bool uKey, uColor; uniform vec3 uKeyColor; uniform vec2 uKeyRange;
uniform float uClarity, uTemp, uTint, uBright, uContrast, uHigh, uShadow, uSat, uVib; uniform mat3 uHue;
const vec3 L = vec3(${LUMA.map(f).join()});
vec2 cc(vec3 c){ float y = dot(c, L); return vec2((c.b-y)/1.8556, (c.r-y)/1.5748); }
vec3 clip1(vec3 c){ return clamp(c, 0.0, 1.0); }
void main(){
  vec4 s = texture(tSrc, v);
  vec3 c = s.a > 0.0 ? s.rgb / s.a : vec3(0.0);
  float a = s.a;
  if (uKey) a *= smoothstep(uKeyRange.x, uKeyRange.x + uKeyRange.y, distance(cc(c), cc(uKeyColor)));
  if (uClarity != 0.0) { vec4 l = texture(tLow, v); c = clip1(c + uClarity * (c - (l.a > 0.0 ? l.rgb / l.a : c))); }
  if (uColor) {
    c = clip1(c + vec3(${f(COLOR.temperature)} * uTemp, -${f(COLOR.tint)} * uTint, -${f(COLOR.temperature)} * uTemp));
    c = clip1(c + ${f(COLOR.brightness)} * uBright);
    c = clip1((c - 0.5) * (1.0 + uContrast) + 0.5);
    float y = dot(c, L);
    c = clip1(c + ${f(COLOR.tone)} * (uShadow * (1.0-y)*(1.0-y) + uHigh * y*y));
    c = clip1(uHue * c);
    float g = dot(c, L);
    c = clip1(g + (c - g) * (1.0 + uSat));
    float g2 = dot(c, L), spread = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
    c = clip1(g2 + (c - g2) * (1.0 + uVib * (1.0 - spread)));
  }
  o = vec4(c * a, a);
}`;

/** ます目の中央の色にする。uBlock は素材の画素。 */
export const MOSAIC = HEAD + `
uniform sampler2D tSrc; uniform vec2 uSize; uniform float uBlock;
void main(){ vec2 p = (floor(v * uSize / uBlock) + 0.5) * uBlock; o = textureLod(tSrc, min(p, uSize - 0.5) / uSize, 0.0); }`;

/** ガウスのぼかしの 1 方向。uStep は 1 画素。隣り合う 2 画素を 1 回の読み出しにまとめる。 */
export const BLUR = HEAD + `
uniform sampler2D tSrc; uniform vec2 uStep; uniform float uSigma;
float g(float x){ return exp(-x*x / (2.0 * uSigma * uSigma)); }
void main(){
  int r = int(ceil(3.0 * uSigma));
  vec4 sum = texture(tSrc, v); float total = 1.0;
  for (int i = 1; i <= r; i += 2) {
    float x = float(i), a = g(x), b = i < r ? g(x + 1.0) : 0.0, w = a + b;
    if (w <= 0.0) break;
    vec2 d = uStep * ((x * a + (x + 1.0) * b) / w);
    sum += (texture(tSrc, v + d) + texture(tSrc, v - d)) * w; total += 2.0 * w;
  }
  o = sum / total;
}`;

/** ハートの右半分の輪郭（上のくぼみ → 下の先。横 0〜1、縦 −1〜1 で下が正）。曲線を 24 本の線にしたもの。 */
const HEART = (() => {
  const at = Array.from({ length: 25 }, (_, i) => { const t = Math.PI * i / 24; return [Math.sin(t) ** 3, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))]; });
  const ys = at.map(p => p[1]), lo = Math.min(...ys), hi = Math.max(...ys);
  return at.map(([x, y], i) => [i === 0 || i === 24 ? 0 : x, 2 * (y - lo) / (hi - lo) - 1]);
})();

/** 素材を画面に置く。uDst があるのは、normal 以外の混合のときだけ（normal は GL の混合で重ねる）。 */
export const LAYER = HEAD + `
uniform sampler2D tSrc, tDst;
uniform mat3 uMatrix; uniform vec4 uArea, uCrop; uniform vec2 uSize, uOutSize; uniform float uTilt, uOpacity, uFade;
uniform bvec2 uMirror; uniform int uTurn, uMode, uShape; uniform bool uMask, uInvert, uWhole;
uniform vec4 uMaskBox; uniform float uMaskRot, uFeather, uRound;
uniform sampler2D uMaskTex; uniform vec4 uPenMove; uniform vec3 uPenTurn;
vec2 rot(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(c*p.x - s*p.y, s*p.x + c*p.y); }
float cover(float d, float px){ return clamp(d / px + 0.5, 0.0, 1.0); }
float box(vec2 p, vec2 h, float r){ vec2 q = abs(p) - h + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float polygon(vec2 p, vec2 pts[10], int n){
  float d = dot(p - pts[0], p - pts[0]), s = 1.0;
  for (int i = 0, j = n - 1; i < n; j = i, i++) {
    vec2 e = pts[j] - pts[i], w = p - pts[i], b = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(b, b));
    bvec3 k = bvec3(p.y >= pts[i].y, p.y < pts[j].y, e.x * w.y > e.y * w.x);
    if (all(k) || all(not(k))) s = -s;
  }
  return s * sqrt(d);
}
const vec2 HEART[${HEART.length}] = vec2[${HEART.length}](${HEART.map(p => 'vec2(' + f(p[0]) + ', ' + f(p[1]) + ')').join(', ')});
/** 左右が同じ形なので、右半分だけを見る。 */
float heart(vec2 p, vec2 h){
  p.x = abs(p.x);
  float d = 1e18, s = 1.0;
  vec2 a = HEART[0] * h;
  for (int i = 1; i < ${HEART.length}; i++) {
    vec2 b = HEART[i] * h, e = b - a, w = p - a, q = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(q, q));
    bvec3 k = bvec3(p.y >= a.y, p.y < b.y, e.x * w.y > e.y * w.x);
    if (all(k) || all(not(k))) s = -s;
    a = b;
  }
  return s * sqrt(d);
}
/** 図形の縁からの距離（素材の画素。中は負）。 */
float shape(vec2 p, vec2 h, float r){
  if (uShape == ${MASK_SHAPES.indexOf('rectangle')}) return box(p, h, r);
  if (uShape == ${MASK_SHAPES.indexOf('ellipse')}) { float k1 = length(p / h), k2 = length(p / (h * h)); return k2 > 0.0 ? k1 * (k1 - 1.0) / k2 : -min(h.x, h.y); }
  if (uShape == ${MASK_SHAPES.indexOf('heart')}) return heart(p, h);
  vec2 pts[10]; int n;
  if (uShape == ${MASK_SHAPES.indexOf('triangle')}) { n = 3; pts[0] = vec2(0.0, -h.y); pts[1] = vec2(h.x, h.y); pts[2] = vec2(-h.x, h.y); }
  else if (uShape == ${MASK_SHAPES.indexOf('diamond')}) { n = 4; pts[0] = vec2(0.0, -h.y); pts[1] = vec2(h.x, 0.0); pts[2] = vec2(0.0, h.y); pts[3] = vec2(-h.x, 0.0); }
  else { n = 10; for (int i = 0; i < 10; i++) { float a = float(i) * 0.628318531, q = (i % 2 == 0) ? 1.0 : 0.45; pts[i] = vec2(sin(a), -cos(a)) * q * h; } }
  return polygon(p, pts, n);
}
vec3 blend(vec3 b, vec3 s){
  vec3 hardBS = mix(b * 2.0 * s, b + (2.0*s - 1.0) - b * (2.0*s - 1.0), step(vec3(0.5) + 1e-6, s));
  if (uMode == ${BLEND_MODES.indexOf('darken')}) return min(b, s);
  if (uMode == ${BLEND_MODES.indexOf('multiply')}) return b * s;
  if (uMode == ${BLEND_MODES.indexOf('color-burn')}) return vec3(
    b.r >= 1.0 ? 1.0 : s.r <= 0.0 ? 0.0 : 1.0 - min(1.0, (1.0-b.r)/s.r),
    b.g >= 1.0 ? 1.0 : s.g <= 0.0 ? 0.0 : 1.0 - min(1.0, (1.0-b.g)/s.g),
    b.b >= 1.0 ? 1.0 : s.b <= 0.0 ? 0.0 : 1.0 - min(1.0, (1.0-b.b)/s.b));
  if (uMode == ${BLEND_MODES.indexOf('lighten')}) return max(b, s);
  if (uMode == ${BLEND_MODES.indexOf('screen')}) return b + s - b * s;
  if (uMode == ${BLEND_MODES.indexOf('overlay')}) return mix(s * 2.0 * b, s + (2.0*b - 1.0) - s * (2.0*b - 1.0), step(vec3(0.5) + 1e-6, b));
  if (uMode == ${BLEND_MODES.indexOf('soft-light')}) {
    vec3 d = mix(((16.0*b - 12.0)*b + 4.0)*b, sqrt(b), step(vec3(0.25) + 1e-6, b));
    return mix(b - (1.0 - 2.0*s)*b*(1.0 - b), b + (2.0*s - 1.0)*(d - b), step(vec3(0.5) + 1e-6, s));
  }
  if (uMode == ${BLEND_MODES.indexOf('hard-light')}) return hardBS;
  if (uMode == ${BLEND_MODES.indexOf('difference')}) return abs(b - s);
  return s;
}
void main(){
  vec2 at = v * uOutSize;
  vec2 uv = (uMatrix * vec3(at, 1.0)).xy;
  vec2 px = max(vec2(length(vec2(uMatrix[0].x, uMatrix[1].x)), length(vec2(uMatrix[0].y, uMatrix[1].y))), vec2(1e-9)); // 出力 1 画素の大きさ（uv）
  if (uMirror.x) uv.x = 1.0 - uv.x;
  if (uMirror.y) uv.y = 1.0 - uv.y;
  // 切り抜きの窓（素材の割合）。傾きは、窓を動かさずに中の絵を回す
  float cov = uWhole ? 1.0 : cover(uv.x - uCrop.x, px.x) * cover(1.0 - uCrop.y - uv.x, px.x) * cover(uv.y - uCrop.z, px.y) * cover(1.0 - uCrop.w - uv.y, px.y);
  vec2 mid = vec2(uCrop.x + 1.0 - uCrop.y, uCrop.z + 1.0 - uCrop.w) / 2.0;
  vec2 st = uTilt == 0.0 ? uv : rot((uv - mid) * uSize, -uTilt) / uSize + mid;
  cov *= cover(st.x, px.x) * cover(1.0 - st.x, px.x) * cover(st.y, px.y) * cover(1.0 - st.y, px.y);
  cov *= step(uArea.x, at.x) * step(at.x, uArea.z) * step(uArea.y, at.y) * step(at.y, uArea.w);
  if (uMask && uShape == ${MASK_SHAPES.length}) { // ペンの形: 型の絵を読む
    vec2 q = uPenMove.xy + rot((uv - uPenMove.xy - uPenMove.zw) * uSize, -uPenTurn.z) / max(uPenTurn.xy, vec2(1e-6)) / uSize;
    float m = any(lessThan(q, vec2(0.0))) || any(greaterThan(q, vec2(1.0))) ? 0.0 : textureLod(uMaskTex, q, 0.0).r;
    cov *= uInvert ? 1.0 - m : m;
  } else if (uMask) {
    vec2 p = rot((uv - uMaskBox.xy) * uSize, -uMaskRot), h = max(uMaskBox.zw * uSize / 2.0, vec2(1e-3));
    float d = shape(p, h, uRound * min(h.x, h.y));
    float unit = max(px.x * uSize.x, px.y * uSize.y), soft = max(unit, uFeather * min(uSize.x, uSize.y) / 2.0);
    float m = uMaskBox.z <= 0.0 || uMaskBox.w <= 0.0 ? 0.0 : clamp(0.5 - d / soft, 0.0, 1.0);
    cov *= uInvert ? 1.0 - m : m;
  }
  vec2 raw = uTurn == 90 ? vec2(st.y, 1.0 - st.x) : uTurn == 180 ? 1.0 - st : uTurn == 270 ? vec2(1.0 - st.y, st.x) : st;
  vec4 c = texture(tSrc, raw);
  c.rgb *= uFade;
  float k = cov * uOpacity;
  vec4 s = c * k;
  if (uMode == ${BLEND_MODES.indexOf('normal')}) { o = s; return; }
  vec4 d = texture(tDst, v);
  vec3 cs = c.a > 0.0 ? c.rgb / c.a : vec3(0.0), cb = d.a > 0.0 ? d.rgb / d.a : vec3(0.0);
  o = vec4(s.a * (1.0 - d.a) * cs + s.a * d.a * blend(cb, cs) + (1.0 - s.a) * d.rgb, s.a + d.a * (1.0 - s.a));
}`;

/** 切り替え（transition.js の値をそのまま使う）。画面の範囲の中だけ。 */
export const TRANSITION = HEAD + `
uniform sampler2D tFrom, tTo; uniform vec4 uFrom, uTo, uDip, uArea; uniform vec2 uOutSize;
/** side = (dx, dy, scale, weight) */
vec4 take(sampler2D t, vec4 side, vec2 p, vec2 size){
  vec2 q = (p - 0.5 - side.xy) / side.z + 0.5;
  if (any(lessThan(q, vec2(0.0))) || any(greaterThan(q, vec2(1.0)))) return vec4(0.0);
  return texture(t, (uArea.xy + q * size) / uOutSize) * side.w;
}
void main(){
  vec2 at = v * uOutSize;
  if (at.x < uArea.x || at.x > uArea.z || at.y < uArea.y || at.y > uArea.w) { o = vec4(0.0); return; }
  vec2 size = uArea.zw - uArea.xy, p = (at - uArea.xy) / size;
  vec4 c = take(tFrom, uFrom, p, size) + take(tTo, uTo, p, size);
  o = mix(c, vec4(uDip.rgb, 1.0), uDip.a);
}`;
