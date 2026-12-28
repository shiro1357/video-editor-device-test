# 立ち絵（表情・口パク・まばたき）の試作の部品（VS-63）

画面には、まだつないでいません。素材の形はまだ確定していません。**実機（iPad・PC）では未確認**で、自動テストは自分で作った図形の画像だけを使っています（配布されている立ち絵素材では試していません）。数値は、すべて**実験的な初期値**です。外部ライブラリはありません。

## ファイル

| ファイル | 中身 |
|---|---|
| `zip.js` | ZIP の読み取り（自前）。展開は `DecompressionStream('deflate-raw')` |
| `pack.js` | ZIP → パーツ画像（PNG だけ）。飛ばしたものは理由つき |
| `mapping.js` | 役割の対応表（選び直し・確かめ・読み戻し） |
| `guess.js` | ファイル名からの最初の案 |
| `calc.js` | 音量 → 口、時刻 → まばたき、表情の切り替え |
| `draw.js` | 重ねる順、画像の解読、canvas への重ね描き |
| `limits.js` | 大きさ・数の上限 |
| `PSD-NOTES.md` | PSD を自前で読む場合の調査メモ |

## 使い方

```js
import { readTachiePack, guessMapping, setSlot, loadImages, createTachieRenderer, volumeEnvelope, mouthTrack, tachieStateAt } from './index.js';

const pack = await readTachiePack(file);              // pack.parts / pack.skipped
let { mapping, unassigned } = guessMapping(pack);     // 案。unassigned は利用者が選ぶ
mapping = setSlot(mapping, 'default', 'mouth', 'open', unassigned[0]);  // 選び直し
const images = await loadImages(pack, mapping);
const renderer = createTachieRenderer({ mapping, images });  // 対応表を直したら作り直す

const track = mouthTrack(volumeEnvelope([pcmL, pcmR], sampleRate));
const state = tachieStateAt({ timeUs, voices: [{ startUs, endUs, sourceInUs, track }], cues });
renderer.draw(g, state, { x, y, scale, flipHorizontal, opacity });
```

後片付けは `renderer.close()` と `closeImages(images)`。

## 対応表

- 役割: 体（`body`、何枚でも・下から順）、手前（`front`、前髪など）、表情ごとの眉（`brows`）・目（`eyes`: open / half / closed）・口（`mouth`: closed / half / open）・その表情だけの部品（`extra`）。
- 重ねる順: 体 → 目 → 口 → 眉 → 表情だけの部品 → 手前。順は固定です。
- 表情に無いものは、同じ表情の近いもの → ふだん（`default`）の表情の順で代えます。
- 部品は、重ねる絵の左上に置きます。切り抜かれた PNG は `offsets` で位置を直します（ZIP からは位置が分からないので、画面で直せるようにする必要があります）。
- 名前からの案は、日本語と英語の一部の言葉だけを見ます。開き方が分からない目・口は当てはめません。体が何枚もあると全部重ねるので、衣装ちがいは利用者が外します。

## 口とまばたき

- 音量は 40ms ごとの RMS。声の 95 % の所の大きさを基準に 3 段にします。同じサンプル列なら同じ結果です。**同じ音のファイルでも、解読したサンプルがブラウザーによって少し違うことはありえます（未確認）。**
- まばたきは 4 秒の区切りに 1 回。位置は、種と区切りの番号だけで決まります（乱数・時計を使いません）。キャラクターごとに種を変えると、そろいません。
- 再生と書き出しで同じ `tachieStateAt` を使えば、同じ時刻は同じ絵になります。

## 上限（`limits.js`）

ZIP 100 MB・項目 2000・PNG 500 枚・1 枚 10 MB / 4096 px・展開の合計 100 MB・使う画像の画素の合計 6400 万。iPad のメモリーで足りるかは未確認です。

## 編集データへの持たせ方（案。仕様はまだ変えていません）

[Project Model v1.4](../../../docs/design/project-model-v1.4.md) には `characters[] = {id, name, subtitleStyle?, voice?}` と、`voiceGroups[]` の `characterId`・`voice.expression` があり、素材の持ち方は未定です。次の形を提案します（次の番号で足す）。

1. **素材はフォントと同じ扱いにする。** 編集データには中身を入れず、`characters[].tachie = {packSha256, mapping}` だけを持つ。`mapping` はこの部品の `tachie-mapping/1` そのもの（名前は ZIP の中の名前）。ZIP 本体は端末内の素材置き場に置き、無ければ「素材が無い」と知らせて書き出さない。iPad と PC で同じプロジェクトを使うので、ドライブに素材を置く機能の対象に ZIP を加える。
2. **画面に出す物は、帯の上の 1 つのクリップ**（種類 `character`）: `{characterId, timelineStartUs, timelineEndUs, transform, look?, blinkSeed?}`。位置・反転・不透明度は今の `transform` と `look` を使う。
3. **口の開きは保存しない。** 同じ `characterId` の `voiceGroups` の音のクリップから、その場で計算する（声を直せば口も直る）。
4. **表情は `voiceGroups[].voice.expression`（表情の名前）を使う。** 声の始まりで切り替え、終わったらふだんに戻す。声の無い所で変えたいときは、クリップに `expressionCues[] = {timeUs, expression}`（時刻はクリップの始まりから。キーフレームと同じく、分割・端の調整で時刻だけをずらす）を足す。
5. まばたきの種は `blinkSeed` に保存し、開き直しても同じ絵にする。

まだ決めていないこと: 名前の一覧と対応表の `id` のどちらで表情を指すか、PSD を素材にする場合の形、個人の素材をドライブに置くときの確認の文言。

## まだ無いもの

画面（ZIP を選ぶ・対応表を直す）、素材の保存、再生・書き出しへの組み込み、音の解読（PCM は呼ぶ側が渡す）。ページの CSP で `createImageBitmap` に Blob を渡せることは、つなぐときに確かめてください。
