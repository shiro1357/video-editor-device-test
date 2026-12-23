// オフライン準備の状態の決め方と、画面に出す文言。
/**
 * @typedef {{kind: 'unsupported'|'none'|'installing'|'ready'|'incomplete'|'update'|'error', reason?: string|null, version?: string|null, cached?: number|null, total?: number|null, repair?: 'running'|'offline'|'failed'|'version'|null}} ShellState
 */

/** Service Worker が使えるかを、環境から調べる。理由を返す（使える場合 ok: true）。 */
export function detectSupport(env) {
  const nav = env && env.navigator;
  if (!nav || !('serviceWorker' in nav) || !nav.serviceWorker) return { ok: false, reason: 'このブラウザーに Service Worker がありません（古いブラウザー・Private ブラウズ・設定で無効、のどれかのことがあります）' };
  if (env.isSecureContext === false) return { ok: false, reason: 'https（または localhost）で開かれていないため使えません' };
  return { ok: true, reason: null };
}

/** 登録の状態から、準備の状態を決める。first install の「待ち」は更新ではない（active が無い間は installing 扱い）。 */
export function stateFromRegistration(reg) {
  if (!reg) return { kind: 'none' };
  if (reg.waiting && reg.active) return { kind: 'update' };
  if (reg.installing || reg.waiting) return { kind: 'installing' };
  if (reg.active) return { kind: 'ready' };
  return { kind: 'none' };
}

/** 動いている版の返事（版・保存数）を足す。保存数が一覧の数より少なければ「準備できた」にしない。 @param {ShellState} base @param {any} st @returns {ShellState} */
export function withStatus(base, st) {
  if (!st) return base;
  const s = { ...base, version: st.version, cached: st.cached, total: st.total };
  return s.kind === 'ready' && st.cached < st.total ? { ...s, kind: 'incomplete' } : s;
}

/** 足りないときの続きの文（取り直しの様子ごと）。 */
const REPAIR_TEXT = Object.freeze({
  running: '足りない分を取り直しています…',
  offline: 'このままではオフラインで開けないことがあります。ネットにつなぐと、足りない分だけを取り直します',
  failed: '取り直せませんでした。ネットにつないで「新しい版を確認する」を押すと、もう一度試します',
  version: 'サーバーの版が変わったので、足りない分だけの取り直しはできません。「新しい版を確認する」を押して、新しい版に切り替えてください'
});

/** @param {ShellState} s */
export function describeShellState(s) {
  const counts = s.cached != null && s.total != null ? `（${s.cached}/${s.total} 件・版 ${s.version}）` : '';
  switch (s.kind) {
    case 'unsupported': return '使えない: ' + (s.reason || '理由は分かりません');
    case 'none': return '未準備';
    case 'installing': return '準備中';
    case 'ready': return '準備できた' + counts;
    case 'incomplete': return '準備が足りない' + counts + '。' + REPAIR_TEXT[s.repair || 'offline'];
    case 'update': return '更新あり（新しい版があります。切り替えるまで、いまの版のままです）';
    case 'error': return '使えない: 登録に失敗しました（' + (s.reason || '理由は分かりません') + '）';
    default: return '不明';
  }
}
