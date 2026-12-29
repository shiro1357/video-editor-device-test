# app/gpu — 番号 5 の見た目を WebGL2 で描く部品（VS-56。VS-64 で再生と書き出しにつないだ）

再生と書き出しは `app/playback/look-scene.js` を通して使う（見た目の値がある編集だけ）。headless の Chromium の自動テストだけで確かめた。**iPad の Safari・ホーム画面のアプリでは未確認**（見え方・速さ・メモリのどれも）。
下の種類の名前・式・数値は、指示や仕様に無いので、**すべて実験的な初期値**。

## 使い方

```js
import { createRenderer, layerState } from './gpu/index.js';
import { sceneMixAt, sceneBrightnessAt } from './playback/draw-scene.js';

const renderer = createRenderer(canvas, { onLost: () => { /* 画面に知らせる。作り直すのは呼ぶ側 */ } });
// 再生も書き出しも同じ呼び方。tUs は編集のコマの始まりの時刻
renderer.render({
  width: sequence.width, height: sequence.height,          // 編集の画面
  fit: sequence.fit, background: sequence.background,      // 省略は contain・black
  items: [                                                 // 奥 → 手前
    { source, look: clip.look, transform: layerState(clip, tUs, sequence), fade: sceneBrightnessAt(clip, tUs, frameRate) },
    { transition: { type: clip.transitionType, progress: sceneMixAt(clip, tUs, frameRate), from: [前の場面の層], to: [後ろの場面の層] } }
  ]
});
```

- `canvas` は `<canvas>` でも `OffscreenCanvas` でもよい。大きさは呼ぶ側が決める。比率が違えば、画面を中央に収める。出力は透明を掛けた値（premultiplied）。ほかの場所で 2D の context を作った canvas は使えない。
- 描いた絵は、**同じ処理の中で**（`await` を挟まずに）`new VideoFrame(canvas)` や `drawImage` で取り出す。後で読むなら `preserveDrawingBuffer: true`。
- 片付けは `renderer.dispose()`。

### 層

| 項目 | 中身 |
|---|---|
| `source` | `ImageBitmap`・`VideoFrame`・canvas。呼ぶ側が持ち主（ここでは閉じない） |
| `look` | 仕様 §2.1 の `look` そのまま |
| `transform` | `positionX`・`positionY`（画面の画素、中央からのずれ）・`scaleX`・`scaleY`・`rotationDeg`・`opacity`・`anchorX`・`anchorY`。`layerState` が、クリップの `transform`・`keyframes`・`animation` から作る |
| `fit` | 層ごとに変えるとき（省略は全体の `fit`） |
| `fade` | 0（黒）〜1。今の「暗くなる切り替え」（`fadeInUs`・`fadeOutUs`） |
| `turn` | 素材の向きの直し（0・90・180・270、時計回り） |

**向き**: この部品は、`source` の画素をそのまま使う。動画の回転の情報は読まない。`VideoFrame` を直接渡すときに回転が自動で当たるかは**確かめていない**。再生と書き出し（`look-scene.js`）は、コマをいったん `VideoSample.draw` で 2D の canvas に描いて（向きはここで当たる）から渡すので、`turn` は使わない。
**文字**: 呼ぶ側が、画面と同じ大きさの透明な canvas に（位置は中央のまま）描いて層にする。位置・変形は `layerState` の値を渡す。
**重ねた写真・文字など、切り替えに混ぜないもの**は、`transition` の外に書く。

## 描くものの決まり（この部品で決めたこと）

- 順: 背景を抜く → 明瞭度 → 色の調整 → モザイク → ぼかし → 置く（切り抜き・反転・図形マスク・位置と拡大と回転・不透明度・混合）。
- 色は sRGB の値のまま計算する（今の 2D の描き方と同じ。Render Plan §5.2 の linear light ではない）。
- **色**: 順は、色温度・色合い → 明るさ → コントラスト → ハイライト・影 → 色相（CSS の `hue-rotate` と同じ行列）→ 彩度 → 自然な彩度。色合いは + で赤紫、色温度は + で暖色。式と係数は `color.js`。
- **明瞭度**: 短い辺の 1 % の sigma でぼかした絵との差を足す（−は引く）。
- **クロマキー**: 明るさを除いた色（CbCr）の近さで抜く。緑のかぶり（色移り）は直さない。灰色を指定すると、白・黒も抜ける。
- **切り抜き**: `left` などは素材の割合。残りの絵は動かない・大きくならない。`tiltDeg` は、切り抜きの窓を動かさずに中の絵を時計回りに回す。**角に出るすき間は、自動で拡大して埋めない**（透明になる）。
- **反転**: 素材の箱の中央で返す。切り抜き・マスクは素材の側に付くので、一緒に返る。
- **マスク**: 図形は `rectangle`・`ellipse`・`triangle`・`diamond`・`star`・`heart`。位置は素材の中央からのずれ、大きさは素材の辺の割合（省略は 1）。`cornerRadius` は四角だけで、1 で短い辺の半分。`feather` 1 は、短い辺の半分の幅のぼけ。
- **モザイク・ぼかし**: `blockPx`・`radiusPx` は、**拡大する前の置き方での画面の画素**（素材やプレビューの大きさが違っても同じに見え、拡大すると一緒に大きくなる）。sigma は `radiusPx` の半分。ます目の色は中央の 1 画素。素材の外へはにじまない。
- **アンカー**: 素材の箱の中の割合の点を、画面の中央 + 位置に置く（Render Plan §5.2）。
- **混合**: W3C の式（Canvas 2D の `globalCompositeOperation` と同じ）。切り替え中の層の混合は、同じ側（前・後ろ）の中だけに効き、下の段には効かない。

## 切り替え（`transitionType` の名前）

`mix`（混ぜる。省略と同じ）・`fade-black`（暗転）・`fade-white`（白）・`slide-left`・`slide-right`・`slide-up`・`slide-down`（押し出し。名前は動く向き）・`zoom`。進みは直線。

VS-92 で足したもの: `spin`・`page-turn`・`over-left`・`over-right`・`over-up`・`over-down`・`digital-noise`・`light-leak`。テンプレートと一緒に足したもの: `wipe-left`・`wipe-right`・`wipe-up`・`wipe-down`・`circle-open`・`circle-close`・`clock-wipe`・`blinds`・`pixelate`・`blur-fade`（`shaders-more.js`。動きは `docs/design/project-model-v1.9.md` §6）。

## 見た目の効果（`look.effects`、VS-92）

`effects.js`。色・モザイク・ぼかし・マスク・一部だけのモザイク（層の `covers`）まで当てた 1 枚に効果をかけ、そのあとで置く。だから隠した所はずれない。動く効果の値は、層の `effectTime`（`effectTime(look, tUs)`）で渡す。決まりは `docs/design/project-model-v1.9.md`。試験は `node tests/step-c/effects9/browser_effects9.mjs`。

## アニメーション（`animation.*.type` の名前）

`fade`・`slide-left`・`slide-right`・`slide-up`・`slide-down`・`zoom`・`bounce`・`wiggle`・`pulse`・`spin`。大きさは `animation.js`。
`slide-*` は動く向き（`in` は反対側の外から入り、`out` はその向きへ出る）。ほかの `out` は `in` の逆向き。`loop` は 1 回の始まりと終わりが止まった形（`spin` は 1 回で 1 周）。
キーフレームがある値は `transform` の代わりになり、その上にアニメーションを足す（位置・角度）・掛ける（大きさ・不透明度）。

## 失敗の知らせ方

`GpuRenderError`（`code`）: `WEBGL2_UNAVAILABLE`・`CONTEXT_LOST`・`DISPOSED`・`UNKNOWN_TYPE`（知らない図形・切り替え・アニメーション・混合）・`SOURCE_TOO_LARGE`・`INVALID_INPUT`（閉じた絵など）・`GL_ERROR`。
画面の失効は `onLost` で 1 回知らせ、そのあとは描かない。自分では作り直さない。失敗した `render` は canvas を書き換えない。

## 試験

`node --test tests/step-c/next-gpu/core.test.mjs`（計算）、`node tests/step-c/next-gpu/browser_gpu.mjs`（描いた画素。Playwright が要る）。

## 再生と書き出しへのつなぎ方（VS-64）

`app/playback/look-scene.js` が、この部品を使う。下の決まりは、どれも実験的な初期値。

- **GPU を使うのは、値のある編集だけ**（`look`・`keyframes`・`animation`・`transitionType`・不透明度・アンカー・`fit: cover`）。値が無ければ、今までの 2D の描き方のまま。GPU の部品は、最初に描くときに作る（起動しただけでは作らない・試さない）。
- 塗りつぶし（`cover`）は場面だけ。重ねた写真は、はめ込みのまま置く。
- 透明の背景は、動画に透明が無いので、黒の上に重ねて出す。
- 文字は、この部品を通さない。変形・動きがある文字は、画面と同じ大きさの canvas に描いてから 2D で当てる（拡大した文字はぼける。画面より大きい文字は、はみ出した分が欠ける）。位置だけが動く文字は、今までの描き方で位置を変える。
- 失敗: 作れない・失効したあとは、作り直さない（編集を開き直すと、新しく作る）。再生の理由は、WebGL2 が使えないとき `PROJECT_UNSUPPORTED`、失効などは `DECODE_FAILED`（`details.reason` にくわしい理由）。書き出しは `GPU_UNAVAILABLE`・`GPU_CONTEXT_LOST`・`GPU_FAILED`。
- 試験: `node --test tests/step-c/look5/wiring.test.mjs`、`node tests/step-c/look5/browser_look5.mjs`。
