// クラウド保存（VS-05）の、ブラウザーの部品とのつなぎ。編集画面で外部へ通信するのは、このファイルだけ（使い始めるまで呼ばれない）。
// 宛先は app/cloud-store/constants.js の決まった 2 つ（ログインの部品・ドライブの API）。CSP（editor.html）と sw.js も同じ宛先だけを通す。
import { createCloudSync, createRemovedStore, createDriveMedia, createDriveStorage, createGoogleAuth, md5, READ_SCOPE } from '../cloud-store/index.js';
import { appProfiles } from '../account/app-profiles.js';
import { googleIdentity } from '../account/google-identity.js';
import { createSha256 } from '../media-store/sha256-stream.js';
import { EDIT_FILE_FORMAT } from '../edit-store/constants.js';
import { editFileText } from '../edit-store/index.js';
import { docProblem, positionOk } from '../edit-store/record.js';

/** ログインの部品を待つ時間（実験的な初期値）。 */
const SCRIPT_TIMEOUT_MS = 20000;
const timers = { setTimeout: (/** @type {() => void} */ f, /** @type {number} */ ms) => setTimeout(f, ms), clearTimeout: (/** @type {any} */ t) => clearTimeout(t) };

/** @param {string} src @returns {Promise<void>} */
function loadScript(src) {
  if (/** @type {any} */ (window).google?.accounts?.oauth2) return Promise.resolve(); // もう読んである（やめて使い直したとき）
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    const end = (/** @type {boolean} */ ok) => { clearTimeout(timer); el.onload = el.onerror = null; if (ok) resolve(); else { el.remove(); reject(new Error('script')); } };
    const timer = setTimeout(() => end(false), SCRIPT_TIMEOUT_MS);
    el.onload = () => end(true); el.onerror = () => end(false);
    el.src = src; document.head.append(el);
  });
}
/** ドライブから読んだ編集データの検査（ファイルから開くときと同じ決まり）。 @param {any} d @returns {string|null} */
export const checkDoc = d => (d && d.format === EDIT_FILE_FORMAT ? docProblem(d, EDIT_FILE_FORMAT, ['position']) || (positionOk(d.position) ? null : 'FILE_FIELDS') : docProblem(d));

const identify = (/** @type {string} */ authorization) => googleIdentity(authorization, (url, init) => window.fetch(url, init));
/** ログインしたのが、この画面のプロフィールのアカウントかを確かめる（違うアカウントのドライブに、このデータを送らない）。 @param {string} authorization */
async function admitGoogle(authorization) {
  if (!appProfiles) return 'ok';
  const id = await identify(authorization);
  return !id ? 'error' : appProfiles.admit(id) === 'ok' ? 'ok' : 'other-account';
}
/**
 * アカウントを選び直すためのログイン。どのアカウントかを調べるだけで、許可は残さない。
 * @param {string} clientId @param {(id: import('../account/profiles.js').Identity) => void} found
 */
export function googleSwitchAuth(clientId, found) {
  return createGoogleAuth({ clientId, prompt: 'select_account', loadScript, getOauth2: () => /** @type {any} */ (window).google?.accounts?.oauth2, now: () => Date.now(), ...timers,
    verify: async authorization => { const id = await identify(authorization); if (!id) return 'error'; found(id); return 'picked'; } });
}

/** cloud-control.js に渡すもの一式。残り時間・時刻は、画面を消している間も進む時計（Date.now）で数える。 */
export const googleParts = () => ({
  ...timers, md5, now: () => Date.now(), random: () => Math.random(), buildText: editFileText, createSync: createCloudSync,
  createAuth: (/** @type {string} */ clientId, /** @type {() => void} */ onChange) => createGoogleAuth({ clientId, loadScript, getOauth2: () => /** @type {any} */ (window).google?.accounts?.oauth2, now: () => Date.now(), ...timers, onChange, verify: admitGoogle }),
  createRemoved: (/** @type {any} */ auth) => createRemovedStore({ auth, fetch: (url, init) => window.fetch(url, init), ...timers }),
  createStorage: (/** @type {any} */ auth) => createDriveStorage({ auth, fetch: (url, init) => window.fetch(url, init), now: () => Date.now(), newBoundary: () => 'edit-' + crypto.randomUUID(), checkDoc, ...timers })
});

/** 素材の置き場の部品（VS-39）。drive-media-panel.js に渡す。作っただけでは通信しない。 @param {any} auth cloud-control.js のログインの窓口 */
export const googleMedia = auth => createDriveMedia({ auth, fetch: (url, init) => window.fetch(url, init), now: () => Date.now(), createSha256, ...timers });

/** ドライブから素材を取り込むときの、読むだけの許可（D-162）。保存のログインとは別。作っただけでは通信しない。 @param {string} clientId */
export const googleReadAuth = clientId => createGoogleAuth({ clientId, scope: READ_SCOPE, loadScript, getOauth2: () => /** @type {any} */ (window).google?.accounts?.oauth2, now: () => Date.now(), ...timers });
