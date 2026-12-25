// 端末の OS の見分け（ここ 1 か所）と、HEVC の動画を開いてよいか（D-075）。navigator は外から渡せる。
// 【大事】Windows では HEVC を解読しない（この PC の GPU の障害の記録があるため。CLAUDE.md §2）。OS が分からないときも、Windows かもしれないので開かない。

/** Windows のしるしがあるか（書き出しの部品 app/export/support.js と共用）。 @param {any} nav */
export function isWindows(nav) {
  const n = nav || {}, hint = n.userAgentData && n.userAgentData.platform;
  return /^win/i.test(hint || '') || /Windows/i.test(n.userAgent || '') || /^win/i.test(n.platform || '');
}

/**
 * OS の見分け（tools/hevc_probe/core.js の detectOs と同じ決まり）。Windows のしるしが 1 つでもあれば windows（iPad のふりをする設定でも通さない）。
 * iPad の Safari は Mac と名乗るので、タッチの点数で見分ける。分からなければ unknown。
 * @param {any} nav @returns {'windows'|'ipados'|'ios'|'macos'|'android'|'linux'|'unknown'}
 */
export function detectOs(nav) {
  const n = nav || {}, ua = String(n.userAgent || ''), p = String(n.platform || ''), d = String((n.userAgentData && n.userAgentData.platform) || '');
  if (isWindows(n) || /Win64|WOW64/i.test(ua)) return 'windows';
  // iPad のブラウザーに userAgentData は無い。あるのに iPad と名乗っていれば、ふりをしている
  if (d && (/\biPad\b/.test(ua) || p === 'iPad')) return 'unknown';
  if (/\biPad\b/.test(ua) || p === 'iPad') return 'ipados';
  if (/\biPhone\b|\biPod\b/.test(ua)) return 'ios';
  if (/Macintosh/.test(ua) && p === 'MacIntel') return !d && Number(n.maxTouchPoints) > 1 ? 'ipados' : 'macos';
  if (/Android/.test(ua)) return 'android';
  if (/Linux|CrOS/.test(ua)) return 'linux';
  return 'unknown';
}

/** HEVC の動画を開いてよい OS か。だめなら、解読器を作るのも、解読できるかを聞くのもしない。 @param {any} [nav] */
export function mayOpenHevc(nav = globalThis.navigator) {
  const os = detectOs(nav);
  return os !== 'windows' && os !== 'unknown';
}
