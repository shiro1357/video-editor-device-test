# 立ち絵（表情・口パク・まばたき）の部品（VS-63・VS-85・VS-91）

新しい画面（`editor2.html`）の「VOICEVOX」→「立ち絵」から使います。**実機（iPad・PC）では未確認**で、自動テストは自分で作った図形の画像だけを使っています（配布されている立ち絵素材では試していません）。数値は、すべて**実験的な初期値**です。外部ライブラリはありません。編集データの形は [project-model-v1.6-tachie.md](../../docs/design/project-model-v1.6-tachie.md)。

## ファイル

| ファイル | 中身 |
|---|---|
| `zip.js` | ZIP の読み取り（自前）。展開は `DecompressionStream('deflate-raw')` |
| `psd.js` | PSD の読み取り（自前）。レイヤーの一覧と、使うレイヤーだけの解読。範囲は [PSD-NOTES.md](PSD-NOTES.md) |
| `pack.js` | 中身の先頭で PSD か ZIP かを分ける。ZIP → パーツ画像（PNG だけ）。飛ばしたものは理由つき |
| `mapping.js` | 役割の対応表（選び直し・確かめ・読み戻し） |
| `guess-pack.js`・`guess.js`・`guess-psd.js` | 最初の案。ZIP はファイル名から、PSD は名前・見える/隠す・重なりの順から |
| `calc.js` | 音量 → 口、時刻 → まばたき、表情の切り替え |
| `draw.js` | 重ねる順、画像の解読、canvas への重ね描き |
| `limits.js` | 大きさ・数の上限 |
| `scene.js` | 時刻 → 表情・口・目と、置き場所 |
| `store.js` | 端末内の素材の置き場 |
| `runtime.js`・`shared.js` | 再生と書き出しで描く係（画面で 1 つ） |
| `PSD-NOTES.md` | PSD の読む範囲と、使えないレイヤーの決め方 |

## 使い方

```js
import { readTachiePack, guessMapping, setSlot, loadImages, originsOf, createTachieRenderer, volumeEnvelope, mouthTrack, tachieStateAt } from './index.js';

const pack = await readTachiePack(file);              // pack.parts / pack.skipped
let { mapping, unassigned } = guessMapping(pack);     // 案。unassigned は利用者が選ぶ
mapping = setSlot(mapping, 'default', 'mouth', 'open', unassigned[0]);  // 選び直し
const images = await loadImages(pack, mapping);
const renderer = createTachieRenderer({ mapping, images, origins: originsOf(pack, mapping) });  // 対応表を直したら作り直す

const track = mouthTrack(volumeEnvelope([pcmL, pcmR], sampleRate));
const state = tachieStateAt({ timeUs, voices: [{ startUs, endUs, sourceInUs, track }], cues });
renderer.draw(g, state, { x, y, scale, flipHorizontal, opacity });
```

後片付けは `renderer.close()` と `closeImages(images)`。

## 対応表

- 役割: 体（`body`、何枚でも・下から順）、手前（`front`、前髪など）、表情ごとの眉（`brows`）・目（`eyes`: open / half / closed）・口（`mouth`: closed / half / open）・その表情だけの部品（`extra`）。
- 重ねる順: 体 → 目 → 口 → 眉 → 表情だけの部品 → 手前。順は固定です。
- 表情に無いものは、同じ表情の近いもの → ふだん（`default`）の表情の順で代えます。
- 部品は、重ねる絵の左上に置きます。切り抜かれた PNG は `offsets` で位置を直します（ZIP からは位置が分からないので、画面で直します）。PSD は、レイヤーの位置に置きます。位置は素材から読むので編集データに入れず、`offsets` はそこからのずれです。
- 名前からの案は、日本語と英語の一部の言葉だけを見ます。開き方が分からない目・口は当てはめません。体が何枚もあると全部重ねるので、衣装ちがいは利用者が外します。

## 口とまばたき

- 音量は 40ms ごとの RMS。声の 95 % の所の大きさを基準に 3 段にします。同じサンプル列なら同じ結果です。**同じ音のファイルでも、解読したサンプルがブラウザーによって少し違うことはありえます（未確認）。**
- まばたきは 4 秒の区切りに 1 回。位置は、種と区切りの番号だけで決まります（乱数・時計を使いません）。キャラクターごとに種を変えると、そろいません。
- 再生と書き出しで同じ `tachieStateAt` を使えば、同じ時刻は同じ絵になります。

## 上限（`limits.js`）

ZIP・PSD 100 MB・PSD のレイヤー 2000（使えるもの 500）・ZIP の項目 2000・PNG 500 枚・1 枚 10 MB / 4096 px・展開の合計 100 MB・使う画像の画素の合計 6400 万。iPad のメモリーで足りるかは未確認です。
