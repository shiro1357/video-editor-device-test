// 「状態を保存」の JSON。端末・ブラウザー・Service Worker の状態・persist の結果・オンライン専用機能の一覧。
// ファイル名・パス・URL・動画の中身は含めない。
import { REPORT_FORMAT, OFFLINE_SHELL_VERSION } from './version.js';

const DEVICES = ['windows-pc', 'ipad-10th', 'ipad-a16'];
const text = v => (typeof v === 'string' ? v.slice(0, 300) : null);
const num = v => (Number.isFinite(v) ? v : null);
const bool = v => (typeof v === 'boolean' ? v : null);

export function buildShellReport(i) {
  const b = i.browser || {}, s = i.shell || {}, p = i.persist || {};
  return {
    format: REPORT_FORMAT,
    createdAt: typeof i.createdAt === 'string' ? i.createdAt : new Date().toISOString(),
    device: DEVICES.includes(i.device) ? i.device : null,
    pageVersion: OFFLINE_SHELL_VERSION,
    browser: { userAgent: text(b.userAgent), platform: text(b.platform), language: text(b.language), standalone: bool(b.standalone), secureContext: bool(b.secureContext), serviceWorkerApi: bool(b.serviceWorkerApi), cachesApi: bool(b.cachesApi) },
    connectivity: i.connectivity === 'offline' ? 'offline' : 'online-probable',
    shell: { kind: text(s.kind), reason: text(s.reason), version: text(s.version), cached: num(s.cached), total: num(s.total), controlled: bool(i.controlled) },
    persist: { requests: Array.isArray(p.requests) ? p.requests.slice(0, 20).map(r => ({ supported: bool(r.supported), granted: bool(r.granted) })) : [], persisted: bool(p.persisted), estimate: p.estimate ? { usage: num(p.estimate.usage), quota: num(p.estimate.quota) } : null },
    onlineFeatures: Array.isArray(i.features) ? i.features.slice(0, 50).map(f => ({ id: text(f.id), available: bool(f.available), reason: text(f.reason) })) : []
  };
}
