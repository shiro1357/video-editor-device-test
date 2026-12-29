// 切り替えの計算。純粋な関数。進み p は 0（前の場面だけ）→ 1（後ろの場面だけ）の直線（app/playback/draw-scene.js の sceneMix と同じ値を渡す）。
// 出力 = 前の絵 × 前の重み + 後ろの絵 × 後ろの重み（透明を掛けた値で足す）→ そのあと dip の色を amount の分だけ混ぜる。
import { GpuRenderError } from './errors.js';
import { MORE_TRANSITION_TYPES, TRANSITION_TYPES } from './names.js';

/** 絵の置き方。dx・dy は画面の幅・高さに対する割合、scale は画面の中央を中心にした倍率。 */
const side = (weight = 1, dx = 0, dy = 0, scale = 1) => ({ weight, dx, dy, scale });
const SLIDE = /** @type {Record<string, number[]>} */ ({ 'slide-left': [-1, 0], 'slide-right': [1, 0], 'slide-up': [0, -1], 'slide-down': [0, 1] });

/**
 * more が 0 以上のもの（VS-92）は、置き方だけでは作れないので、進み p を shaders-more.js の MORE_TRANSITION に渡して描く。
 * @param {string} type @param {number} progress
 */
export function transitionState(type, progress) {
  if (!TRANSITION_TYPES.includes(type)) throw new GpuRenderError('UNKNOWN_TYPE', '知らない切り替え: ' + type);
  const p = Math.max(0, Math.min(1, progress)), black = { color: [0, 0, 0], amount: 0 };
  const more = MORE_TRANSITION_TYPES.indexOf(type);
  if (more >= 0) return { from: side(), to: side(), dip: black, more, p };
  if (type === 'mix') return { from: side(1 - p), to: side(p), dip: black };
  if (type === 'zoom') return { from: side(1 - p, 0, 0, 1 + 0.5 * p), to: side(p, 0, 0, 1.5 - 0.5 * p), dip: black };
  if (type === 'fade-black' || type === 'fade-white') {
    const color = type === 'fade-white' ? [1, 1, 1] : [0, 0, 0], first = p < 0.5;
    return { from: side(first ? 1 : 0), to: side(first ? 0 : 1), dip: { color, amount: first ? 2 * p : 2 * (1 - p) } };
  }
  // 押し出し: 前の絵は名前の向きへ出ていき、後ろの絵が続いて入る
  const [x, y] = SLIDE[type];
  return { from: side(1, x * p, y * p), to: side(1, x * (p - 1), y * (p - 1)), dip: black };
}
