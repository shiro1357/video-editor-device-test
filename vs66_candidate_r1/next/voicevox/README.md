# app/next/voicevox（VS-62）

VOICEVOX でセリフから声と字幕を作る部品。**どの画面にもつないでいない。** 本物の VOICEVOX・Tailscale・実機では**未確認**（試験は偽のエンジン）。DOM・保存庫・画面に依存しない。外部ライブラリは無い。

```js
import { createClient, parseScript, resolveScript, synthesizeBatch, creditText, toVoiceRecord } from './next/voicevox/index.js';
const client = createClient({ address: 'http://127.0.0.1:50021' });
const { voices } = await client.connect();
const { entries, errors } = parseScript('ずんだもん「こんにちは」');
const { items } = resolveScript(entries, { voices, characters: [] });
const { results, stopped } = await synthesizeBatch(client, items); // results[i].audio = {wav, durationUs, sampleRate, channelCount, query}
```

字幕の文はセリフ（`line`）。読み方（`reading`）を指定すると、声だけがそれを読む。失敗は `VoicevoxError`（`kind` と日本語の `message`）。

## つなぐ作業で要ること

1. **Service Worker**: 今の `app/sw.js` は、決まった宛先（Google）のほかの外部への通信を `Response.error()` で止める。`http://127.0.0.1:*` と `https://*.ts.net` を通す。
2. **CSP**: 使うページの `connect-src` に `http://127.0.0.1:* https://*.ts.net https://*.ts.net:*` を足す。音を `blob:` で鳴らすなら `media-src blob:` も。
3. **保存一覧**: `app/pwa/precache-list.js` にこのフォルダーを入れ、`tests/step-c/offline-shell/helpers.mjs` の `./next/` の除外を見直す。
4. **住所**: 覚えるのは画面の側。住所は端末ごと（PC は 127.0.0.1、iPad は ts.net）なので、プロジェクトには入れない。
5. **編集データ（v1.4）**: `voice` には、余韻とアクセントの調整を入れる項目が無い（`toVoiceRecord` が `unsaved` で知らせる）。作り直すと失われる。残すなら形式の追加が要る。声の組を作る命令も、まだ無い。
6. 声の番号（`speaker`）はエンジンが決める。別の PC のエンジンに同じ声があるとは限らない（`resolveScript`・`creditText` は一覧に無ければ断る）。
