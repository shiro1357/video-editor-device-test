// プロジェクトごとの保存先。ready が false の保存先は、まだ中身が無い（選べるが、どこにも送らず端末にだけ保存する）。
// NAS の API が用意できたら: nas-storage.js の中身を書き、ログインの部品を足して、app/editor/cloud-control.js の connect() で保存先ごとに使い分け、ready を true にする。
// NAS の名前・URL は、このリポジトリに書かない（使う人が端末で入力する形にする）。CSP（editor.html・editor2.html の connect-src）の追加も要る。
/** @typedef {'drive'|'nas'} DestinationId */
export const DESTINATIONS = Object.freeze([
  Object.freeze({ id: /** @type {DestinationId} */ ('drive'), label: 'Google ドライブ', ready: true }),
  Object.freeze({ id: /** @type {DestinationId} */ ('nas'), label: 'NAS（準備中）', ready: false })
]);
export const DEFAULT_DESTINATION = /** @type {DestinationId} */ ('drive');
/** 知らない値は、初めの保存先にする。 @param {unknown} id */
export const destinationOf = id => DESTINATIONS.find(d => d.id === id) || DESTINATIONS[0];
