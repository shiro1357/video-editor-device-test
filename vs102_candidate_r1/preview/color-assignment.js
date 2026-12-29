// 色の手動指定（VS-01h-color-assign、D-035）。純粋な関数だけ（DOM・保存・通信に触れない。ほかのフォルダーも import しない）。
// 動画に色の情報が「丸ごと」無いときだけ、利用者が明示した BT.709・限定／フルを、時刻表の colorDecision（user-assigned）に写す。
// 色を推測しない: 自動の既定値は無い。指定が無ければ何もしない。動画に書かれていた証拠（colorMetadata）は変えない。
// 画面に出る色が正確かどうかは、これでは確かめられない（利用者の宣言を記録するだけ）。

/** 指定の固定の説明文（ファイル名・パスを入れない）。 */
export const COLOR_OVERRIDE_NOTE = 'ユーザーが BT.709 として指定した（動画には色の情報が書かれていなかった）';

const FIELDS = ['primaries', 'transfer', 'matrix', 'range'];
const HDR_TRANSFERS = ['smpte2084', 'arib-std-b67'];
const isObj = (/** @type {any} */ v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * 色の指定ができる動画か。次をすべて満たすときだけ true。
 *  - colorDecision.decision が unresolved
 *  - primaries・transfer・matrix・range がすべて unknown で、sourceMetadataPresent が false（colr にも SPS にも色の記述が無い）
 *  - ビット深度が分かる
 *  - transfer が HDR（smpte2084・arib-std-b67）ではない
 * evidence（時刻表づくりの診断 diagnostics.color）を渡したときは、さらに「読めない colr・読めない SPS・食い違いが 1 つも無い」ことも求める
 * （nclx ではない colr は sourceMetadataPresent に数えられないので、時刻表だけでは「丸ごと無い」と区別できないため）。
 * @param {any} index
 * @param {any} [evidence]
 * @returns {boolean}
 */
export function canAssignColor(index, evidence) {
  if (!isObj(index)) return false;
  const cd = index.colorDecision, cm = index.colorMetadata;
  if (!isObj(cd) || !isObj(cm)) return false;
  if (cd.decision !== 'unresolved') return false;
  if (cm.sourceMetadataPresent !== false) return false;
  for (const k of FIELDS) { if (cm[k] !== 'unknown' || cd[k] !== 'unknown') return false; }
  if (!(typeof cm.bitDepth === 'number' && Number.isSafeInteger(cm.bitDepth) && cm.bitDepth > 0)) return false;
  if (HDR_TRANSFERS.includes(cm.transfer) || HDR_TRANSFERS.includes(cd.transfer)) return false;
  if (evidence !== undefined && evidence !== null) {
    if (!isObj(evidence)) return false;
    for (const k of ['unreadableColr', 'spsErrors', 'conflicts']) { if (Array.isArray(evidence[k]) && evidence[k].length > 0) return false; }
  }
  return true;
}

/** 範囲の指定（limited／full）が正しい形か。 @param {any} a */
export function isValidAssignment(a) {
  return isObj(a) && Object.keys(a).length === 1 && (a.range === 'limited' || a.range === 'full');
}

/**
 * 指定を反映した時刻表（コピー）を返す。元の index は書き換えない。colorMetadata は変えない。
 * @param {any} index
 * @param {{range: 'limited'|'full'}} assignment
 * @param {any} [evidence] canAssignColor に渡す（あれば）
 * @returns {any}
 */
export function applyColorAssignment(index, assignment, evidence) {
  if (!isValidAssignment(assignment) || !canAssignColor(index, evidence)) {
    const e = /** @type {Error & {code?: string}} */ (new Error('この動画には色を指定できません'));
    e.code = 'COLOR_NOT_ASSIGNABLE';
    throw e;
  }
  const copy = JSON.parse(JSON.stringify(index));
  copy.colorDecision = { decision: 'user-assigned', primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', range: assignment.range, overrideNote: COLOR_OVERRIDE_NOTE };
  return copy;
}
