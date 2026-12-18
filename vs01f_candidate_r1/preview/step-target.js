// 「1コマ進む／戻る」の移動先を決める（確認用ページのボタン用）。
// 基準は、待っている依頼があればそのコマ、なければ今の位置。移動中・待っている間に押した分も数えるため（連打）。
// 端（コマ 0 と最後のコマ）より先へは行かず、何もしないときは null を返す（範囲外の依頼を作らない）。

/**
 * @param {{targetFrameIndex?: number, positionFrameIndex: number}} state controller.getState() の値
 * @param {number} delta +1（進む）または -1（戻る）
 * @param {number} lastFrameIndex 最後のコマの番号
 * @returns {number|null}
 */
export function stepTargetFrame(state, delta, lastFrameIndex) {
  const base = typeof state.targetFrameIndex === 'number' ? state.targetFrameIndex : state.positionFrameIndex;
  const next = base + delta;
  if (next < 0 || next > lastFrameIndex) return null;
  return next;
}
