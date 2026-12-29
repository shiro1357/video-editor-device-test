// 動きが終わったあと（最後の点のあと）の動きと、番号 11 で足した動きの名前（VS-98）の決まり。純粋な関数。仕様: docs/design/project-model-v1.11.md
// 編集データの検査・命令・描く部品・画面が、同じこれを使う。

/** 終わったあとの動き。項目が無ければ「停止」（最後の点の値のまま。今までと同じ）。 */
export const KEYFRAME_LOOPS = Object.freeze(['repeat', 'pingpong']);
/** くり返す項目。マスクの動き（追いかけた物の場所）は、くり返さない。 */
const LOOPED = ['position', 'scale', 'rotation', 'opacity'];
/** 番号 11 で足したアニメーション。使える所が決まっている。 @type {Readonly<Record<string, 'loop'|'out'>>} */
export const V11_ANIMATIONS = Object.freeze({ float: 'loop', pop: 'out' });

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (/** @type {any} */ v) => (Array.isArray(v) ? v : []);

/**
 * 時刻 timeUs に見せる、点の並びの中の時刻。最後の点より後だけが変わる。最初の点から最後の点までを、くり返す（repeat）・行き来する（pingpong）。
 * @param {readonly {timeUs: number}[]} points 時刻の順 @param {number} timeUs @param {string|undefined} loop
 */
export function loopedTime(points, timeUs, loop) {
  const a = points[0].timeUs, b = points[points.length - 1].timeUs, len = b - a;
  if (!loop || len <= 0 || timeUs <= b) return timeUs;
  const past = timeUs - a, into = past % len;
  return a + (loop === 'pingpong' && Math.floor(past / len) % 2 ? len - into : into);
}
/** 終わったあとの動きが、見え方を変えるか（点が 2 つ以上の項目がある）。 @param {any} clip */
export const canLoop = clip => isObj(clip.keyframes) && LOOPED.some(k => list(clip.keyframes[k]).length > 1);

/** @param {any} project @returns {any[]} */
const pictures = project => list(project && project.sequences).flatMap(s => list(s && s.videoTracks)).flatMap(t => list(t && t.clips)).filter(isObj);
const texts = (/** @type {any} */ project) => list(project && project.sequences).flatMap(s => list(s && s.textTracks)).flatMap(t => list(t && t.clips)).filter(isObj);
const newMove = (/** @type {any} */ c) => isObj(c.animation) && Object.values(c.animation).some(a => isObj(a) && Object.hasOwn(V11_ANIMATIONS, String(a.type)));

/** 番号 11 でしか書けない項目があるか。 @param {any} project */
export const usesV11 = project => pictures(project).some(c => 'keyframeLoop' in c || newMove(c)) || texts(project).some(newMove);
/** 命令のあとの始末: くり返す点が無くなったら、終わったあとの動きも消す（draft を書き換える）。 @param {any} draft */
export const pruneKeyframeLoop = draft => { for (const c of pictures(draft)) if ('keyframeLoop' in c && !canLoop(c)) delete c.keyframeLoop; };
