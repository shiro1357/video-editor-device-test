// storageRef（素材の置き場所の鍵）と MediaIndexRef.ref（時刻表の置き場所の鍵）の検査。
// 中身は解釈しない文字列として扱う。ただし、パスや URL らしいもの（仕様 project-model-v1 §4.1・media-index-v1 §2 が禁止）は拒否する。
// 例: "media-store:asset-video-1" は通す（独自の名前空間の鍵として扱う）。

const URL_LIKE_SCHEMES = ['file', 'http', 'https', 'blob', 'data', 'filesystem', 'ftp', 'ws', 'wss', 'content', 'javascript', 'about', 'chrome', 'chrome-extension', 'moz-extension', 'safari-extension', 'capacitor', 'ms-appx', 'ms-appdata'];

/**
 * 文字列が不透明な鍵として使えないなら理由を返す。使えるなら null。
 * @param {unknown} value
 * @returns {string|null}
 */
export function opaqueRefProblem(value) {
  if (typeof value !== 'string' || value.length === 0) return '空でない文字列でない';
  if (value.trim() !== value || value.trim() === '') return '前後に空白がある';
  if (/[\u0000-\u001f\u007f]/.test(value)) return '制御文字を含む';
  const lower = value.toLowerCase();
  const m = /^([a-z][a-z0-9+.-]*):/.exec(lower);
  if (m && URL_LIKE_SCHEMES.includes(m[1])) return 'URL（' + m[1] + ':）に見える';
  if (lower.includes('://')) return 'URL（://）に見える';
  if (/^[a-z]:[\\/]/.test(lower)) return 'Windows のパス（ドライブ名）に見える';
  if (value.startsWith('/') || value.startsWith('\\') || value.startsWith('~')) return 'パスに見える（/・\\・~ で始まる）';
  if (value.startsWith('./') || value.startsWith('../') || value.startsWith('.\\') || value.startsWith('..\\')) return '相対パスに見える';
  if (value.includes('\\')) return 'パス区切り（\\）を含む';
  return null;
}
