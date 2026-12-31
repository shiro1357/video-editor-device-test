// ログインの窓口（AuthProvider）の Google 用の実装（Google Identity Services の token model）。DOM に触らない。
// 窓口の操作は prepare / login / logout / hasGrant / remainingSec / authorization だけ。別のログイン方式も、この 6 つを持てば差し替えられる。
// - 許可（アクセストークン）はこの中の変数だけに持つ。保存・記録・エラー・返り値に出さない（authorization() の返り値だけが例外）。
// - login() は、呼んだその場で窓を開く（requestAccessToken の前に await を入れない）。利用者が押した処理の中から直接呼ぶこと。
// - logout() は変数から捨てるだけ。Google 側の許可の取り消しは、アプリ全体の許可を消すので呼ばない。
import { GIS_SRC, LOGIN_TIMEOUT_MS, SCOPE } from './constants.js';

/** @typedef {{prepare: () => Promise<{status: string}>, login: () => Promise<{status: string}>, logout: () => void,
 *   hasGrant: () => boolean, remainingSec: () => number|null, authorization: () => string|null}} AuthProvider */

const CONFIG_ERRORS = new Set(['invalid_client', 'unauthorized_client', 'redirect_uri_mismatch', 'origin_mismatch', 'invalid_request', 'invalid_scope']);
/** @type {Record<string, string>} */ const POPUP_ERRORS = { popup_closed: 'popup-closed', popup_failed_to_open: 'popup-failed' };
const hasScope = (/** @type {any} */ s, /** @type {string} */ scope) => typeof s === 'string' && s.split(/\s+/).includes(scope);

/**
 * @param {{clientId: string, loadScript: (src: string) => Promise<void>, getOauth2: () => any, now: () => number,
 *   setTimeout: (f: () => void, ms: number) => any, clearTimeout: (t: any) => void, onChange?: () => void, scope?: string, prompt?: string,
 *   verify?: (authorization: string) => Promise<string>}} o
 *   verify: 許可を使い始める前の確かめ（どのアカウントか）。'ok' 以外を返したら、許可は捨てて、その名前を login の結果にする。
 *   scope: 求める許可（渡さなければ drive.file）。
 *   loadScript: ログインの部品を読む（ページ側が用意する）。getOauth2: 読んだあとの google.accounts.oauth2。
 *   onChange: 許可が付いた・無くなったとき（同期の係の authChanged() につなぐ）。
 * @returns {AuthProvider}
 */
export function createGoogleAuth(o) {
  const scope = o.scope || SCOPE;
  const clientOk = typeof o.clientId === 'string' && /^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$/.test(o.clientId);
  let ready = false;
  /** @type {{token: string, expiresAt: number|null}|null} */ let grant = null;
  /** @type {any} */ let expiry = null;
  /** @type {{finish: (status: string) => void}|null} */ let active = null;
  const alive = () => grant !== null && (grant.expiresAt === null || grant.expiresAt > o.now());

  /** @param {{token: string, expiresAt: number|null}|null} g */
  function setGrant(g) {
    if (expiry !== null) o.clearTimeout(expiry);
    expiry = null; grant = g;
    if (g && g.expiresAt !== null) expiry = o.setTimeout(() => setGrant(null), Math.max(0, g.expiresAt - o.now()));
    if (o.onChange) o.onChange();
  }

  return {
    /** ログインの部品を読む。 @returns ok / script-failed */
    async prepare() {
      if (!ready) { try { await o.loadScript(GIS_SRC); ready = typeof o.getOauth2()?.initTokenClient === 'function'; } catch (_) { ready = false; } }
      return { status: ready ? 'ok' : 'script-failed' };
    },

    /** 窓を開く。ok / not-ready / config-error / popup-closed / popup-failed / denied / scope-missing / timeout / cancelled / error */
    login() {
      if (!clientOk) return Promise.resolve({ status: 'config-error' });
      if (!ready) return Promise.resolve({ status: 'not-ready' });
      if (active) active.finish('cancelled'); // 押し直し。前の窓の返事は使わない
      return new Promise(resolve => {
        /** @type {any} */ let timer = null;
        const me = { finish: (/** @type {string} */ status) => {
          if (active !== me) return; // 終わったログインへの遅い返事は捨てる
          active = null; o.clearTimeout(timer); resolve({ status });
        } };
        active = me;
        timer = o.setTimeout(() => me.finish('timeout'), LOGIN_TIMEOUT_MS);
        try {
          o.getOauth2().initTokenClient({
            client_id: o.clientId, scope, include_granted_scopes: false,
            callback: async (/** @type {any} */ r) => {
              if (active !== me) return;
              if (!r || r.error) return me.finish(r && r.error === 'access_denied' ? 'denied' : r && CONFIG_ERRORS.has(r.error) ? 'config-error' : 'error');
              if (typeof r.access_token !== 'string' || r.access_token === '') return me.finish('error');
              if (!hasScope(r.scope, scope)) return me.finish('scope-missing');
              const sec = Number(r.expires_in), expiresAt = Number.isFinite(sec) && sec > 0 ? o.now() + sec * 1000 : null;
              if (o.verify) {
                let v = 'error';
                try { v = await o.verify('Bearer ' + r.access_token); } catch (_) { /* 確かめられなければ使わない */ }
                if (active !== me) return;
                if (v !== 'ok') return me.finish(v);
              }
              me.finish('ok');
              setGrant({ token: r.access_token, expiresAt });
            },
            error_callback: (/** @type {any} */ e) => me.finish((e && POPUP_ERRORS[e.type]) || 'error')
          }).requestAccessToken({ prompt: o.prompt || '' });
        } catch (_) { me.finish('error'); }
      });
    },

    logout() {
      if (active) active.finish('cancelled');
      if (grant) setGrant(null);
    },
    hasGrant: alive,
    /** 許可の残り（秒）。許可が無い・期限が分からないときは null。 */
    remainingSec: () => (grant && alive() && grant.expiresAt !== null ? Math.floor((grant.expiresAt - o.now()) / 1000) : null),
    /** Authorization ヘッダーの値。保存先の実装だけが使う。 */
    authorization: () => (grant && alive() ? 'Bearer ' + grant.token : null)
  };
}
