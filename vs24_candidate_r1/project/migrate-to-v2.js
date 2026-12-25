// 編集データを、番号 1 から番号 2（v1.1）へ移す。元のデータは書き換えない。仕様: docs/design/project-model-v1.1.md §4
// 番号 1 では「映像クリップの音は、同じ元動画の同じ区間の埋め込み音声」（D-051・D-058）。その音を、音のクリップとして書き出す。
// 動画ごとの音の情報は、呼ぶ側が渡す（ここでは動画を開かない）。revision は変えない（移すことだけでは確定しない。続けて行う命令が 1 進める）。

import { ProjectError } from './errors.js';
import { validateProject } from './validate-project.js';
import { validateProjectV2 } from './validate-project-v2.js';
import { deepFreeze } from './deep-freeze.js';
import { newGroupId, originalAudioTrack, rebuildLinkedAudio, sameValue } from './linked-audio.js';

export const MIGRATION_ERROR_CODES = Object.freeze(['PROJECT_INVALID', 'AUDIO_INFO_MISSING', 'AUDIO_INFO_CONFLICT', 'MIGRATION_UNSUPPORTED']);

/** @param {string} code @param {string} msg @param {Record<string, unknown>} [d] */
const fail = (code, msg, d) => new ProjectError(/** @type {any} */ (code), msg, d);

/**
 * @param {unknown} project 番号 1 の編集データ
 * @param {{audioStreamsByAsset: Record<string, any[]>}} o 動画の素材の ID → 音のストリームの情報（Project Model v1 §4.3 の形）。音の無い動画は []。
 *   durationUs は、動画の時刻 0 から音の終わりまで。
 * @returns {any} 番号 2 の編集データ（深く freeze 済み。検査に合格したもの）
 */
export function migrateProjectToV2(project, o) {
  const v = validateProject(project);
  if (!v.valid) throw fail('PROJECT_INVALID', '番号 1 の検査に通らない: ' + v.errors.slice(0, 5).map(e => e.code + ' ' + e.path).join(', '), { errors: v.errors.slice(0, 20) });
  const info = o && o.audioStreamsByAsset;
  const draft = JSON.parse(JSON.stringify(project));
  draft.schemaVersion = 2;
  draft.renderSemanticsVersion = 2;
  for (const a of draft.assets) {
    if (a.kind !== 'video') continue;
    const given = info && typeof info === 'object' && Object.prototype.hasOwnProperty.call(info, a.id) ? info[a.id] : undefined;
    if (given === undefined && a.audioStreams.length > 0) continue;
    if (!Array.isArray(given)) throw fail('AUDIO_INFO_MISSING', '素材 ' + a.id + ' の音の情報が無い（音の無い動画は [] を渡す）', { assetId: a.id });
    const copy = JSON.parse(JSON.stringify(given));
    if (a.audioStreams.length > 0 && !sameValue(a.audioStreams, copy)) throw fail('AUDIO_INFO_CONFLICT', '素材 ' + a.id + ' に書いてある音の情報と違う', { assetId: a.id });
    a.audioStreams = copy;
  }
  for (const s of draft.sequences) {
    // 今の再生・書き出しが断る形は、どう鳴っていたかが決まらないので移さない（元のデータはそのまま残る）
    const main = s.videoTracks[0];
    const why = !main ? '映像トラックが無い' : main.enabled !== true ? '最初の映像トラックが無効' : s.audioTracks.length > 0 ? '番号 1 なのに音声トラックがある'
      : s.videoTracks.slice(1).some((/** @type {any} */ t) => t.clips.length > 0) ? '2 本目以降の映像トラックにクリップがある'
        : main.clips.some((/** @type {any} */ c) => c.kind === 'video' && c.sourceOutUs - c.sourceInUs !== c.timelineEndUs - c.timelineStartUs) ? '1 倍でない速さのクリップがある' : null;
    if (why) throw fail('MIGRATION_UNSUPPORTED', why, { sequenceId: s.id });
    s.primaryVideoTrackId = main.id;
    for (const t of s.videoTracks.slice(1)) t.followMode = 'follow-main';
    s.textTracks = [];
    // 番号 1 の組には音が無い（音声トラックが無い）ので、付け直す
    for (const c of main.clips) delete c.linkedGroupId;
    for (const c of main.clips) {
      if (c.kind === 'video' && draft.assets.find((/** @type {any} */ a) => a.id === c.assetId).audioStreams.length > 0) c.linkedGroupId = newGroupId(s, 'g-' + c.id);
    }
    originalAudioTrack(s);
    rebuildLinkedAudio(s, draft.assets);
  }
  const r = validateProjectV2(draft);
  if (!r.valid) throw fail('PROJECT_INVALID', '移した結果が検査に通らない: ' + r.errors.slice(0, 5).map(e => e.code + ' ' + e.path).join(', '), { errors: r.errors.slice(0, 20) });
  return deepFreeze(draft);
}
