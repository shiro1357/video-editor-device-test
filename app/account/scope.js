// アカウントごとのデータ分け。ページのいちばん初めに読む（module ではない。どの部品よりも先に動く）。
// 今のプロフィール（ns）が空なら何もしない（今までの端末内のデータそのまま）。
// 空でなければ、localStorage の鍵と IndexedDB の名前に ns を足して、別のアカウントの置き場にする。新しい機能が足す置き場も自動で分かれる。
// - 端末で共通のもの（下の SHARED）は分けない。動画などのファイル（OPFS）も分けない（端末に残る共通の素材）。
// - 同じ端末の利用者から隠す仕組みではない。
// - ns はページを開いた時に決まり、開いている間は変わらない（切り替えは読み直し）。
(function (root) {
  'use strict';
  var REGISTRY = 'account.profiles/1';
  var SHARED_KEYS = [REGISTRY, 'editor.cloud/1', 'editor.cloud-client-id/1'];
  var SHARED_DBS = ['clip-visuals-v1']; // 動画から作り直せる絵と波形の控え
  var PREFIX = 'acct:';

  function install(win) {
    var storage = null, rawGet, rawSet, rawRemove, rawOpen;
    try { storage = win.localStorage; } catch (_) { storage = null; }
    var proto = storage ? Object.getPrototypeOf(storage) : null;
    if (proto) { rawGet = proto.getItem; rawSet = proto.setItem; rawRemove = proto.removeItem; }
    function read() {
      try { var r = JSON.parse((storage && rawGet.call(storage, REGISTRY)) || 'null'); if (r && Array.isArray(r.profiles)) return r; } catch (_) { /* 読めなければ、初めの形 */ }
      return { active: '', profiles: [] };
    }
    function write(reg) { rawSet.call(storage, REGISTRY, JSON.stringify(reg)); }
    var active = read().active;
    var ns = typeof active === 'string' && /^[0-9a-z-]{1,64}$/.test(active) ? active : '';
    var keyOf = function (k) { k = String(k); return SHARED_KEYS.indexOf(k) >= 0 ? k : PREFIX + ns + ':' + k; };
    var dbOf = function (n) { n = String(n); return SHARED_DBS.indexOf(n) >= 0 ? n : n + '@' + ns; };
    if (ns && proto) {
      proto.getItem = function (k) { return rawGet.call(this, this === storage ? keyOf(k) : k); };
      proto.setItem = function (k, v) { return rawSet.call(this, this === storage ? keyOf(k) : k, v); };
      proto.removeItem = function (k) { return rawRemove.call(this, this === storage ? keyOf(k) : k); };
    }
    var idb = win.indexedDB, idbProto = idb ? Object.getPrototypeOf(idb) : null;
    if (idbProto) rawOpen = idbProto.open;
    if (ns && idbProto) {
      idbProto.open = function (name, version) { return arguments.length > 1 ? rawOpen.call(this, dbOf(name), version) : rawOpen.call(this, dbOf(name)); };
      var rawDelete = idbProto.deleteDatabase;
      if (rawDelete) idbProto.deleteDatabase = function (name) { return rawDelete.call(this, dbOf(name)); };
    }
    return {
      ns: ns, read: read, write: write,
      /** 分ける前の名前で IndexedDB を開く（ほかのプロフィールの中身を確かめる時だけ使う）。 */
      openRaw: rawOpen ? function (name, version) { return rawOpen.call(idb, name, version); } : null
    };
  }

  if (typeof module === 'object' && module.exports) module.exports = { install: install };
  else root.accountScope = install(root);
})(typeof self !== 'undefined' ? self : this);
