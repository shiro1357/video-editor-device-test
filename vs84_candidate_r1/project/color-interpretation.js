// 時刻表（Media Index）の色の記録から、Project Model の colorInterpretation（要約の分類）を決める。
// 仕様: render-plan-v1 §2.2、media-index-v1 §3。推測しない（拡張子・コーデック・端末から決めない）。

/**
 * @typedef {'rec709-sdr'|'hdr-pq'|'hdr-hlg'|'unknown'} VideoColorInterpretation
 */

/**
 * rec709-sdr: decision が metadata-confirmed か user-assigned で、primaries・transfer・matrix がすべて bt709、range が limited か full、ビット深度が分かる。
 * hdr-pq: transfer が smpte2084。hdr-hlg: transfer が arib-std-b67。それ以外は unknown。
 * @param {{colorMetadata?: any, colorDecision?: any}|null|undefined} index
 * @returns {VideoColorInterpretation}
 */
export function colorInterpretationFromIndex(index) {
  const cd = index && index.colorDecision, cm = index && index.colorMetadata;
  if (!cd || typeof cd !== 'object' || !cm || typeof cm !== 'object') return 'unknown';
  if (cd.transfer === 'smpte2084') return 'hdr-pq';
  if (cd.transfer === 'arib-std-b67') return 'hdr-hlg';
  const bitDepthKnown = typeof cm.bitDepth === 'number' && Number.isSafeInteger(cm.bitDepth) && cm.bitDepth > 0;
  if ((cd.decision === 'metadata-confirmed' || cd.decision === 'user-assigned') &&
      cd.primaries === 'bt709' && cd.transfer === 'bt709' && cd.matrix === 'bt709' &&
      (cd.range === 'limited' || cd.range === 'full') && bitDepthKnown) {
    return 'rec709-sdr';
  }
  return 'unknown';
}

/**
 * unknown になった理由を、値が「無い・食い違う」（unknown）のか「分かるが v1 が対応しない」（unsupported）のかに分ける。
 * primaries・transfer・matrix・range がすべて unknown 以外で、ビット深度も分かるなら unsupported。
 * @param {{colorMetadata?: any, colorDecision?: any}|null|undefined} index
 * @returns {'unknown'|'unsupported'}
 */
export function classifyUnknownColor(index) {
  const cd = index && index.colorDecision, cm = index && index.colorMetadata;
  if (!cd || typeof cd !== 'object' || !cm || typeof cm !== 'object') return 'unknown';
  const vals = [cd.primaries, cd.transfer, cd.matrix, cd.range];
  const allKnown = vals.every(v => typeof v === 'string' && v !== '' && v !== 'unknown');
  const bitDepthKnown = typeof cm.bitDepth === 'number' && Number.isSafeInteger(cm.bitDepth) && cm.bitDepth > 0;
  return allKnown && bitDepthKnown ? 'unsupported' : 'unknown';
}
