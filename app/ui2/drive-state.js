// ドライブの保存状態を、上の帯の短い言葉にする（VS-54）。純粋な関数。
// 今の部品が画面に書いた文（#cloudStatus・#saveStatus）を読む。見分けに使う文は、今の部品の cloudText から作る（文が変わっても追いかける）。
// 決まり: 保存できたと分かるとき以外は、「保存済み」と出さない。
import { cloudText, LOGIN_TOP } from '../editor/cloud-text.js';

const KINDS = ['no-id', 'logging-in', 'offline', 'preparing', 'script-failed', 'login', 'ready', 'held', 'local-saving', 'local-failed', 'conflict', 'waiting', 'sending', 'sent', 'saved', 'failed', 'unknown', 'nas', 'paused'];
/** @param {string} kind @param {string|null} [loginResult] */
const textOf = (kind, loginResult = null) => cloudText(/** @type {any} */ ({ kind, unsent: false, reason: null, sentAt: null, verified: true, conflict: null, granted: false, loginResult, left: false, localSaved: false }), 0).text;
/** 文の始まり → 状態。長いものから比べる（「保存しました」に時刻が付くなど）。 */
const TABLE = [...KINDS.map(k => [textOf(k), k]), ...Object.keys(LOGIN_TOP).map(r => [textOf('login', r), 'login'])].sort((a, b) => b[0].length - a[0].length);
/** @param {string} text */
export const cloudKind = text => (TABLE.find(([t]) => text.startsWith(t)) || [null, null])[1];

/**
 * @param {{cloudShown: boolean, cloudText: string, saveText: string, saveBad: boolean, unsent?: number, sending?: boolean}} i unsent: ドライブに無い素材の数。sending: 素材を送っている途中
 * @returns {{state: 'off'|'materials'|'saving'|'saved'|'login'|'logging-in'|'conflict'|'failed'|'local-failed'|'idle', label: string}}
 */
export function driveState(i) {
  const local = i.saveText.startsWith('保存しました') ? 'saved' : i.saveText.startsWith('保存しています') ? 'saving' : i.saveBad ? 'bad' : 'none';
  /** @param {any} state @param {string} label */
  const r = (state, label) => ({ state, label });
  if (i.saveBad && i.saveText.startsWith('別の画面')) return r('conflict', 'ぶつかった');
  if (local === 'bad') return r('local-failed', '端末に保存できません');
  const off = (/** @type {string} */ label) => (local === 'saving' ? r('saving', '保存中') : r('off', label));
  /** 編集の内容は送れている（または接続中）。素材の様子も見る。 @param {any} state @param {string} label */
  const linked = (state, label) => (i.sending ? r('saving', 'ドライブへ送信中') : i.unsent ? r('materials', 'ドライブ: 素材があと ' + i.unsent + ' 個') : r(state, label));
  const kind = i.cloudShown ? cloudKind(i.cloudText) : null;
  switch (kind) {
    case 'sent': case 'saved': return linked('saved', '✓ ドライブに保存済み');
    case 'local-saving': case 'sending': case 'waiting': case 'held': return r('saving', '保存中');
    case 'logging-in': return r('logging-in', 'ログイン中…');
    case 'login': return r('login', 'ドライブ: ログインしてね');
    case 'conflict': return r('conflict', 'ぶつかった');
    case 'failed': case 'unknown': return r('failed', 'ドライブに送れていない');
    case 'nas': return local === 'saving' ? r('saving', '保存中') : r('off', 'NAS 準備中・端末に保存');
    case 'paused': return local === 'saving' ? r('saving', '保存中') : r('off', '同期オフ・端末に保存');
    case 'script-failed': return r('failed', 'ログインの準備ができない');
    case 'local-failed': return r('local-failed', '端末に保存できません');
    case 'ready': return linked('idle', 'ドライブに接続中');
    case 'offline': return off('ネット未接続');
    case 'preparing': return off('ドライブ: 準備中');
    case 'no-id': return off('ドライブ: 設定が必要');
    default: return off('ドライブ: 使っていない');
  }
}
