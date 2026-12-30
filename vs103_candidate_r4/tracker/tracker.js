// 1 つの物を、1 コマずつ追う。数値はどれも「実験的な初期値」。
//   const tracker = createTracker(始めのコマ, {x, y, width, height});
//   const r = tracker.step(次のコマ);  // {found, box, angle, scale, confidence, visible}
import { TrackerError } from './errors.js';
import { buildPyramid, checkFrame } from './image.js';
import { assess, coarseSearch, createTemplate, halve, refine, samplePatch, stats } from './match.js';

export const DEFAULTS = Object.freeze({
  rotation: true, // 回転も追う
  scale: true, // 大きさの変化も追う
  lostScore: 0.6, // 確かさがこれ未満なら「見失った」
  lostVisible: 0.3, // 手本と合う区画がこの割合未満でも「見失った」
  searchRatio: 0.6, // 予想の位置から探す広さ（四角の大きさに対する割合）
  searchMinPx: 24,
  reacquireFrames: 10, // 見失ってから、このコマ数の間だけ、近くで強く一致したら追い直す（0 で追い直さない）
  reacquireScore: 0.75,
  adaptRate: 0.12, // よく合っているときに、手本を新しい見た目へ寄せる割合
});

const MAX_GRID = 56;

/** @param {import('./image.js').Frame} frame @param {{x: number, y: number, width: number, height: number}} box @param {Partial<typeof DEFAULTS>} [options] */
export function createTracker(frame, box, options = {}) {
  const o = { ...DEFAULTS, ...options };
  checkFrame(frame);
  const { x, y, width, height } = box ?? {};
  if (![x, y, width, height].every(Number.isFinite) || width < 8 || height < 8) throw new TrackerError('BOX_INVALID', '四角は 8 画素以上にしてください');
  if (x + width / 2 < 0 || y + height / 2 < 0 || x + width / 2 > frame.width || y + height / 2 > frame.height) {
    throw new TrackerError('BOX_INVALID', '四角の中心がコマの外です');
  }
  // 格子の点の数（4 の倍数）と、それを読む絵の段。点の間隔が、その段の 1〜2 画素になるようにする。
  const spacing = Math.max(1, Math.max(width, height) / MAX_GRID);
  const grid = (/** @type {number} */ len) => Math.max(8, Math.min(MAX_GRID, Math.round(len / spacing / 4) * 4));
  const gw = grid(width), gh = grid(height);
  const level = Math.max(0, Math.floor(Math.log2(Math.min(width / gw, height / gh))));
  let halvings = 0;
  while (halvings < 2 && Math.min(gw, gh) >> (halvings + 1) >= 8 && (gw >> halvings) % 2 === 0 && (gh >> halvings) % 2 === 0) halvings++;
  const levels = level + halvings + 1;

  const start = { cx: x + width / 2, cy: y + height / 2, s: 1, a: 0 };
  const pyramidAround = (/** @type {import('./image.js').Frame} */ f, /** @type {{cx: number, cy: number, s: number}} */ p, /** @type {number} */ extra) => {
    const half = Math.hypot(width, height) * p.s * 0.6 + extra + 4 * 2 ** (levels - 1);
    return buildPyramid(f, { x: p.cx - half, y: p.cy - half, width: 2 * half, height: 2 * half }, levels);
  };
  const first = pyramidAround(frame, start, 0);
  const anchor = createTemplate(first, level, gw, gh, width, height, start);
  if (stats(anchor.values, anchor.window).sd < 4) throw new TrackerError('BOX_NOT_TRACKABLE', '四角の中に模様がほとんど無く、追いかけられません');
  const adaptive = { ...anchor, values: anchor.values.slice() };
  const pyramidsOf = (/** @type {typeof anchor} */ t) => {
    const out = [t];
    for (let i = 0; i < halvings; i++) out.push(halve(out[i]));
    return out; // out[i] は、level + i の段で読む
  };
  const anchors = pyramidsOf(anchor);

  let pose = start, velocity = { x: 0, y: 0 }, missed = 0;

  /** 粗い段から細かい段（down 番目）へ詰める。 */
  const descend = (pyramid, templates, from, free, down = 0) => {
    let p = from;
    for (let i = templates.length - 1; i >= down; i--) p = refine(pyramid, level + i, templates[i], p, { scale: free && o.scale, rotation: free && o.rotation });
    return p;
  };

  function search(next) {
    const size = Math.sqrt(width * height) * pose.s;
    const radius = Math.max(o.searchMinPx, size * o.searchRatio) * (1 + Math.min(1, missed / 4));
    const lead = missed ? 0 : 1; // 見失っている間は、勢いで先へ進めない
    const predicted = { cx: pose.cx + velocity.x * lead, cy: pose.cy + velocity.y * lead, s: pose.s, a: pose.a };
    const pyramid = pyramidAround(next, predicted, radius + Math.hypot(velocity.x, velocity.y));
    const templates = missed ? anchors : pyramidsOf(adaptive);
    const coarse = templates[templates.length - 1], coarseLevel = level + templates.length - 1;
    const step = Math.max(1, size / Math.max(coarse.gw, coarse.gh), 2 ** coarseLevel);
    const scales = o.scale ? [1, 0.92, 1.08] : [1];
    const candidates = coarseSearch(pyramid, coarseLevel, coarse, predicted, { radius, step, scales, keep: 3 });
    candidates.push(predicted);

    // どの候補が本物かは粗い段で選び、選んだ 1 つだけを一番細かい段まで詰める（速くするため）。
    const down = Math.min(1, templates.length - 1);
    let chosen = null;
    for (const c of candidates) {
      // まず位置だけ合わせてから、大きさと回転も動かす（いきなり動かすと外れやすい）。
      const p = descend(pyramid, templates, descend(pyramid, templates, c, false, down), true, down);
      const t = templates[down];
      const q = assess(t, samplePatch(pyramid, level + down, t, p));
      const rank = q.score - 0.05 * Math.min(1, Math.hypot(p.cx - predicted.cx, p.cy - predicted.cy) / radius);
      if (!chosen || rank > chosen.rank) chosen = { pose: p, rank };
    }
    const fine = descend(pyramid, [templates[0]], chosen.pose, true);
    let best = { pose: fine, ...assess(templates[0], samplePatch(pyramid, level, templates[0], fine)) };
    // ずれを積もらせないために、始めの手本でも詰め直す。合うなら、こちらを使う。
    const back = descend(pyramid, [anchor], best.pose, true);
    const original = assess(anchor, samplePatch(pyramid, level, anchor, back));
    const near = Math.hypot(back.cx - best.pose.cx, back.cy - best.pose.cy) < 0.12 * size;
    if ((original.score >= 0.75 && near) || original.score >= best.score - 0.05) {
      best = { ...best, pose: back, score: Math.max(original.score, near ? best.score : original.score), visible: Math.max(original.visible, near ? best.visible : 0) };
    } else if (original.score < 0.3) {
      best.score = Math.min(best.score, original.score + 0.2); // 始めの見た目とかけ離れたら、信用しすぎない
    }
    // 隠れているときは、大きさと回転を動かさない。
    if (best.visible < 0.7) {
      const held = descend(pyramid, [templates[0]], { ...best.pose, s: pose.s, a: pose.a }, false);
      best.pose = held;
    }
    return { ...best, pyramid };
  }

  const result = (/** @type {boolean} */ found, confidence, visible) => ({
    found,
    box: found ? { x: pose.cx - width * pose.s / 2, y: pose.cy - height * pose.s / 2, width: width * pose.s, height: height * pose.s } : null,
    angle: found ? pose.a * 180 / Math.PI : null,
    scale: found ? pose.s : null,
    confidence: Math.max(0, Math.min(1, confidence)),
    visible,
  });

  return {
    /** 始めのコマの結果。 */
    initial: () => ({ ...result(true, 1, 1) }),
    /** @param {import('./image.js').Frame} next */
    step(next) {
      checkFrame(next);
      if (missed > o.reacquireFrames) return result(false, 0, 0);
      const r = search(next);
      const inside = r.pose.cx >= 0 && r.pose.cy >= 0 && r.pose.cx <= next.width && r.pose.cy <= next.height;
      const need = missed ? o.reacquireScore : o.lostScore;
      if (!inside || r.score < need || r.visible < o.lostVisible || r.pose.s < 0.2 || r.pose.s > 5) {
        missed++;
        return result(false, r.score, r.visible);
      }
      velocity = missed ? { x: 0, y: 0 } : { x: 0.4 * velocity.x + 0.6 * (r.pose.cx - pose.cx), y: 0.4 * velocity.y + 0.6 * (r.pose.cy - pose.cy) };
      pose = r.pose;
      missed = 0;
      if (r.score >= 0.8 && r.visible >= 0.8) {
        const now = samplePatch(r.pyramid, level, adaptive, pose), a = stats(anchor.values, anchor.window), b = stats(now, anchor.window);
        const gain = a.sd / Math.max(1, b.sd); // 明るさはそろえてから混ぜる（明るさの変化は照合の側で吸収する）
        for (let i = 0; i < now.length; i++) adaptive.values[i] += o.adaptRate * (a.mean + (now[i] - b.mean) * gain - adaptive.values[i]);
      }
      return result(true, r.score, r.visible);
    },
  };
}
