// 命令を当てる前に、当てたあとの編集を再生・書き出しできるかを調べる（VS-81）。編集データは変えない。
// 例: BGM を同じ位置に貼る（BGM は重ねられない）、効果音を重ねすぎる。
import { COMMANDS_V5 } from '../edit-core/index.js';
import { anyProjectToPlaylist } from '../playback/index.js';
import { messageFor } from '../editor/messages.js';

const playable = (/** @type {any} */ p) => {
  try { anyProjectToPlaylist(p, { sourceKeyOf: a => a.id }); return null; } catch (err) { const e = /** @type {any} */ (err); return e.code === 'PLAYLIST_EMPTY' ? null : e; }
};
/**
 * 使えない理由の文。使える（か、命令そのものが断られる＝理由は命令の側が出す）なら null。
 * @param {string} name @param {any} input @returns {Promise<string|null>}
 */
export async function blockedReason(name, input) {
  const w = /** @type {any} */ (window), e = w.__editorPage.get();
  if (!e) return null;
  const project = e.session.project;
  const info = project.schemaVersion === 1 ? await w.__editorV5.audioInfo() : null;
  if (info === undefined || w.__editorPage.get() !== e) return null;
  let next;
  try { next = /** @type {any} */ (COMMANDS_V5)[name](project, info ? { ...input, migration: { audioStreamsByAsset: info } } : input).project; } catch (_) { return null; }
  const after = playable(next);
  if (!after || playable(project)) return null;
  if (after.details?.reason === 'bgm-overlap') return 'BGM は重ねて置けません。空いている位置に再生位置を動かしてから貼ってください。';
  return 'この操作の形は、まだ再生と書き出しが対応していません。' + messageFor(after.code);
}
