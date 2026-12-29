# 追いかけ（トラッカー）の部品 — VS-78

動画の中で指定した四角を追いかけ、コマごとの位置・大きさ・回転を出す。外部ライブラリ・学習済みモデルは使わない自作。
`editor2.html` の右の欄「トラッカー」につないである（VS-83。`app/ui2/track-run.js`・`mask-math.js`）。**実機では未確認。** 数値はすべて「実験的な初期値」。

## 使い方

```js
import { trackSequence, toKeyframes } from './app/tracker/index.js';

const results = await trackSequence({
  frameCount,
  getFrame: async (i) => ({ data, width, height }),   // data は明るさ（1 画素 1 バイト）か RGBA
  anchors: [{ index: 0, box: { x, y, width, height } }], // 指定し直しは、要素を足してもう一度呼ぶ
  signal,          // 中止（AbortController）
  onProgress,      // (done, total)
});
const { position, scale, rotation, lostRanges } = toKeyframes(results, { timesUs, originUs, map });
```

- 結果は `{index, found, box, angle, scale, confidence, visible}`。`found: false` のコマは `box` が null。
- 指定したコマより前は後ろ向きに追う。指定が 2 つ以上あると、その間は両側から追って 1 つにする。
- Worker で動かすときは `worker.js`（やりとりは `worker-handler.js` の先頭）。コマは 1 枚ずつ頼まれる。
- 1 コマずつ自分で回すなら `createTracker(コマ, 四角).step(次のコマ)`。

## 仕組み

1. 指定した四角を手本（最大 56×56 点）にする。
2. 予想の位置（直前の勢い）の周りを、粗い絵で総当たりして候補を選ぶ（明るさをそろえた正規化相互相関）。
3. 細かい絵へ順に、位置・大きさ・回転を小数の画素まで詰める（Gauss-Newton 法。合わない点は軽くする）。
4. 始めの手本でも詰め直して、ずれが積もらないようにする。よく合うときだけ、手本を少し新しい見た目へ寄せる。
5. 確かさが低ければ「見失った」。10 コマ以内に近くで強く一致したら追い直し、それより長ければ指定し直すまで追わない。

## 苦手なこと

- 四角の中に模様がほとんど無い物（`BOX_NOT_TRACKABLE` で断る）。
- 大きく隠れる、横を向くなど形が変わる、1 コマで四角の大きさの 6 割より大きく動く（ただし同じ向きに動き続ける速さは勢いで追える）。
- 見た目がそっくりの物が重なって入れ替わると、乗り移ることがある。
- 見失った所へ、遠くから戻ってきた物は自動では追わない。

## ずれと時間を測る

`node tests/step-c/next-tracker/measure.mjs`（合成した絵。実際の動画・iPad では未確認）。
