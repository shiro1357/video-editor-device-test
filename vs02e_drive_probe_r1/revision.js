// 版の比べ方（上書きのぶつかりの判定）。DOM を使わない。
// headRevisionId が取れればそれ。取れなければ version と modifiedTime の両方。片方の端末でだけ取れた場合などは「分からない」として書かせない。

const str = (/** @type {any} */ v) => (typeof v === 'string' && v !== '' ? v : null);

/** @param {any} meta @returns {{basis: 'headRevisionId'|'version+modifiedTime'|'none', key: string}} */
export function revisionOf(meta) {
  const head = str(meta && meta.headRevisionId); if (head) return { basis: 'headRevisionId', key: head };
  const v = str(meta && meta.version), m = str(meta && meta.modifiedTime);
  return v && m ? { basis: 'version+modifiedTime', key: v + ' ' + m } : { basis: 'none', key: '' };
}

/** @param {{basis: string, key: string}|null|undefined} known @param {{basis: string, key: string}} now @returns {'same'|'different'|'unknown'} */
export function compareRevision(known, now) {
  if (!known || known.basis === 'none' || now.basis === 'none' || known.basis !== now.basis) return 'unknown';
  return known.key === now.key ? 'same' : 'different';
}
