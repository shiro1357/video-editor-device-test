# 同梱の文字の形（フォント）

動画の上に描く文字（テロップ）に使う。端末に入っているフォントは使わない（iPad と PC で形が違うため）。

| | |
|---|---|
| ファイル | `noto-sans-jp-bold-1.woff2`（989,588 バイト） |
| SHA-256 | `443b76469a4dc588e0fdeb87d695b8c2be029a36f4141d771e0badf7f5bc1576` |
| 編集データでの名前 | `noto-sans-jp-bold/1`（末尾は版。形を変えるときは版を上げ、別のファイルにする） |
| 入っている字 | 7,306 字。一覧は `app/overlay/glyph-data.js` |
| 使用条件 | SIL Open Font License 1.1（`OFL.txt`。元の配布物の写し） |

## 元のファイル

- Noto Sans JP（Google Fonts の配布）。フォントの中の版: `Version 2.004-H2;hotconv 1.0.118;makeotfexe 2.5.65603`
- 取った場所: リポジトリ `google/fonts` のコミット `ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9`、`ofl/notosansjp/NotoSansJP[wght].ttf`（2026-12-23 に取得）
- SHA-256: `c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f`（9,589,900 バイト）
- `OFL.txt` は、同じコミットの `ofl/notosansjp/OFL.txt`。SHA-256: `1c05c68c34f9708415aada51f17e1b0092d2cea709bf4a94cd38114f9e73d7d9`

著作権表示にある予約名は「Source」。字を減らしたものは「改変」にあたるので、ファイルの名前・フォントの名前に「Source」を使わない（中の著作権・商標の文は、元のまま残している）。

## 減らし方

1. 太さを 700（太字）に固定する。
2. 次の字だけを残す: ひらがな・カタカナ・英数字・記号・漢字の第 1・第 2 水準（JIS X 0208 と、Windows の対応表の 1〜84 区。ほかに、欧文の記号・半角カナ・①〜⑳ など）。見えない書式の字、重ねる濁点は入れない。
3. 詰め・合字・縦書きの表と、細かい表示用の補正を外す（端末の違いで並びが変わらないように）。
4. WOFF2 にする。

入れたい 7,327 字のうち、元のフォントに無かったのは 21 字: `U+2017 U+201B U+201F U+2023 U+2024 U+2031 U+2034 U+2036 U+2037 U+2038 U+203D U+203E U+216C〜216F U+217C〜217F U+2252（≒）`。

第 1・第 2 水準の外の字（人名の「髙」「﨑」「濵」など）と絵文字は入っていない。

作り直すとき（同じ版の道具なら、同じバイトになる）:

```sh
python3 -m venv venv && venv/bin/pip install fonttools==4.60.1 brotli==1.2.1
venv/bin/python -I tests/step-c/overlay/make_font.py 'NotoSansJP[wght].ttf' .
```
