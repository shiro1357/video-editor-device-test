# app/voicevox（VS-62・VS-73）

VOICEVOX でセリフから声と字幕を作る部品。画面は `app/ui2/voicevox-panel.js`（`editor2.html` の左の「VOICEVOX」）。部品は DOM・保存庫・画面に依存しない。試験は偽のエンジン。本物の VOICEVOX 0.27.0（Windows）は、返事の形（話す声の種類が `streaming_talk`）と、声 1 つの `/audio_query`・`/synthesis` が返ることだけ確かめた（2026-12-30）。画面から通しての操作・Tailscale・実機は**未確認**。外部ライブラリは無い。

```js
import { createClient, parseScript, resolveScript, synthesizeBatch, creditText, toVoiceRecord } from './voicevox/index.js';
const client = createClient({ address: 'http://127.0.0.1:50021' });
const { voices } = await client.connect();
const { entries, errors } = parseScript('ずんだもん「こんにちは」');
const { items } = resolveScript(entries, { voices, characters: [] });
const { results, stopped } = await synthesizeBatch(client, items); // results[i].audio = {wav, durationUs, sampleRate, channelCount, query}
```

字幕の文はセリフ（`line`）。読み方（`reading`）を指定すると、声だけがそれを読む。失敗は `VoicevoxError`（`kind` と日本語の `message`）。

## つないだ形（VS-73）

1. **Service Worker**（`app/sw.js` の `isVoicevox`）と **CSP**（`editor2.html` の `connect-src`）は、`http://127.0.0.1:*` と `https://*.ts.net`（既定のポートだけ）を通す。`editor.html` の CSP は変えていない。
2. **住所**は端末ごと（localStorage `voicevox-address`）。プロジェクトには入れない。画面は、ts.net にポート番号を付けた住所を断る。
3. **追加**は `pasteClips` 1 回（声・字幕・組）。**作り直し**は `deleteItems` と `pasteClips` の 2 回（元に戻すも 2 回）。1 回にするには、`app/editor/session.js` か `app/project/` に差し替えの入り口が要る。
4. **編集データ（v1.4）**: `voice` に余韻とアクセントの調整を入れる項目は無いので、画面にも出していない（余韻は初めの値 0.1 秒）。
5. 声の番号（`speaker`）はエンジンが決める。別の PC のエンジンに同じ声があるとは限らない。
