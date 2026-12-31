// Google のアカウントを見分ける。追加の許可は要らない（ドライブの about は drive.file の許可で読める）。
// 別のログイン方式を足すときは、同じ形 {provider, subject, label} を返す関数を作る。
import { API } from '../cloud-store/constants.js';

/** @param {string} authorization Authorization ヘッダーの値 @param {(url: string, init: any) => Promise<any>} fetch
 *  @returns {Promise<import('./profiles.js').Identity|null>} 分からなければ null */
export async function googleIdentity(authorization, fetch) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(API + '/drive/v3/about?fields=user(permissionId,emailAddress,displayName)', { headers: { Authorization: authorization }, signal: controller.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
    const user = res.ok ? (await res.json()).user : null;
    if (!user || typeof user.permissionId !== 'string' || !user.permissionId) return null;
    return { provider: 'google', subject: user.permissionId, label: String(user.emailAddress || user.displayName || 'Google アカウント').slice(0, 120) };
  } catch (_) { return null; } finally { clearTimeout(timer); }
}
