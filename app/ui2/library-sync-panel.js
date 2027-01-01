// ドライブの欄の「保存したものをそろえる」。部品は app/share/library-sync.js。通信は cloud-google.js の素材の窓口だけ。表示は textContent だけ。
// 始めるのは、ボタンを押したときか、利用者が「自動でそろえる」に印を付けたときだけ。
import { syncLibrary } from '../share/library-sync.js';
import { createLocalLibrary, createSeen } from '../share/library-local.js';
import { createPresetStore } from '../presets/index.js';
import { sharedFontLibrary } from '../fonts/index.js';
import { tachieStore } from '../tachie/shared.js';
import { failureText } from '../editor/cloud-text.js';

export const AUTO_KEY = 'ui2.librarySync.auto.v1';
/** 自動のとき、端末で増えたものが無いかを見る間隔（実験的な初期値）。 */
const WATCH_MS = 30000;
/** 自動のとき、ほかの端末で増えたものを受け取りに行く間隔（実験的な初期値）。 */
const PULL_MS = 5 * 60000;

/** 欄が無い画面（editor.html）では、何もしない。 @param {{control: any, createMedia: (auth: any) => any, newId: () => string, isBusy: () => boolean, isExporting: () => boolean}} o */
export function createLibrarySyncPanel(o) {
  const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
  const box = $('librarySync');
  if (!box) return { draw() {} };
  const storage = window.localStorage, seen = createSeen(storage);
  const local = createLocalLibrary({ storage, presets: createPresetStore(), fonts: sharedFontLibrary(), tachie: typeof indexedDB === 'undefined' ? null : tachieStore, newId: o.newId });
  const auto = () => { try { return storage.getItem(AUTO_KEY) === '1'; } catch (_) { return false; } };
  /** @type {AbortController|null} */ let running = null;
  /** 自動で最後に試したときの、この端末の中身の一覧。失敗しても、中身が変わるまでくり返さない。 */
  let tried = '';
  let checking = false, lastAt = 0, wasGranted = false;
  const say = (/** @type {string} */ t) => { $('librarySyncStatus').textContent = t; };
  const granted = () => { const a = o.control.mediaAuth(); return !!a && a.hasGrant(); };

  const signature = async () => (await local.list()).map((/** @type {any} */ e) => (e.kind === 'item' ? e.type + ':' + e.item.id : e.kind + ':' + e.sha256)).join('|');
  async function run() {
    const a = o.control.mediaAuth();
    if (running || !granted()) return;
    if (o.isExporting()) { say('書き出しが終わってから、もう一度押してください。'); return; }
    lastAt = Date.now();
    const stop = running = new AbortController();
    draw(); say('そろえています…');
    try {
      const marks = await o.control.homeParts?.()?.removed?.list();
      const removed = new Set([...(marks?.keys() || [])].filter(k => k.startsWith('sha:')).map(k => k.slice(4)));
      const r = await syncLibrary({ media: o.createMedia(a), local, seen, removed, signal: stop.signal, onProgress: (d, t) => say('そろえています…（' + d + ' / ' + t + '）') });
      tried = await signature();
      const counts = '送った ' + r.sent + ' 件・受け取った ' + r.added + ' 件';
      const big = r.big.length ? '大きすぎるので、そろえなかったもの: ' + r.big.join('、') : '';
      say((r.status === 'ok' ? 'そろいました（' + counts + '）。' : r.status === 'partial' ? counts + '。できなかったものが ' + r.failed + ' 件あります。' + (r.full ? 'この端末の空きか、保存できる数の上限が足りません。' : '') : r.status === 'cancelled' ? '中止しました。' : failureText(r.status)) + big);
      if (r.added) window.dispatchEvent(new CustomEvent('library-synced'));
    } catch (_) {
      say('そろえられませんでした。もう一度押してください。');
    } finally { running = null; draw(); }
  }
  async function watch() {
    if (checking || running || !auto() || !granted() || o.isBusy()) return;
    checking = true;
    try { const now = await signature(); if (tried === '' || now !== tried || Date.now() - lastAt >= PULL_MS) { tried = now || '-'; await run(); } } catch (_) { /* 次の回に見る */ } finally { checking = false; }
  }
  function draw() {
    const a = o.control.mediaAuth();
    box.hidden = !a;
    if (granted() !== wasGranted) { wasGranted = granted(); tried = ''; } // ログインし直したら、もう一度そろえる
    $('librarySyncBtn').disabled = !granted() || !!running;
    $('librarySyncStopBtn').hidden = !running;
    $('librarySyncAuto').checked = auto();
    if (granted() && auto() && tried === '') void watch();
  }
  $('librarySyncBtn').addEventListener('click', () => void run());
  $('librarySyncStopBtn').addEventListener('click', () => running?.abort());
  $('librarySyncAuto').addEventListener('change', () => {
    try { storage.setItem(AUTO_KEY, $('librarySyncAuto').checked ? '1' : ''); } catch (_) { say('この端末に設定を残せませんでした。'); }
    tried = ''; draw();
  });
  setInterval(() => void watch(), WATCH_MS);
  // 書き出しが始まったら、止める（次の回に、続きから）
  setInterval(() => { if (running && o.isExporting()) { running.abort(); tried = ''; } }, 500);
  window.addEventListener('online', () => { tried = ''; void watch(); });
  draw();
  return { draw };
}
