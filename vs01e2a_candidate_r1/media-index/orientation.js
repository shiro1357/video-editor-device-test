// tkhd（と mvhd）の変換行列から、動画の向き（Project Model v1 の sourceOrientation）を求める。
// 対応するのは回転だけの4種類（0・90・180・270度、時計回り）。それ以外（鏡像・拡大縮小・斜め・射影）は推測せず unsupported を返す。
// 時刻表（index）には入れず、buildVideoIndex の diagnostics にだけ入れる。
//
// ISO/IEC 14496-12 の行列はファイル上で a, b, u, c, d, v, x, y, w の順。点 (p, q) は
//   p' = a·p + c·q + x、 q' = b·p + d·q + y   （a〜d・x・y は 16.16、u・v は 2.30 で 0、w は 2.30 で 1）
// に移る。画面の縦軸は下向きなので、(a, b, c, d) = (0, 1, −1, 0) は「右向き → 下向き」＝時計回り 90 度。

const ONE_16 = 0x10000;
const ONE_30 = 0x40000000;
/** @type {Record<string, 'normal'|'rotate-90'|'rotate-180'|'rotate-270'>} */
const ROTATIONS = {
  '1,0,0,1': 'normal',
  '0,1,-1,0': 'rotate-90',
  '-1,0,0,-1': 'rotate-180',
  '0,-1,1,0': 'rotate-270'
};

/**
 * @typedef {{status: 'supported', sourceOrientation: 'normal'|'rotate-90'|'rotate-180'|'rotate-270', tkhdMatrix: number[], mvhdMatrix: number[]|null}} OrientationSupported
 * @typedef {{status: 'unsupported', reason: string, tkhdMatrix: number[]|null, mvhdMatrix: number[]|null}} OrientationUnsupported
 */

/**
 * 行列の回転・拡大縮小の部分（a, b, c, d と u, v, w）を調べる。移動（x, y）は向きに関係しないので見ない。
 * @param {number[]} m
 * @returns {string|null} ROTATIONS のキー（回転だけなら）。そうでなければ null
 */
function rotationKey(m) {
  const [a, b, u, c, d, v, , , w] = m;
  if (u !== 0 || v !== 0 || w !== ONE_30) return null;
  for (const x of [a, b, c, d]) if (x !== 0 && x !== ONE_16 && x !== -ONE_16) return null;
  const key = [a, b, c, d].map(x => x / ONE_16).join(',');
  return key in ROTATIONS ? key : null;
}

/**
 * @param {number[]|null} tkhdMatrix 映像トラックの tkhd の行列（9個）
 * @param {number[]|null} mvhdMatrix mvhd の行列（9個）。回転・拡大縮小の部分が単位行列でなければ unsupported
 * @returns {OrientationSupported|OrientationUnsupported}
 */
export function orientationFromMatrices(tkhdMatrix, mvhdMatrix) {
  const t = Array.isArray(tkhdMatrix) && tkhdMatrix.length === 9 ? tkhdMatrix.slice() : null;
  const mv = Array.isArray(mvhdMatrix) && mvhdMatrix.length === 9 ? mvhdMatrix.slice() : null;
  if (!t) return { status: 'unsupported', reason: 'tkhd の行列が読めない', tkhdMatrix: null, mvhdMatrix: mv };
  if (mv && rotationKey(mv) !== '1,0,0,1') return { status: 'unsupported', reason: 'mvhd の行列が単位行列でない（合成しない）', tkhdMatrix: t, mvhdMatrix: mv };
  const key = rotationKey(t);
  if (key === null) return { status: 'unsupported', reason: 'tkhd の行列が回転だけの4種類（0・90・180・270度）のどれでもない', tkhdMatrix: t, mvhdMatrix: mv };
  return { status: 'supported', sourceOrientation: ROTATIONS[key], tkhdMatrix: t, mvhdMatrix: mv };
}
