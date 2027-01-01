// Google ドライブの欄の上の「状態のカード」に出す内容を決める（純粋な関数。DOM に触らない）。
// 決まり: 送れた・そろったと分かるときだけ、そう言う。動き（丸と四角）は、実際に送っている間だけ。
import { cloudKind } from './drive-state.js';

/** @typedef {'ok'|'wait'|'busy'|'none'} Dot */

/**
 * @param {{cloudShown: boolean, cloudText: string, saveText: string, saveBad: boolean, editLine: string, hasEdit: boolean,
 *   total: number, unsent: number, unsentBytes: number, unsure: number, sending: boolean, auto: boolean}} i
 *   editLine: 「ドライブの状態」の「編集データ: …」の 1 行
 * @returns {{head: string, rows: [Dot, string, string][], nodes: number[], flowEdit: boolean, flowMedia: boolean, marks: number[], canSend: boolean}}
 */
export function cardModel(i) {
  const kind = i.cloudShown ? cloudKind(i.cloudText) : null;
  /** @type {[Dot, string, string]} */
  const local = i.saveBad ? ['wait', 'この端末', '保存できません']
    : i.saveText.startsWith('保存しました') ? ['ok', 'この端末', '保存済み']
      : i.saveText.startsWith('保存しています') ? ['busy', 'この端末', '保存中…'] : ['none', 'この端末', '編集はまだありません'];
  const simple = (/** @type {string} */ head, /** @type {Dot} */ dot, /** @type {string} */ value) =>
    ({ head, rows: /** @type {[Dot, string, string][]} */ ([local, [dot, 'ドライブ', value]]), nodes: [1], flowEdit: false, flowMedia: false, marks: /** @type {number[]} */ ([]), canSend: false });
  if (kind === null || kind === 'no-id') return simple(i.saveText.startsWith('保存しました') ? 'この端末だけに保存しています' : 'ドライブはまだ使っていません', 'none', '使っていない');
  if (kind === 'paused') return simple('このプロジェクトは同期オフです', 'none', '使っていない');
  if (kind === 'nas') return simple('保存先は NAS です（準備中）', 'none', '使っていない');
  if (kind === 'offline') return simple('ネットにつながっていません', 'wait', '送れない');
  if (kind === 'login') return simple('ログインすると、ドライブに保存します', 'wait', '未ログイン');
  if (kind === 'logging-in') return simple('ログインしています…', 'busy', 'ログイン中…');
  if (kind === 'preparing') return simple('ログインの準備をしています…', 'busy', '準備中…');
  if (kind === 'script-failed') return simple('ログインの準備ができませんでした', 'wait', '未接続');
  if (kind === 'local-failed') return simple('この端末に保存できていません', 'wait', 'まだ送っていない');

  // ここからは、ログインしている
  const line = i.editLine.replace('編集データ: ', '');
  const editSaved = kind === 'saved' || kind === 'sent' || (kind === 'ready' && line.startsWith('保存済み'));
  const editSending = kind === 'sending' || kind === 'waiting' || kind === 'held' || kind === 'local-saving';
  /** @type {[Dot, string, string]} */
  const edit = editSending ? ['busy', '編集の内容', '送信中…']
    : kind === 'conflict' ? ['wait', '編集の内容', 'ぶつかった']
      : kind === 'failed' || kind === 'unknown' ? ['wait', '編集の内容', '送れていない']
        : editSaved ? ['ok', '編集の内容', line.startsWith('保存済み') ? line : '保存済み']
          : !i.hasEdit ? ['none', '編集の内容', '編集を開いていません'] : ['wait', '編集の内容', 'まだ送っていない'];
  const count = 'あと ' + i.unsent + ' 個' + (i.unsentBytes ? '（' + size(i.unsentBytes) + '）' : '');
  /** @type {[Dot, string, string]} */
  const media = i.sending ? ['busy', '動画・音・写真', '送信中…']
    : !i.total ? ['none', '動画・音・写真', 'ありません']
      : i.unsent ? ['wait', '動画・音・写真', count]
        : i.unsure ? ['busy', '動画・音・写真', '確かめています…'] : ['ok', '動画・音・写真', '全部ドライブにある'];
  const all = editSaved && !i.sending && !i.unsent && !i.unsure;
  const head = kind === 'conflict' ? '別の端末の内容とぶつかりました'
    : kind === 'failed' || kind === 'unknown' ? 'ドライブに送れていません'
      : i.sending ? '素材を送っています。画面は閉じないでください'
        : editSending ? '編集の内容を送っています'
          : !i.hasEdit ? 'ドライブに接続しています'
            : i.unsent ? (i.auto ? '素材を順にドライブへ送ります' : 'ほかの端末で続きを作るには、あと少し')
              : all ? 'ほかの端末で続きを作れます' : 'ドライブに接続しています';
  return {
    head, rows: [edit, media], nodes: all ? [1, 2, 3] : editSaved || i.sending ? [1, 2] : [1],
    flowEdit: editSending && kind !== 'held' && kind !== 'local-saving', flowMedia: i.sending,
    marks: all ? [2, 3] : editSaved ? [2] : [], canSend: !i.sending && i.unsent > 0
  };
}
/** @param {number} b */
const size = b => (b < 1e6 ? Math.max(1, Math.round(b / 1000)) + ' KB' : b < 1e9 ? Math.round(b / 1e6) + ' MB' : (b / 1e9).toFixed(1) + ' GB');
