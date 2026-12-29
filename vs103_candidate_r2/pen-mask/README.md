# ペンツール（自由な形のマスク）の部品（VS-79）

指で点を置いて形を作り、切り抜きやモザイクの範囲にするための部品です。`editor2.html` の右の欄「ペンツール」と `app/gpu` につないであります（VS-83。下の「描画へのつなぎ方（案）」は、つなぐ前の案です）。**実機（iPad・PC）では未確認**です。数値は、すべて**実験的な初期値**です。外部ライブラリはありません。

## ファイル

| ファイル | 中身 |
|---|---|
| `shape.js` | 形の持ち方、検査（`validateShape`）、曲線の計算 |
| `ops.js` | 点を足す・動かす・消す、線の上に足す、角と曲線、つまみ、閉じる、全体を動かす |
| `gesture.js` | 指の当たり判定、押す → 動かす → 離す |
| `raster.js` | 形を白黒の型にする（ぼかし・反転） |
| `limits.js` | 点の上限（64）、当たり判定の半径（22 px）など |

## 形の持ち方

`{points: [{x, y, mode, inX, inY, outX, outY}], closed}`

- `x`・`y` は素材に対する割合（0〜1）。
- `in`・`out` はつまみで、点からのずれ（−1〜1）。両方 0 なら直線。
- `mode` は `corner`（つまみが別々）か `smooth`（一直線）。

## 指の操作（案）

| 操作 | 形が開いているとき | 閉じているとき |
|---|---|---|
| 何も無い所・線をタップ | 点を打つ | 線なら点を足す。ほかは選ぶのをやめる |
| 何も無い所から引く | 点を打って、曲線のつまみを引き出す | — |
| 始めの点をタップ | 閉じる（3 点以上） | （普通の点と同じ） |
| 点をタップ | 選ぶ。もう一度で角 ↔ 曲線 | 同じ |
| 点・つまみを引く | 動かす | 同じ |
| 線・形の中を引く | — | 全体を動かす |

点を消すのは、画面のボタンから `deletePoint(state, state.selected)` を呼びます。つまみを片方だけ曲げる操作は `moveHandle(..., {independent: true})` で、指の操作には割り当てていません。

## 使い方

```js
import { createState, startGesture, dragTo, endGesture, toShape, rasterizeMask } from './pen-mask/index.js';

let state = createState();                 // 保存した形から: createState(shape)
const view = { x, y, width, height };      // 画面の上で素材が置かれている四角（CSS px）
let g = startGesture(state, view, sx, sy); // pointerdown
g = dragTo(g, sx2, sy2);                   // pointermove（g.state を描く）
state = endGesture(g);                     // pointerup
// pointercancel・2 本目の指: g を捨てて、state は変えない

if (state.closed) {
  const alpha = rasterizeMask(toShape(state), 640, 360, { feather: 0.05, invert: false }); // Uint8Array
}
```

素材を回転・反転して置いているときは、指の位置を、回す前・返す前の位置に直してから渡します。画面に形を描くのは、呼ぶ側です。

## 今の描画（`app/gpu`）へのつなぎ方（案。まだ変えていません）

今の `look.mask` は、図形の縁からの距離をシェーダーで計算します。ペンの形は点の数が決まらないので、型の画像を渡します。

1. `names.js` の `MASK_SHAPES` の**終わり**に `'pen'` を足す。
2. `renderer.js`: `mask.shape === 'pen'` のとき、`rasterizeMask({points, closed: true}, w, h, {feather})` を作り、1 色のテクスチャ（`R8`。`UNPACK_ALIGNMENT` を 1 にする）にして `uMaskTex` に置く。大きさは、素材の縦横比のまま、長い辺を 1024 くらいまで。取り込むときは `UNPACK_PREMULTIPLY_ALPHA_WEBGL` などの設定が影響しないことを確かめる。
3. `shaders.js`: `uShape` が pen なら `float m = texture(uMaskTex, uv).r;`。`uv` は、今のマスクと同じ場所の値（反転のあと、傾きの前）を使う。反転は、今と同じく `uInvert` で行う（型は `invert: false` で作る）。
4. 型は、形・ぼかし・大きさが変わったときだけ作り直す（毎コマ作らない）。

ペンの形では `centerX`・`centerY`・`width`・`height`・`rotationDeg`・`cornerRadius` を使いません。

**モザイクの範囲にするとき**: 今の `look.mask` は「層そのものを切り抜く」もので、`look.mosaic` は層の全体にかかります。顔の所だけモザイクにするには、同じ素材の層を 2 枚重ねます（下: そのまま。上: `mosaic` とペンのマスク）。

## 編集データに足す値（案。仕様書はまだ変えていません）

```json
"look": {"mask": {"shape": "pen", "feather": 0.05, "invert": false,
  "points": [{"x": 0.2, "y": 0.2, "mode": "corner", "inX": 0, "inY": 0, "outX": 0, "outY": 0}]}}
```

- `shape: "pen"` のときは `points`（3〜64 個。閉じた形として扱う）が必須。`closed` は保存しない。
- 閉じるまでは `look.mask` を書かない（途中の形は画面の側で持つ）。
- 今の検査（`validate-project-v5.js`）は `points` を「知らない項目」にするので、次の番号の仕様と一緒に直す。
- トラッカー（VS-78）で物に合わせて動かすには、時刻ごとのずれ・大きさを別に持つ必要があります（ここでは決めていません）。

## 試験

`node --test tests/step-c/next-pen-mask/*.test.mjs`
