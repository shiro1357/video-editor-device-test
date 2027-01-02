# ffmpeg.wasm（@ffmpeg/core 0.12.10、単一スレッド版）

- 使う所: そのままでは取り込めない動画の変換（`app/video/convert.js`）。端末の中だけで動く。
- ライセンス: GPL-2.0-or-later（x264 を含むため）。全文は `LICENSE-GPL-2.0.txt`。
- 取得元: npm `@ffmpeg/core@0.12.10` の `dist/esm/`（改変なし）。
- ソース: 公開先の `ffmpeg-source/`（この版を作った元のコード一式。ffmpeg.wasm のコミット `71aa99d` のビルド手順と、各部品のコード）。**この部品を入れ替えるときは、`ffmpeg-source/` も同じ版に入れ替える**（GPL の条件）。
- 著作権表示: `app/licenses/ffmpeg-core-notices.txt`。利用者向けの一覧は `app/licenses.html`。
