// Google ログイン（Google Identity Services の token model）。許可（アクセストークン）はこの中の変数だけに持ち、保存・表示・記録しない。
// 「①準備」= load()（スクリプトを読むだけ）、「②ログイン」= login()（押したその場で窓を開く。requestAccessToken の前に await を入れない）。
// logout() は変数から捨てるだけ。Google 側の許可の取り消し（revoke）は、アプリ全体の許可を消すので、どこからも呼ばない。
// 1 回のログインごとに専用の client を作り、終わったあと（打ち切り・取りやめ）に遅れて届いた許可は使わずに捨てる。
// 考え方は、以前の実験 cloud-media-cache-probe/browser/drive-auth.js を参考にした。
import { GIS_SRC, LOGIN_TIMEOUT_MS, SCOPE } from './constants.js';

/** クライアント ID の入力の検査。シークレットは断る。 @param {string} raw @returns {{ok: true, id: string} | {ok: false, code: 'empty'|'secret'|'format'}} */
export function checkClientId(raw) {
  const id = String(raw || '').trim();
  if (id === '') return { ok: false, code: 'empty' };
  if (/GOCSPX-/i.test(id)) return { ok: false, code: 'secret' };
  return /^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$/.test(id) ? { ok: true, id } : { ok: false, code: 'format' };
}
export const CLIENT_ID_TEXT = {
  empty: 'クライアント ID を貼ってください。',
  secret: 'それはクライアント シークレットです。ここには貼らないでください（入力欄から消しました）。',
  format: 'クライアント ID の形ではありません（最後が .apps.googleusercontent.com のもの）。'
};

/** 返ってきた権限に drive.file が含まれるか。 @param {any} scope */
export const hasScope = scope => typeof scope === 'string' && scope.split(/\s+/).includes(SCOPE);

const CONFIG_ERRORS = new Set(['invalid_client', 'unauthorized_client', 'redirect_uri_mismatch', 'origin_mismatch', 'invalid_request', 'invalid_scope']);
const POPUP_ERRORS = { popup_closed: 'popup-closed', popup_failed_to_open: 'popup-failed' };

/**
 * @param {{loadScript: (src: string) => Promise<void>, getOauth2: () => any, now: () => number,
 *   setTimer?: (f: () => void, ms: number) => any, clearTimer?: (t: any) => void, onChange?: () => void}} o  now は ms
 */
export function createAuth({ loadScript, getOauth2, now, setTimer = (f, ms) => setTimeout(f, ms), clearTimer = t => clearTimeout(t), onChange = () => {} }) {
  let ready = false, attempts = 0;
  /** @type {{token: string, expiresAt: number|null}|null} */ let grant = null;
  /** @type {{finish: (result: string) => void}|null} */ let active = null;

  return {
    get ready() { return ready; },
    get pending() { return active !== null; },
    get attempts() { return attempts; },
    get loggedIn() { return grant !== null; },
    /** 許可の残り（秒）。無ければ null、過ぎていれば 0。 */
    remainingSec() { return grant && grant.expiresAt !== null ? Math.max(0, Math.round((grant.expiresAt - now()) / 1000)) : null; },
    /** Authorization ヘッダーを付ける所だけが使う。 */
    authorization() { return grant && 'Bearer ' + grant.token; },

    /** @returns {Promise<{result: string}>} */
    async load() {
      try { await loadScript(GIS_SRC); } catch (e) { return { result: /** @type {any} */ (e)?.code === 'timeout' ? 'script-timeout' : 'script-failed' }; }
      ready = !!getOauth2()?.initTokenClient; onChange();
      return { result: ready ? 'ok' : 'script-failed' };
    },

    /** 押したその場で呼ぶ。 @param {string} clientId @returns {Promise<{result: string, ms: number, expiresInSec: number|null}>} */
    login(clientId) {
      if (!ready || active) return Promise.resolve({ result: 'error', ms: 0, expiresInSec: null });
      return new Promise(resolve => {
        const t0 = now(); attempts++;
        /** @type {any} */ let timer = null;
        const me = { finish: (/** @type {string} */ result, /** @type {number|null} */ expiresInSec = null) => {
          if (active !== me) return; // 終わったログインへの遅い返事は捨てる
          active = null; clearTimer(timer); onChange();
          resolve({ result, ms: Math.round(now() - t0), expiresInSec });
        } };
        active = me;
        timer = setTimer(() => me.finish('timeout'), LOGIN_TIMEOUT_MS);
        try {
          getOauth2().initTokenClient({
            client_id: clientId, scope: SCOPE, include_granted_scopes: false,
            callback: (/** @type {any} */ r) => {
              if (active !== me) return;
              if (!r || r.error) return me.finish(r && r.error === 'access_denied' ? 'denied' : r && CONFIG_ERRORS.has(r.error) ? 'config-error' : 'error');
              if (typeof r.access_token !== 'string' || r.access_token === '') return me.finish('error');
              if (!hasScope(r.scope)) return me.finish('scope-missing');
              const sec = Number(r.expires_in), known = Number.isFinite(sec) && sec > 0;
              grant = { token: r.access_token, expiresAt: known ? now() + sec * 1000 : null };
              me.finish('ok', known ? Math.round(sec) : null);
            },
            error_callback: (/** @type {any} */ e) => me.finish(POPUP_ERRORS[/** @type {'popup_closed'} */ (e?.type)] || 'error')
          }).requestAccessToken({ prompt: '' });
        } catch (_) { me.finish('error'); }
        onChange();
      });
    },
    cancel() { if (active) active.finish('cancelled'); },
    logout() { grant = null; onChange(); }
  };
}
