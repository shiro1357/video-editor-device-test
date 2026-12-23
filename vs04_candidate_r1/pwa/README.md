# app/pwa — オフライン起動の土台（VS-01f）

ビルドなしの ES Modules（と、`precache-list.js` だけ Service Worker 用の classic script）。入口は `app/index.html`。
実機（iPad Safari・ホーム画面のアプリ・Windows Chrome）での確認は未完了（`docs/testing/pending-device-checks.md` の P-12〜P-14）。数値・名前は「実験的な初期値」。

| ファイル | 役割 |
|---|---|
| `../sw.js` | Service Worker。一覧のファイルを保存し、「保存優先、無ければネット」で返す。自動では切り替えない |
| `precache-list.js` | 保存するファイルの一覧（書き下ろし）と版 `version` |
| `shell-controller.js` / `shell-state.js` | 登録・状態の取得・更新の確認・「切り替える」／状態の決め方と文言 |
| `connectivity.js` / `online-features.js` | 接続状態（「オンラインと思われる」）／ネットが要る機能の宣言と、オフラインで断る仕組み |
| `persist.js` / `report.js` | `navigator.storage.persist()` など／「状態を保存」の JSON |
| `icons/` | アプリのアイコン（192・512・iOS 用 180） |

## 更新の仕組み（版を上げるとき）

1. `app/` の中のファイルを 1 つでも変えたら、`precache-list.js` の **`version` を変える**（この 1 行だけ。ファイルを足したり消したりしたら、一覧の配列も直す）。
2. 公開すると、ブラウザーは `sw.js` と `precache-list.js`（importScripts したファイル）が変わったことで新しい版に気づく（登録時に `updateViaCache: 'none'`）。入口ページを開いたときと「新しい版を確認する」を押したときに確認する。
3. 新しい版は裏で保存され、**待機**になる。入口ページに「新しい版があります」と出る。「切り替える」を押すまで、動いている版・画面はそのまま。
4. 押すと、新しい版が有効になり、ページが読み直される。そのとき、**同じフォルダーの**古い版のキャッシュだけが消える（ほかのフォルダーの版・OPFS・IndexedDB・ほかの名前のキャッシュは消えない）。

**`version` を変え忘れると、端末は古いファイルを使い続けます**（保存優先のため）。キャッシュ名は `app-shell-v2-<フォルダー>:<版>`（フォルダーは Service Worker の範囲のパスを `encodeURIComponent` したもの）。`v2` は、保存の仕組み自体を作り直すときだけ変える。

- `v2` にした理由（VS-04-fix1）: 公開済みの古い版の `sw.js` は、同じサイトの `app-shell-v1-` で始まる保存を、ほかのフォルダーのものまで全部消す。名前を変えれば消されない。
- 端末に残っている `app-shell-v1-` の保存には触らない（どのフォルダーのものか分からないため）。

## 保存の一部が消えたとき

保存数が一覧の数より少なければ「準備が足りない」と出し、「準備できた」とは出さない。ネットにつながっていれば、入口ページを開いたとき・ネットに戻ったとき・「新しい版を確認する」を押したときに、**足りないファイルだけ**を取り直す（今あるものは消さない）。取り直しの前と後に、サーバーの `precache-list.js` の版が動いている版と同じかを確かめ、違えば今回足した分を外す（版を混ぜない）。その場合は、新しい版への切り替えで直る。

## アイコンの作り方

`node tests/step-c/offline-shell/make_icons.mjs` が、`icons/` の 3 つの PNG を作り直す（Node だけ。外部の画像・ロゴ・フォントは使わず、紺の地・白い三角・タイムラインの帯・橙の再生ヘッドを計算で描く）。見た目を変えるときは、この道具の図形を直して実行する。

## オンライン専用機能

```js
import { registerOnlineFeature, isAvailable, describeUnavailable } from './pwa/online-features.js';
registerOnlineFeature({ id: 'voicevox', label: '音声合成（Voicevox 連携）' });
if (!isAvailable('voicevox')) showMessage(describeUnavailable('voicevox')); // 「ネットにつながっていないので使えません」
```
