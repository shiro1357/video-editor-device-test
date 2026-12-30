# クリップの絵と音の波形の部品（VS-12、D-068）

クリップの帯に出す「動画の小さな絵」と「音の波形」を作る部品です。編集画面には `app/editor/strip-visuals.js` でつないでいます（VS-15、D-071）。iPad の実機では、まだ確かめていません。
枚数・間隔・大きさの値（`constants.js`）は「実験的な初期値」です。

## 窓口（`index.js`）

| 窓口 | 内容 |
|---|---|
| `createBrowserClipVisuals({createCanvas, thumbHeight, onChange, useCache})` | 本物の部品で組み立てる。`thumbHeight` は絵の高さ（画面の画素 = CSS px × `devicePixelRatio`、整数）。`onChange` は、絵や波形が増えたときに呼ばれる |
| `createClipVisuals({host, openSource, cache, thumbHeight, onChange, …})` | 動画を開く所・canvas・時計・覚える所を外から渡す形（テスト用） |
| `forgetVisuals({sha256, size})` | 覚えた分のうち、その動画の分を消す。部品を開いていなくても呼べる。消せたら `true` |
| `openVisualSource`・`createVisualCache`・`createIdbVisualBackend`・`planTiles`・`createPeaks`・`slicePeaks` など | 中の部品（テストと、別の使い方のため） |

`createBrowserClipVisuals` が返すもの:

| 呼び方 | 内容 |
|---|---|
| `addMedia({key, file, fingerprint, wave})` | 動画を足す。`key` は編集データの素材の id。`fingerprint`（`{sha256, size}`）を渡すと、作ったものを覚える |
| `removeMedia(key)`・`hasMedia(key)` | 動画を外す（覚えた分は残る）・あるか |
| `setView({clips, viewWidth, tileHeight, centerX})` | 帯の今の並びを伝える。描くたびに呼んでよい（変わっていなければ何もしない）。画面の中央に近い絵から作り、外れたものは取りやめる |
| `drawClip(g, clip, {viewWidth, thumbs, wave, scale})` | 1 つのクリップを、渡した canvas の描画先に描く。返り値 `{tiles, missing}` は、画面に入る絵の数と、まだ無い数 |
| `request(key, 時刻の並び, nearUs)`・`pictureAt(key, 時刻)` | 帯の並びではなく、時刻を直接渡して頼む・受け取る。受け取った絵はその場で描き、持ち続けない |
| `peaksOf(key)`・`mediaState(key)`・`stats()` | 波形の数・動画ごとの様子（大きさ・長さ・失敗の理由・波形の進み）・今の資源の数 |
| `stopWave(key)`・`startWave(key)`・`retry(key)` | 波形の中止・続きから再開・失敗した動画をもう一度試す（自動では繰り返さない） |
| `pause(理由)`・`resume(理由)` | 止める・続ける。`pause` は解読器が閉じ終わってから返る。理由は別々に数え、全部の理由が無くなるまで再開しない |
| `forget({sha256, size})`・`dispose()` | その動画を外して、覚えた分も消す・全部片付ける |

`clip` は `{mediaKey, sourceInUs, sourceOutUs, x, width}`。`x`・`width` は帯での**本当の**左端と幅（CSS px。画面の外にはみ出してよい）。時刻は整数マイクロ秒で、区間は `[始まり, 終わり)`。

## 編集画面の帯（`app/editor/clip-strip.js`）へつなぐ手順

VS-15 でつないだとき、下の手順から変えた所:

- **`fingerprint` は、編集データの指紋をそのまま渡さない。** 編集データは `{sizeBytes, sha256: '…'}`（`sha256:` が付かない）、保存庫の印は `{size, sha256: 'sha256:…'}`。そのまま渡すと、動画を消しても覚えた分が残る。`storeFingerprint()` で保存庫の形に直す。
- `addMedia` は、`openEditor` ではなく帯を描くときに呼ぶ（追加・元に戻すのあとも、同じ所で足りる）。
- クリップの地の色も canvas に描く（箱は枠と番号だけ）。波形は CSS の 1 px ごと（`scale: 1`）に描く（iPad で描く量を半分にするため）。
- 再生のボタンを押して、映像の準備を待っている間（`wantPlay`）も止める。

1. **canvas を 1 枚足す。** `createClipStrip` の `layer`（クリップの箱）の後ろに、帯と同じ大きさの canvas を置く。クリップごとに canvas を作らない。箱の背景色は透かし、枠・番号・つまみは今のまま上に出す（canvas は `pointer-events: none`）。`setWidth(w)` で、canvas の大きさを `w × devicePixelRatio` に直す。
2. **描く所を足す。** `render()` で `visibleClips` を回すとき、`r.x0`・`r.x1`（本当の端）を使って次の形にする。`drawX0`・`drawX1` は切った後の端なので、使うと絵と波形がずれる。
   ```js
   const list = visibleClips(clips, m.frameRate, v).map(r => ({
     mediaKey: r.clip.assetId, sourceInUs: r.clip.sourceInUs, sourceOutUs: r.clip.sourceOutUs, x: r.x0, width: r.x1 - r.x0
   }));
   visuals.setView({ clips: list, viewWidth: width, tileHeight: 32 });
   for (const c of list) visuals.drawClip(g, c, { viewWidth: width, thumbs: { top: 6, height: 32 }, wave: { top: 38, height: 16, color: '…' }, scale: devicePixelRatio });
   ```
   （`clips` の項目の名前は、つなぐときの `session.clips` に合わせる。）長さ調整の途中は、`previewTrim` のあとの `clips` を使う。
3. **描き直しの合図。** `render()` は、変わっていないと何もしない。`onChange` で `lastKey = ''` にして、次の画面の更新で描く。
4. **作る・片付ける。** `page.js` の `openEditor` で作り、素材ごとに `addMedia({ key: assetId, file: materials.fileOfAsset(assetId), fingerprint })` を呼ぶ（`sha256`・`size` は、保存庫の印と同じもの）。「追加」で素材が増えたときは、`hasMedia` で確かめてから足す。`closeEditor` で `dispose()` を待つ。`dispose()` は `materials.clear()` より前。
5. 再生が進む間も `setView`・`drawClip` は呼んでよい（止まっている間は、手元の絵と波形だけを描く）。

## 呼ぶ順番

| 場面 | 順番 |
|---|---|
| 再生 | `startPlay()` の中で、`engine.play()` の**直前**に `visuals.pause('play')` を呼ぶ。**待たない**（待つと、押した瞬間に音を始められない）。動いている解読器は、呼んだその場で閉じる（ちょうど用意している途中なら、できた直後に閉じる） |
| 再生が止まった | **`!playing && !startingPlay` のときだけ** `visuals.resume('play')`。`playing` だけで決めると、`engine.play()` が始まる途中の知らせ（まだ `playing` が `false`）で再開してしまう。止まり方はいくつもある（ボタン・最後まで・中断・音を始められない・`play()` の失敗）ので、場面ごとに書かず、毎フレーム呼ばれる `refresh()` の先頭（早く返る所より前）でこの条件を見て呼ぶ。理由は名前で覚えるので、何度呼んでもよい |
| 画面が隠れた・戻った | `visibilitychange` で `pause('hidden')`・`resume('hidden')`。隠れている間に端末が解読器を閉じると失敗になり、`retry()` まで戻らないため（iPad での動きは未確認） |
| 書き出し | `exportVideo` で、`fn(…)` の前に `await visuals.pause('export')`。`finally` で `resume('export')` |
| 指で動かしている間 | 止めなくてよい。実機で重いと分かったら `pause('touch')`・`resume('touch')` を足す |
| 保存庫の動画を消した | `mediaStore.remove(...)` が**できたあと**に、編集中なら `visuals.forget(...)`、そうでなければ `forgetVisuals(...)`。失敗しても、動画を消したことは変わらない（残った分は、古いものから消える）。**同じ SHA-256 と大きさの動画がまだ保存庫にあるときは呼ばない**（`dropDuplicate` で重複の片方を消したときなど。編集中の同じ動画まで帯から外れる） |

一時停止中の編集画面は、再生の部品も解読器を 1 つ持っています。この部品の 1 つと合わせて、最大 2 つになります（再生中と書き出し中は、この部品は 0）。

## 決まりごと

- **解読器は同時に 1 つ。** 絵が先、波形が後。波形の途中で絵が要るようになったら、区切って絵を作り、続きから再開する。
- **絵の順番**は、画面の中央に近い順。ただし、同じ組（キーフレームから次のキーフレームの手前まで）の中だけは、時刻の順にまとめる（同じコマを何度も解読しないため）。
- **絵の時刻**は 1/32 秒の 2 倍・4 倍…の格子にそろえる。絵の左端の時刻から見て、最大で絵 1 枚分だけ前のコマになる。クリップの区間の外のコマは出さない。まだ無い所は空けておき、別の時刻の絵で埋めない。
- **波形**は、元の音の 256 サンプルごとの最小・最大（Int16）。左右は 1 本にまとめる。切り出しの始まり・終わり・列の境目はサンプル番号で決める。答えの細かさは 256 サンプル（48 kHz で約 5 ミリ秒）なので、クリップの端では、最大 255 サンプル分だけ外の音が入る。
- モノラルの波形は、元の音の大きさのまま（再生では左右 0.7071 倍になる）。
- **動画を開けない理由**は再生の部品と同じ（H.264 以外・3 チャンネル以上など）。音声を解読できない動画は、絵も出ない。
- **覚える所**は IndexedDB の `clip-visuals-v1`。全部で 64 MB まで、使っていない順に消す。端末の空きが 256 MB より少ないときは覚えない。中身は、小さな JPEG と波形の数、動画の SHA-256 と大きさ、時刻。ファイル名は入れない。消えても作り直せる。
- 解読器を確実に閉じるため、`decode-session.js` は Mediabunny の公開でない名前（`_createDecoder`）を使っている。**Mediabunny を差し替えるときは、`tests/step-c/clip-visuals/` を通すこと**（形が違えば `LIBRARY_MISMATCH` で止まる）。

## 測るページ

`app/clip-visuals-check.html`。保存庫の動画を選ぶと、最初の 1 枚まで・画面 1 枚分・波形の全部の時間を測り、JSON（`vs12-clip-visuals/1`）を保存できる。
