// クラウド保存（VS-05）の、この端末だけの設定と控え（localStorage）。編集データには入れない。許可（アクセストークン）はここに来ない。
// - 使うか・クライアント ID・読むまで残すお知らせ・「どの編集がドライブのどのファイルか、最後に合わせた版」。
// - localStorage が使えない・書けないときは、ページを開いている間だけ覚える（例外を外へ出さない）。
import { BUILT_IN_CLIENT_ID, RETIRED_CLIENT_IDS } from './client-id.js';
import { DEFAULT_DESTINATION, destinationOf } from '../cloud-store/destinations.js';

export const ENABLED_KEY = 'editor.cloud/1';
export const CLIENT_KEY = 'editor.cloud-client-id/1';
export const NOTICE_KEY = 'editor.cloud-notice/1';
export const LINK_PREFIX = 'editor.cloud-link/1:';
export const SENDS_PREFIX = 'editor.cloud-sending/1:';
export const MEDIA_MODE_PREFIX = 'editor.cloud-media-mode/1:';
/** プロジェクトの保存先。初めの保存先（ドライブ）なら何も書かない。 */
export const DESTINATION_PREFIX = 'editor.cloud-destination/1:';
/** プロジェクトごとの「ドライブに自動で同期」。何も無ければオン。この端末だけの設定。 */
export const AUTOSYNC_PREFIX = 'editor.cloud-autosync/1:';
export const MEDIA_SENT_KEY = 'editor.cloud-media-sent/1';
/** この端末でドライブから消した素材（自動では送り直さない）。 */
export const MEDIA_REMOVED_KEY = 'editor.cloud-media-removed/1';

/** この端末から置いた（または取り戻した）素材の控えの数（実験的な初期値）。 */
const SENT_MEDIA_MAX = 1000;

/** 残す「送る前の控え」の数（1 つの編集で。係の上限の 2 倍: 2 つのタブの分）。 */
const SENDS_MAX = 40;

/** クライアント ID の入力の検査。シークレットは受け取らない。 @param {unknown} raw @returns {{ok: true, id: string} | {ok: false, code: 'empty'|'secret'|'format'}} */
export function checkClientId(raw) {
  const id = String(raw || '').trim();
  if (id === '') return { ok: false, code: 'empty' };
  if (/GOCSPX-/i.test(id)) return { ok: false, code: 'secret' };
  return /^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$/.test(id) ? { ok: true, id } : { ok: false, code: 'format' };
}

/**
 * 端末の控え 1 件。link: 同期の係に渡すもの。sent: link の中身を作り直すための、書いた時刻と位置（分からなければ null）。
 * at: この端末で、その中身を保存した（クラウドから開いた）時刻。seen: link の版から続けて編集した中身の印（新しいものが後ろ）。端末の枠の中身がここに無ければ、別の流れの内容なので、選んでもらう。ask: 古い内容を開いたので、次に送る前に選んでもらう。
 * @typedef {{link: any, sent: {savedAtMs: number, timelineUs: number}|null, at: number, seen: string[], ask?: boolean}} LinkRecord
 */
const count = (/** @type {any} */ v) => (Number.isSafeInteger(v) && v > 0 ? v : 0);
/** @param {any} r @param {string} projectId @returns {LinkRecord|null} */
function checkRecord(r, projectId) {
  if (!r || typeof r !== 'object' || !r.link || r.link.projectId !== projectId || typeof r.link.id !== 'string' || typeof r.link.version !== 'string') return null;
  const s = r.sent, sent = s && Number.isSafeInteger(s.savedAtMs) && Number.isSafeInteger(s.timelineUs) && s.timelineUs >= 0 ? { savedAtMs: s.savedAtMs, timelineUs: s.timelineUs } : null;
  return { link: r.link, sent, at: Number.isFinite(r.at) ? r.at : 0, seen: Array.isArray(r.seen) ? r.seen.filter((/** @type {any} */ x) => typeof x === 'string') : [], ...(r.ask === true ? { ask: true } : {}) };
}

/** @param {() => {getItem: (k: string) => string|null, setItem: (k: string, v: string) => void, removeItem: (k: string) => void}} getStorage 取り出すだけで例外になる環境があるので関数で受け取る */
export function createCloudSettings(getStorage, builtInId = BUILT_IN_CLIENT_ID) {
  /** 書けなかったものだけを、開いている間ここに覚える @type {Map<string, string|null>} */ const memory = new Map();
  const get = (/** @type {string} */ k) => { if (memory.has(k)) return memory.get(k) ?? null; try { return getStorage().getItem(k); } catch (_) { return null; } };
  const put = (/** @type {string} */ k, /** @type {string|null} */ v) => {
    try { if (v === null) getStorage().removeItem(k); else getStorage().setItem(k, v); memory.delete(k); } catch (_) { memory.set(k, v); }
  };
  const json = (/** @type {string} */ k) => { try { return JSON.parse(get(k) || 'null'); } catch (_) { return null; } };
  return {
    enabled: () => get(ENABLED_KEY) === 'on',
    setEnabled: (/** @type {boolean} */ on) => put(ENABLED_KEY, on ? 'on' : null),
    /** 覚えたクライアント ID（形が違えば無いものとする）。 */
    clientId() { const c = checkClientId(get(CLIENT_KEY)), built = checkClientId(builtInId); return c.ok && !RETIRED_CLIENT_IDS.includes(c.id) ? c.id : built.ok ? built.id : null; },
    /** 形を確かめてから覚える。だめなら覚えない（前のものはそのまま）。 @param {unknown} raw */
    setClientId(raw) { const c = checkClientId(raw); if (c.ok) put(CLIENT_KEY, c.id); return c; },
    forgetClientId() { put(CLIENT_KEY, null); },
    /** 別の端末の保存のお知らせ（読んだと押すまで残す）。 @returns {{copies: number, missing: number, gone?: boolean}|null} */
    notice() { const n = json(NOTICE_KEY), r = { copies: count(n && n.copies), missing: count(n && n.missing), ...(n && n.gone === true ? { gone: true } : {}) }; return r.copies || r.missing || r.gone ? r : null; },
    /** @param {{copies: number, missing: number, gone?: boolean}} n */
    addNotice(n) { const b = this.notice() || { copies: 0, missing: 0 }; put(NOTICE_KEY, JSON.stringify({ copies: b.copies + count(n.copies), missing: b.missing + count(n.missing), ...(n.gone || b.gone ? { gone: true } : {}) })); },
    clearNotice() { put(NOTICE_KEY, null); },
    /** @param {string} projectId @returns {LinkRecord|null} */
    link: projectId => checkRecord(json(LINK_PREFIX + projectId), projectId),
    /** @param {string} projectId @param {LinkRecord} r */
    setLink(projectId, r) { put(LINK_PREFIX + projectId, JSON.stringify(r)); },
    /** プロジェクトの保存先。 @param {string} projectId */
    destination: projectId => destinationOf(get(DESTINATION_PREFIX + projectId)).id,
    /** @param {string} projectId @param {unknown} id */
    setDestination(projectId, id) { const d = destinationOf(id).id; put(DESTINATION_PREFIX + projectId, d === DEFAULT_DESTINATION ? null : d); },
    /** 素材の送り方（VS-66-share）。プロジェクトごと。何も覚えていなければ手動。auto-stopped: 自動だが、利用者が中止した。 @param {string} projectId @returns {'manual'|'auto'|'auto-stopped'} */
    autoSync: (/** @type {string} */ projectId) => get(AUTOSYNC_PREFIX + projectId) !== 'off',
    /** オンにし直した直後は 'revive'（消した記録があっても送る）。 @param {string} projectId */
    reviving: projectId => get(AUTOSYNC_PREFIX + projectId) === 'revive',
    /** @param {string} projectId @param {'on'|'off'|'revive'} state */
    setAutoSync(projectId, state) { put(AUTOSYNC_PREFIX + projectId, state === 'on' ? null : state); },
    /** 合わせていたドライブのファイルを忘れる（消したとき・送り直すとき）。 @param {string} projectId */
    forgetLink(projectId) { put(LINK_PREFIX + projectId, null); put(SENDS_PREFIX + projectId, null); },
    mediaMode(projectId) { const v = get(MEDIA_MODE_PREFIX + projectId); return v === 'auto' || v === 'auto-stopped' ? v : 'manual'; },
    /** @param {string} projectId @param {'manual'|'auto'|'auto-stopped'} mode */
    setMediaMode(projectId, mode) { put(MEDIA_MODE_PREFIX + projectId, mode === 'manual' ? null : mode); },
    /** ドライブにあると分かった素材の控え（「指紋:大きさ」）。控えだけでは「ある」と言わず、ドライブで確かめてから使う。 @returns {string[]} */
    sentMedia() { const v = json(MEDIA_SENT_KEY); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : []; },
    /** @param {string} key @param {boolean} on */
    removedMedia() { const v = json(MEDIA_REMOVED_KEY); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : []; },
    /** @param {string} key @param {boolean} on */
    setRemovedMedia(key, on) { const rest = this.removedMedia().filter(x => x !== key); if (on) rest.push(key); put(MEDIA_REMOVED_KEY, rest.length ? JSON.stringify(rest.slice(-SENT_MEDIA_MAX)) : null); },
    /** @param {string} key @param {boolean} on */
    setSentMedia(key, on) { const rest = this.sentMedia().filter(x => x !== key); if (on) rest.push(key); put(MEDIA_SENT_KEY, rest.length ? JSON.stringify(rest.slice(-SENT_MEDIA_MAX)) : null); },
    /** 送る前の控え（結果を知らないままの書き込み）。link の控えとは別の名前に置く: link がまだ無い・選び直しを待っているときにも残すため。形の検査は同期の係がする。 @param {string} projectId @returns {any[]} */
    sends(projectId) { const v = json(SENDS_PREFIX + projectId); return Array.isArray(v) ? v : []; },
    /** 読み直してから足し引きする（ほかのタブの分を消さない）。 @param {string} projectId @param {{add: any[], drop: any[]}} c */
    changeSends(projectId, c) {
      const next = this.sends(projectId).filter(s => s && !c.drop.some(x => x.id === s.id && x.sum === s.sum && x.at === s.at)).concat(c.add);
      put(SENDS_PREFIX + projectId, next.length ? JSON.stringify(next.slice(-SENDS_MAX)) : null);
    }
  };
}
