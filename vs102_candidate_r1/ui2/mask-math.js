// マスクとトラッカーの画面の計算（VS-83）。純粋な関数。画面の要素には触らない。
// 座標: seq = 編集の画面の画素。uv = 素材に対する割合（左右・上下の反転を当てる前。マスクと同じ）。
import { placement } from '../gpu/geometry.js';
import { layerState, maskCenter, maskState } from '../gpu/animation.js';
import { toKeyframes } from '../tracker/keyframes.js';

/** 素材の、向きを直したあとの大きさ。 @param {any} asset */
export function pictureSize(asset) {
  const s = asset.kind === 'video' ? asset.videoStreams[0] : asset;
  const turned = s.sourceOrientation === 'rotate-90' || s.sourceOrientation === 'rotate-270';
  return turned ? { width: s.height, height: s.width } : { width: s.width, height: s.height };
}

/**
 * 時刻 atUs の、編集の画面と素材の対応。
 * @param {any} clip @param {{width: number, height: number}} picture @param {{width: number, height: number}} seq @param {'contain'|'cover'} fit @param {number} atUs
 */
export function mapper(clip, picture, seq, fit, atUs) {
  const state = layerState(clip, atUs, seq);
  const [a, b, c, d, e, f] = placement(seq, seq, picture, fit, state).matrix, det = a * e - b * d;
  const fx = !!clip.look?.flipHorizontal, fy = !!clip.look?.flipVertical;
  const k = (fit === 'cover' ? Math.max : Math.min)(seq.width / picture.width, seq.height / picture.height);
  return {
    state,
    /** 素材が画面に占める大きさ（回す前の seq の画素） */
    width: picture.width * k * state.scaleX, height: picture.height * k * state.scaleY,
    toSource(/** @type {number} */ x, /** @type {number} */ y) {
      const u = a * x + b * y + c, v = d * x + e * y + f;
      return { u: fx ? 1 - u : u, v: fy ? 1 - v : v };
    },
    toSeq(/** @type {number} */ u, /** @type {number} */ v) {
      const du = (fx ? 1 - u : u) - c, dv = (fy ? 1 - v : v) - f;
      return { x: (e * du - b * dv) / det, y: (a * dv - d * du) / det };
    }
  };
}

const STILL = Object.freeze({ dx: 0, dy: 0, sx: 1, sy: 1, rotationDeg: 0 });
/** その時刻のマスクの動き（無ければ動かない値）。 @param {any} clip @param {number} atUs */
export const moveAt = (clip, atUs) => maskState(clip, atUs) || STILL;

/**
 * 置いた形の上の点 → 動きを当てた点（uv）。inverse はその逆。回転と倍率は、素材の画素の上で中心を基準にする。
 * @param {{u: number, v: number}} p @param {{x: number, y: number}} center @param {typeof STILL} move @param {{width: number, height: number}} picture @param {boolean} [inverse]
 */
export function moved(p, center, move, picture, inverse = false) {
  const r = (inverse ? -1 : 1) * move.rotationDeg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const x = (p.u - center.x - (inverse ? move.dx : 0)) * picture.width, y = (p.v - center.y - (inverse ? move.dy : 0)) * picture.height;
  if (inverse) return { u: center.x + (c * x - s * y) / move.sx / picture.width, v: center.y + (s * x + c * y) / move.sy / picture.height };
  const sx = x * move.sx, sy = y * move.sy;
  return { u: center.x + move.dx + (c * sx - s * sy) / picture.width, v: center.y + move.dy + (s * sx + c * sy) / picture.height };
}

const clampScale = (/** @type {number} */ v) => Math.min(100, Math.max(0.001, v));

/**
 * 追いかけの結果 → マスクの動き（maskPosition・maskScale・maskRotation）。指定したコマ（ref）では、今見えている形のまま。
 * @param {any[]} results trackSequence の結果
 * @param {{timesUs: number[], ref: number, frame: {width: number, height: number}, mask: any, move?: typeof STILL}} o
 *   timesUs はクリップの始まりからの時刻。frame は追いかけた絵の大きさ。mask は置いてあるマスク。move は指定したコマで当たっていた動き
 */
export function maskKeyframes(results, o) {
  const at = results[o.ref], { width: W, height: H } = o.frame, move = o.move || STILL, base = maskCenter(o.mask);
  const center = r => ({ x: r.box.x + r.box.width / 2, y: r.box.y + r.box.height / 2 });
  const c0 = center(at), shown = { x: (base.x + move.dx) * W - c0.x, y: (base.y + move.dy) * H - c0.y };
  const list = results.map(r => {
    if (!r || !r.found) return r;
    const s = r.scale / at.scale, a = (r.angle - at.angle) * Math.PI / 180, c = center(r);
    const x = c.x + s * (Math.cos(a) * shown.x - Math.sin(a) * shown.y), y = c.y + s * (Math.sin(a) * shown.x + Math.cos(a) * shown.y);
    return { ...r, box: { x, y, width: 0, height: 0 }, scale: s, angle: r.angle - at.angle };
  });
  const k = toKeyframes(list, { timesUs: o.timesUs, map: (x, y) => ({ x: x / W - base.x, y: y / H - base.y }) });
  return {
    maskPosition: k.position,
    maskScale: k.scale.map(p => ({ ...p, x: clampScale(p.x * move.sx), y: clampScale(p.y * move.sy) })),
    maskRotation: k.rotation.map(p => ({ ...p, value: p.value + move.rotationDeg }))
  };
}

/**
 * 追いかけの結果 → 重ねた写真・文字の位置と大きさの点の列。指定したコマでの、追いかけた物との位置の関係を保つ（物が大きくなれば、間も広がる）。
 * 相手が出ていない時間の点は作らない。重なる時間が無ければ null。
 * @param {any[]} results @param {{timesUs: number[], ref: number, frame: {width: number, height: number}, source: any, picture: {width: number, height: number},
 *   seq: {width: number, height: number}, fit: 'contain'|'cover', target: any}} o timesUs はタイムラインの時刻。source は追いかけた場面
 */
export function followKeyframes(results, o) {
  const at = results[o.ref], target = o.target;
  const place = r => {
    const map = mapper(o.source, o.picture, o.seq, o.fit, o.timesUs[r.index]);
    const p = map.toSeq((r.box.x + r.box.width / 2) / o.frame.width, (r.box.y + r.box.height / 2) / o.frame.height);
    return { ...p, size: r.scale * map.state.scaleX };
  };
  const ref = place(at), own = layerState(target, o.timesUs[o.ref], o.seq);
  const list = results.map(r => {
    if (!r || o.timesUs[r.index] < target.timelineStartUs || o.timesUs[r.index] >= target.timelineEndUs) return undefined;
    if (!r.found) return r;
    const p = place(r), s = p.size / ref.size;
    return { ...r, box: { x: p.x + (own.positionX + o.seq.width / 2 - ref.x) * s - o.seq.width / 2, y: p.y + (own.positionY + o.seq.height / 2 - ref.y) * s - o.seq.height / 2, width: 0, height: 0 }, scale: s, angle: 0 };
  });
  if (!list.some(r => r && r.found)) return null;
  const k = toKeyframes(list, { timesUs: o.timesUs, originUs: target.timelineStartUs });
  return { position: k.position, scale: k.scale.map(p => ({ ...p, x: clampScale(p.x * own.scaleX), y: clampScale(p.y * own.scaleY) })) };
}
