// 「JSONを保存」: Object URL を作ってダウンロードを始め、一定の時間（SAVE_URL_REVOKE_MS）がたってから解放する。
// iPad で保存の確認画面に時間がかかっても、ダウンロード用の URL がすぐ無効にならないようにするため。
// 解放までの間は、記帳の「残っている Object URL」に 1 つ入る。DOM には触らない（リンクの作成とクリックは createAnchor が行う）。
import { SAVE_URL_REVOKE_MS } from './constants.js';

/**
 * @param {{
 *   text: string, filename: string,
 *   resources: import('./resources.js').ResourceScope,
 *   createAnchor: (a: {url: string, filename: string}) => void,
 *   onRevoked?: () => void,
 *   delayMs?: number
 * }} o
 * @returns {{url: string, pending: () => boolean}}
 */
export function startJsonDownload(o) {
  const url = o.resources.createObjectURL(new Blob([o.text], { type: 'application/json' }));
  let pending = true;
  try {
    o.createAnchor({ url, filename: o.filename });
  } catch (e) {
    pending = false;
    o.resources.revokeObjectURL(url); // 始められなかったときは、すぐ解放する
    throw e;
  }
  o.resources.setTimeout(() => {
    pending = false;
    o.resources.revokeObjectURL(url);
    if (o.onRevoked) o.onRevoked();
  }, typeof o.delayMs === 'number' ? o.delayMs : SAVE_URL_REVOKE_MS);
  return { url, pending: () => pending };
}
