// イン／ループ／アウトのアニメーションと、キーフレームを当てた「その時刻の見せ方」の計算。純粋な関数。
// 動きの大きさ・速さの数値は、どれも実験的な初期値。
import { V11_ANIMATIONS } from '../project/keyframe-loop.js';
import { TEXT_ONLY_ANIMATION_TYPES, sampleKeyframes } from '../project/v5.js';
import { GpuRenderError } from './errors.js';
import { ANIMATION_TYPES } from './names.js';

/** 動きの差分。dx・dy は画面の幅・高さに対する割合、scale は倍率、rotationDeg は足す角度、opacity は倍率。 */
const rest = () => ({ dx: 0, dy: 0, scale: 1, rotationDeg: 0, opacity: 1 });
const mod = (/** @type {number} */ a, /** @type {number} */ b) => ((a % b) + b) % b;
const SLIDE = /** @type {Record<string, number[]>} */ ({ 'slide-left': [-1, 0], 'slide-right': [1, 0], 'slide-up': [0, -1], 'slide-down': [0, 1] });
/** 0→1 で落ちて 2 回はねる（終わりは 1）。 @param {number} t */
function bounceOut(t) {
  const n = 7.5625, d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
}

/**
 * @param {string} type @param {'in'|'loop'|'out'} part
 * @param {number} p in: 進み（0 は始まり、1 は止まった形）。out: 残り（1 は止まった形、0 は終わり）。loop: 1 回の中の位置（0〜1）
 */
export function animationState(type, part, p) {
  if (!ANIMATION_TYPES.includes(type) && V11_ANIMATIONS[type] !== part) throw new GpuRenderError('UNKNOWN_TYPE', '知らないアニメーション: ' + type);
  const s = rest(), wave = Math.sin(2 * Math.PI * p), bump = (1 - Math.cos(2 * Math.PI * p)) / 2, slide = SLIDE[type];
  // 1 字ずつの動き（VS-86）は、かたまり全体は動かさない（app/text/char-animation.js が描く）
  if (TEXT_ONLY_ANIMATION_TYPES.includes(type)) return s;
  // 番号 11（VS-98）: フロートは、ゆっくり上下に浮く。ポップは、少しふくらんでから、縮んで消える（p は残り）
  if (type === 'float') { s.dy = -0.03 * wave; return s; }
  if (type === 'pop') {
    const q = 1 - p, grow = 0.35, top = 1.15;
    if (q < grow) { s.scale = 1 + (top - 1) * Math.sin(q / grow * Math.PI / 2); return s; }
    const r = (1 - q) / (1 - grow);
    s.scale = top * (0.3 + 0.7 * r); s.opacity = r;
    return s;
  }
  if (part === 'loop') {
    // ループは、位置 0 と 1 がどちらも止まった形
    if (slide) { s.dx = slide[0] * 0.05 * wave; s.dy = slide[1] * 0.05 * wave; }
    else if (type === 'fade') s.opacity = 1 - bump;
    else if (type === 'zoom') s.scale = 1 + 0.2 * bump;
    else if (type === 'bounce') s.dy = -0.05 * Math.abs(Math.sin(Math.PI * p));
    else if (type === 'wiggle') s.rotationDeg = 8 * wave;
    else if (type === 'pulse') s.scale = 1 + 0.1 * Math.max(0, Math.sin(4 * Math.PI * p));
    else s.rotationDeg = 360 * p; // spin
    return s;
  }
  if (slide) {
    // 名前は動く向き。in は反対側の外から来て、out は名前の向きの外へ出る
    const away = (part === 'in' ? -1 : 1) * (1 - p);
    s.dx = slide[0] * away; s.dy = slide[1] * away;
    return s;
  }
  // in と out は、同じ形を逆向きにたどる
  if (type === 'fade') s.opacity = p;
  else if (type === 'zoom') { s.scale = 0.5 + 0.5 * p; s.opacity = p; }
  else if (type === 'bounce') { s.dy = -0.3 * (1 - bounceOut(p)); s.opacity = Math.min(1, p * 4); }
  else if (type === 'wiggle') { s.rotationDeg = 15 * Math.sin(6 * Math.PI * p) * (1 - p); s.opacity = Math.min(1, p * 4); }
  else if (type === 'pulse') { s.scale = 1 + 0.2 * Math.sin(3 * Math.PI * p) * (1 - p); s.opacity = Math.min(1, p * 4); }
  else { s.rotationDeg = -360 * (1 - p); s.scale = p; s.opacity = p; } // spin
  return s;
}

const DEFAULTS = Object.freeze({ positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotationDeg: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 });

/**
 * クリップの、時刻 tUs（編集のコマの始まり）での見せ方。transform → キーフレーム（あれば代わりになる）→ アニメーション（足す・掛ける）の順。
 * @param {{timelineStartUs: number, timelineEndUs: number, transform?: any, keyframes?: any, animation?: any, keyframeLoop?: string}} clip
 * @param {number} tUs @param {{width: number, height: number}} sequence
 * @returns {{positionX: number, positionY: number, scaleX: number, scaleY: number, rotationDeg: number, opacity: number, anchorX: number, anchorY: number}}
 */
export function layerState(clip, tUs, sequence) {
  const len = clip.timelineEndUs - clip.timelineStartUs, t = Math.max(0, Math.min(len - 1, tUs - clip.timelineStartUs));
  const state = { ...DEFAULTS, ...clip.transform }, k = clip.keyframes || {}, loop = clip.keyframeLoop;
  if (k.position) { const v = sampleKeyframes(k.position, t, loop); state.positionX = /** @type {number} */ (v.x); state.positionY = /** @type {number} */ (v.y); }
  if (k.scale) { const v = sampleKeyframes(k.scale, t, loop); state.scaleX = /** @type {number} */ (v.x); state.scaleY = /** @type {number} */ (v.y); }
  if (k.rotation) state.rotationDeg = /** @type {number} */ (sampleKeyframes(k.rotation, t, loop).value);
  if (k.opacity) state.opacity = /** @type {number} */ (sampleKeyframes(k.opacity, t, loop).value);
  const a = clip.animation || {};
  /** @type {ReturnType<typeof rest>[]} */
  const parts = [];
  if (a.in && t < a.in.durationUs) parts.push(animationState(a.in.type, 'in', t / a.in.durationUs));
  if (a.loop) parts.push(animationState(a.loop.type, 'loop', mod(t + (a.loop.phaseUs || 0), a.loop.durationUs) / a.loop.durationUs));
  if (a.out && t >= len - a.out.durationUs) parts.push(animationState(a.out.type, 'out', (len - t) / a.out.durationUs));
  for (const d of parts) {
    state.positionX += d.dx * sequence.width; state.positionY += d.dy * sequence.height;
    state.scaleX *= d.scale; state.scaleY *= d.scale;
    state.rotationDeg += d.rotationDeg; state.opacity *= d.opacity;
  }
  return state;
}

/**
 * マスクの動き（番号 6。VS-83）の、時刻 tUs（編集のコマの始まり）での値。動きが無ければ null。
 * dx・dy は素材の幅・高さに対する割合のずれ、sx・sy はマスクの中心を基準にした倍率、rotationDeg は足す角度。
 * @param {{timelineStartUs: number, timelineEndUs: number, keyframes?: any}} clip @param {number} tUs
 */
export function maskState(clip, tUs) {
  const k = clip.keyframes || {};
  if (!k.maskPosition && !k.maskScale && !k.maskRotation) return null;
  const t = Math.max(0, Math.min(clip.timelineEndUs - clip.timelineStartUs - 1, tUs - clip.timelineStartUs));
  const p = k.maskPosition && sampleKeyframes(k.maskPosition, t), s = k.maskScale && sampleKeyframes(k.maskScale, t), r = k.maskRotation && sampleKeyframes(k.maskRotation, t);
  return { dx: /** @type {number} */ (p ? p.x : 0), dy: /** @type {number} */ (p ? p.y : 0), sx: /** @type {number} */ (s ? s.x : 1), sy: /** @type {number} */ (s ? s.y : 1), rotationDeg: /** @type {number} */ (r ? r.value : 0) };
}

/** マスクの中心（素材の割合）。ペンの形は点の外接する四角の真ん中。 @param {any} mask */
export function maskCenter(mask) {
  if (mask.shape !== 'pen') return { x: 0.5 + (mask.centerX || 0), y: 0.5 + (mask.centerY || 0) };
  const xs = mask.points.map((/** @type {any} */ p) => p.x), ys = mask.points.map((/** @type {any} */ p) => p.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}
