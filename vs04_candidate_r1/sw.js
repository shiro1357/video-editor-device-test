// この古い版は公開を終えました。端末に残った保存（このフォルダーの分だけ）を消して、自分の登録を外します。
// 編集データと動画（IndexedDB・OPFS）には触りません。最新の編集画面は ../app/editor2.html です。
'use strict';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const prefix = 'app-shell-v2-' + encodeURIComponent(new URL(self.registration.scope).pathname) + ':';
    await Promise.all((await caches.keys()).filter(n => n.startsWith(prefix)).map(n => caches.delete(n)));
    await self.registration.unregister();
  })());
});
