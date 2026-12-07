// Google Identity Services token client. Scope: drive.file only (files the person selects in the Picker).
// The access token lives in the caller's memory only: it is never written to any browser storage.
//
// LOCAL DISCARD vs GOOGLE-SIDE REVOCATION (kept strictly apart):
//   - Not adopting / forgetting a token is a LOCAL act: drop the reference, never pass it on, never
//     store, show or send it. It involves no Google call.
//   - google.accounts.oauth2.revoke() is NOT a per-token discard. Google documents it as revoking all
//     scopes the user granted to the app (and, for the project, invalidating issued tokens of every
//     client registered under it). This module never calls it, in any lifecycle path. If an explicit
//     "revoke Google authorization" feature is ever added, it must be a separate, deliberate user action.
//
// Two-step design (user-gesture safety):
//   step 1  prepareAuth()  loads the GIS script and creates the token client. No popup. Async is fine.
//   step 2  auth.request() is called DIRECTLY from the click handler of a separate, explicit click.
//           It contains no await before requestAccessToken(), so the popup opens inside the
//           user gesture and is not blocked by the browser.
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GIS_SRC = 'https://accounts.google.com/gsi/client';

const loading = new Map();
/** Load a script once (Google SDKs only, and only when the person starts the Remote flow). */
export function loadScript(src, { timeoutMs = 15000, doc = document } = {}) {
  if (loading.has(src)) return loading.get(src);
  const p = new Promise((resolve, reject) => {
    const el = doc.createElement('script');
    const timer = setTimeout(() => { loading.delete(src); reject(new Error('script load timeout')); }, timeoutMs);
    el.src = src; el.async = true;
    el.onload = () => { clearTimeout(timer); resolve(); };
    el.onerror = () => { clearTimeout(timer); loading.delete(src); reject(new Error('script load failed')); };
    doc.head.appendChild(el);
  });
  loading.set(src, p);
  return p;
}

/**
 * What the response tells us, and what it does not (from Google's documentation):
 *  - TokenResponse.scope is described as the scopes approved by the user. The GIS reference words it as
 *    "approved by the user"; the OAuth implicit-flow page words it as "granted by the access_token".
 *    The two descriptions differ, so it is NOT taken as proof of what THIS token can do.
 *  - hasGrantedAllScopes() tells whether the user granted the scopes; not what this token covers.
 *  - include_granted_scopes:false is documented to make a newly issued token cover only the requested
 *    scope. This module always sets it, but cannot independently verify the token's effective scope.
 * Policy (fail closed, conservative): adopt a token only if the SDK reports drive.file as granted AND the
 * response's scope list is exactly [drive.file]. Anything else is not adopted. A refusal for "extra scopes
 * reported" is a precaution, not a statement that the token holds extra permissions.
 * The verdict never causes any Google call: the caller simply drops the token reference.
 */
export function parseScopeList(scope) {
  if (typeof scope !== 'string') return null; // missing / not a string
  return [...new Set(scope.split(/\s+/).filter(Boolean))];
}

export function evaluateGrant({ hasGrantedAll, scopeList, required = DRIVE_FILE_SCOPE }) {
  const verdict = (accept, reason) => ({ accept, reason, effectiveTokenScopeVerified: false });
  if (hasGrantedAll !== true) return verdict(false, 'scope-not-granted');
  if (scopeList === null || scopeList === undefined || scopeList.length === 0) return verdict(false, 'scope-unverifiable');
  if (!scopeList.includes(required)) return verdict(false, 'scope-unverifiable'); // SDK said yes but the list disagrees
  if (scopeList.length > 1) return verdict(false, 'extra-scopes-reported');
  return verdict(true, 'ok');
}

const grantError = (verdict) => Object.assign(new Error(`scope check failed: ${verdict.reason}`), { code: verdict.reason, effectiveTokenScopeVerified: false });

/**
 * Step 1: load GIS. Does NOT open any popup and does not create a token client.
 *
 * Every request() creates its OWN single-use token client (initTokenClient is synchronous once the
 * script is loaded, so the gesture-bound call stays synchronous). A client's callbacks are bound to
 * the request that created it: after that request is cancelled, timed out or settled, anything its
 * client delivers later is STALE. A stale token is simply not adopted: the reference is dropped, no
 * state changes, and no Google call is made. It can never resolve another request.
 * @returns {Promise<{request:()=>Promise<{accessToken:string, scopeCheck:object}>, cancelPending:(reason?:string)=>void, requestPending:boolean, staleCallbackCount:number}>}
 */
export async function prepareAuth({ clientId, scope = DRIVE_FILE_SCOPE, gisSrc = GIS_SRC, requestTimeoutMs = 180000, g = globalThis, loadScriptFn = loadScript } = {}) {
  if (!clientId) throw new Error('Client ID is required');
  await loadScriptFn(gisSrc);
  const oauth2 = g.google?.accounts?.oauth2;
  if (!oauth2) throw new Error('Google Identity Services is not available');

  let active = null; // the one request that may still be answered
  let stale = 0;     // callbacks ignored because their request was no longer active (counts only; keeps no token)

  const settle = (rec) => { // true only for the active request, once
    if (active !== rec) return false;
    clearTimeout(rec.timer);
    active = null;
    return true;
  };

  return {
    get requestPending() { return active !== null; },
    get staleCallbackCount() { return stale; },
    /** Step 2. Call synchronously from a click handler. Do not put an await in front of it. */
    request() {
      if (active) return Promise.reject(new Error('sign-in already in progress'));
      return new Promise((resolve, reject) => {
        const rec = { timer: null };
        active = rec;
        rec.timer = setTimeout(() => { if (settle(rec)) reject(new Error('sign-in timeout')); }, requestTimeoutMs);
        rec.cancel = (reason) => { if (settle(rec)) reject(new Error(reason)); };
        try {
          const client = oauth2.initTokenClient({
            client_id: clientId,
            scope,
            include_granted_scopes: false, // documented: the new token then covers only the requested scope
            callback: (resp) => {
              if (!settle(rec)) { stale += 1; return; } // stale or duplicate: ignored, nothing retained, no Google call
              const token = resp?.access_token;
              if (!resp || typeof resp !== 'object' || resp.error || typeof token !== 'string' || token.length === 0) {
                reject(new Error(typeof resp?.error === 'string' ? resp.error : 'no token returned')); return;
              }
              let hasGrantedAll = false;
              try { hasGrantedAll = oauth2.hasGrantedAllScopes(resp, scope) === true; } catch { hasGrantedAll = false; }
              const verdict = evaluateGrant({ hasGrantedAll, scopeList: parseScopeList(resp.scope), required: scope });
              if (!verdict.accept) { reject(grantError(verdict)); return; } // fail closed: not adopted, dropped locally
              resolve({
                accessToken: token,
                scopeCheck: { scopeRequested: 'drive.file', includeGrantedScopes: false, hasGrantedAllScopes: true, responseScopeListExactlyRequested: true, effectiveTokenScopeVerified: false },
              });
            },
            error_callback: (err) => { if (settle(rec)) reject(new Error(err?.type || 'sign-in cancelled or blocked')); else stale += 1; },
          });
          client.requestAccessToken({ prompt: '' });
        } catch (e) { if (settle(rec)) reject(e); }
      });
    },
    cancelPending(reason = 'cancelled') {
      // Dropping the request makes its (single-use) client stale: a token it delivers later is ignored.
      const rec = active; if (rec) rec.cancel(reason);
    },
  };
}
