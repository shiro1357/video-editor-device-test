// Service Worker: アプリ本体（HTML・JS・CSS）を端末に保存して、ネットが無くても開けるようにする（VS-01f）。
// 保存するのは pwa/precache-list.js の一覧にあるファイルだけ。動画・編集データ・個人の情報は入れない。
//
// 決まり:
//  ・取得は「保存してあるものを先に返す。無ければネット」。ネットから取れても保存はしない（一覧に無いものは保存しない）。
//  ・外部のサイト（このサイト以外）へは何も取りに行かない（空の失敗を返すだけ）。例外は CLOUD の 2 つ（D-065。Google のログインの部品と、ドライブの API）と、VOICEVOX のエンジン（VS-73。isVoicevox）と、自動字幕の部品を受け取る huggingface.co（VS-102。isModelHost。GET だけ）だけ。
//    これは素通しにする: 中身を見ない・保存しない・代わりに返事をしない。どのページが使えるかは、各ページの CSP が決める（今は編集画面だけ）。
//  ・新しい版は、すぐには切り替えない。入口ページの「切り替える」を押したときだけ、メッセージで skipWaiting する。
//  ・古い版のキャッシュを消すのは、名前が CACHE_PREFIX で始まるもの（= 同じフォルダーの古い版）だけ。ほかのフォルダー・ほかの名前のキャッシュ・OPFS・IndexedDB には触らない。
//  ・名前は「app-shell-v2-」＋ フォルダー（範囲のパスを encodeURIComponent したもの）＋「:」＋ 版。「:」は encodeURIComponent が出さない文字なので、
//    あるフォルダーの接頭辞が、別のフォルダーの名前と前方一致することはない。v2 なのは、公開済みの古い sw.js が「app-shell-v1-」で始まるものを全部消すため。
//    v1 の古い保存は、どのフォルダーのものか分からないので触らない。
//  ・同じ版を入れ直すとき（版を上げずに中身だけ変えたとき）は、使っている保存を書き換えない。「名前~1」のような別の名前に入れ、全部そろったものだけを、切り替えるときに使う。
//  ・保存の一部が消えていたら、入口ページに頼まれたとき（REPAIR）に、足りないファイルだけを取り直す。サーバーの版が違うときは取り直さない（版を混ぜない）。
'use strict';

importScripts('./pwa/precache-list.js');

const SHELL = self.APP_SHELL;
const CACHE_PREFIX = 'app-shell-v2-' + encodeURIComponent(new URL(self.registration.scope).pathname) + ':';
const CACHE_NAME = CACHE_PREFIX + SHELL.version;
/** この版の保存の名前の番号（入れ直していなければ 0）。この版のものでなければ -1。 */
const turnOf = n => (n === CACHE_NAME ? 0 : n.startsWith(CACHE_NAME + '~') ? Number(n.slice(CACHE_NAME.length + 1)) || -1 : -1);
/** この版の保存の名前。番号の小さい順。 */
const ownNames = async () => (await caches.keys()).filter(n => turnOf(n) >= 0).sort((a, b) => turnOf(a) - turnOf(b));
/** 今使っている保存。切り替えるときに 1 つだけ残すので、2 つ以上あるなら、後のものは切り替えを待っている分。 */
const liveName = async () => (await ownNames())[0] || CACHE_NAME;

/** 一覧のパス（app/ からの相対）を、この Service Worker の範囲を基準にした絶対 URL にする。 */
const shellUrls = () => SHELL.files.map(f => new URL(f, self.registration.scope).href);

self.addEventListener('install', event => {
  // skipWaiting() はここでは呼ばない（編集中に中身が入れ替わらないように、切り替えは利用者が決める）。
  event.waitUntil((async () => {
    const last = (await ownNames()).pop(), name = last === undefined ? CACHE_NAME : CACHE_NAME + '~' + (turnOf(last) + 1);
    const cache = await caches.open(name);
    try {
      // HTTP キャッシュを通さず、サーバーの最新を取る。1 つでも取れなければ全体が失敗し、この版は入らない（古い版が残る）。
      await cache.addAll(shellUrls().map(u => new Request(u, { cache: 'reload' })));
    } catch (e) {
      await caches.delete(name);
      throw e;
    }
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys(), own = await ownNames();
    // 入れ直していたら、全部そろっている、いちばん新しいものを使う。そろったものが無ければ、今までのもの
    let use = own[0] || CACHE_NAME;
    for (const n of own.slice(1)) if (await isWhole(n)) use = n;
    // 同じフォルダーの、古い版（と、同じ版の使わない方）のキャッシュだけを消す。
    const old = names.filter(n => n.startsWith(CACHE_PREFIX) && n !== CACHE_NAME).concat(own.includes(CACHE_NAME) ? [CACHE_NAME] : []);
    await Promise.all(old.filter(n => n !== use).map(n => caches.delete(n)));
    await self.clients.claim();
  })());
});

/** 一覧のファイルが全部入っているか。 */
async function isWhole(name) {
  const have = new Set((await (await caches.open(name)).keys()).map(r => r.url));
  return shellUrls().every(u => have.has(u));
}

/** 素通しにする外部の宛先（https だけ。ホスト名は完全一致、パスは前方一致）。editor.html の CSP と同じもの。 */
const CLOUD = [
  { host: 'accounts.google.com', paths: ['/gsi/'] },
  { host: 'www.googleapis.com', paths: ['/drive/v3/', '/upload/drive/v3/'] }
];
const isCloud = url => url.protocol === 'https:' && CLOUD.some(c => url.host === c.host && c.paths.some(p => url.pathname.startsWith(p)));
/** VOICEVOX のエンジン（VS-73）も素通し: この端末の http://127.0.0.1（ポートは問わない）と、Tailscale の https://〜.ts.net（既定のポートだけ）。editor2.html の CSP と同じ。 */
const isVoicevox = url => (url.protocol === 'http:' && url.hostname === '127.0.0.1') || (url.protocol === 'https:' && url.port === '' && /^([a-z0-9-]+\.)+ts\.net$/.test(url.hostname));

/** 自動字幕の、聞き取りの部品の置き場（受け取るだけ）。 */
const isModelHost = url => url.protocol === 'https:' && (url.hostname === 'huggingface.co' || /\.(hf\.co|huggingface\.co)$/.test(url.hostname));

/** 保存してある中から探すときの URL: 検索部分・# を除き、フォルダー（/ で終わる）は index.html にする。 */
function cacheKey(url) {
  const u = new URL(url.href);
  u.search = ''; u.hash = '';
  if (u.pathname.endsWith('/')) u.pathname += 'index.html';
  return u.href;
}

async function respond(request, url) {
  const cache = await caches.open(await liveName()); // 自分の版のキャッシュだけを見る（caches.match は全部を見るので使わない）
  const hit = await cache.match(cacheKey(url));
  if (hit) return hit;
  try { return await fetch(request); } // 無ければネット。結果は保存しない。
  catch (_) { return Response.error(); }
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    if (!isCloud(url) && !isVoicevox(url) && !(request.method === 'GET' && isModelHost(url))) event.respondWith(Response.error()); // 外部へは取りに行かない（GET 以外も）
    return; // 決まった宛先は、何もせずブラウザーに任せる
  }
  if (request.method !== 'GET') return;
  if (!url.href.startsWith(self.registration.scope)) return; // この範囲の外は何もしない
  event.respondWith(respond(request, url));
});

/** 1 度に取り直すファイルの数（実験的な初期値）。 */
const REPAIR_BATCH = 8;
/** サーバーに今ある一覧の版。取れなければ null。 */
async function serverVersion() {
  try {
    const res = await fetch(new Request(new URL('./pwa/precache-list.js', self.registration.scope).href, { cache: 'reload' }));
    const m = res.ok ? /^\s*version: '([^']+)'/m.exec(await res.text()) : null;
    return m ? m[1] : null;
  } catch (_) { return null; }
}
/**
 * 足りないファイルだけを取り直す。今あるものは消さない。取る前と取った後にサーバーの版を確かめ、違っていたら、今回足した分だけを外す（版を混ぜない）。
 * @returns {Promise<'ok'|'failed'|'version'>}
 */
async function repairShell() {
  const cache = await caches.open(await liveName());
  const missing = [];
  for (const u of shellUrls()) if (!(await cache.match(u))) missing.push(u);
  if (!missing.length) return 'ok';
  const before = await serverVersion();
  if (before !== SHELL.version) return before === null ? 'failed' : 'version';
  const added = [];
  let failed = false;
  for (let i = 0; i < missing.length && !failed; i += REPAIR_BATCH) {
    await Promise.all(missing.slice(i, i + REPAIR_BATCH).map(async u => {
      try { await cache.add(new Request(u, { cache: 'reload' })); added.push(u); } catch (_) { failed = true; }
    }));
  }
  const after = await serverVersion();
  if (after !== SHELL.version) { // 途中で版が変わった・確かめられない
    for (const u of added) await cache.delete(u);
    return after === null ? 'failed' : 'version';
  }
  return failed ? 'failed' : 'ok';
}
/** 取り直しは 1 つずつ（2 つの画面から頼まれても、同じものを待つ）。 */
let repairing = null;

self.addEventListener('message', event => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting(); // 利用者が「切り替える」を押したときだけ
  } else if (data.type === 'REPAIR') {
    const port = event.ports && event.ports[0];
    if (!repairing) repairing = repairShell().catch(() => 'failed').finally(() => { repairing = null; });
    event.waitUntil(repairing.then(result => { if (port) port.postMessage({ type: 'REPAIRED', result }); }));
  } else if (data.type === 'GET_STATUS') {
    const port = event.ports && event.ports[0];
    if (!port) return;
    event.waitUntil((async () => {
      let cached = 0, name = CACHE_NAME;
      try { name = await liveName(); cached = (await (await caches.open(name)).keys()).length; } catch (_) { cached = 0; }
      port.postMessage({ type: 'STATUS', version: SHELL.version, cacheName: name, cached, total: SHELL.files.length });
    })());
  }
});
