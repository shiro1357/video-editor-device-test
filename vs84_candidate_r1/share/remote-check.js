// 開いた編集より、ドライブの方が新しくなっていないかを調べる（VS-61）。読むだけで、何も書かない。editor/cloud-control.js から呼ぶ（VS-66-share）。
// 同期の係（cloud-store/sync.js）は、送るときに版を比べる。送る前に開いただけでは気づかないので、開いたときに呼ぶための部品。

/**
 * @typedef {'same'|'changed'|'missing'|'exists'|'not-uploaded'|'unknown'} RemoteState
 *   same: 最後に合わせた版のまま。changed: 版が違う（別の端末の保存。この端末の送信の返事を受け取れなかったときもこうなる）。
 *   missing: 合わせていたファイルが無い。exists: 控えは無いが、同じ編集のファイルがある。not-uploaded: ドライブにまだ無い。unknown: 分からない。
 *
 * @param {{storage: {list: (i: {projectId: string}) => Promise<any>}, projectId: string, link: {id: string, version: string}|null}} i
 * @returns {Promise<{status: string, state?: RemoteState, modifiedAt?: string|null, others?: number}>}
 *   status が 'ok' でなければ、一覧の失敗の名前（login-required・network など）。others: 合わせているもの以外の、同じ編集のファイルの数（別に残したものは数えない）。
 */
export async function checkRemote(i) {
  const l = await i.storage.list({ projectId: i.projectId });
  if (l.status !== 'ok') return { status: l.status };
  const entries = l.entries, mine = i.link ? entries.find((/** @type {any} */ e) => e.id === /** @type {any} */ (i.link).id) : null;
  const others = entries.filter((/** @type {any} */ e) => !e.copy && e !== mine);
  const result = (/** @type {RemoteState} */ state, /** @type {any} */ e = null) => ({ status: 'ok', state, modifiedAt: e ? e.modifiedAt : null, others: others.length });
  if (!i.link) return others.length ? result('exists', others[0]) : result(l.complete ? 'not-uploaded' : 'unknown');
  if (!mine) return result(l.complete ? 'missing' : 'unknown');
  if (mine.version === null) return result('unknown', mine);
  return result(mine.version === i.link.version ? 'same' : 'changed', mine);
}
