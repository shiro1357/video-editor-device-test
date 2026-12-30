// 書き出し 1 回（依頼 → 検査に合格したファイル）。DOM に触らない。canvas・エンコーダー・保存先・時計は外から渡す。
// 音の窓を 1 つ作って渡す → その窓の終わりまで映像を進める、を繰り返す（片方だけ先に溜めない）。
// 例外は外へ出さない。失敗したら理由（code）を返し、途中のものは全部片付ける。自動でやり直さない。
import { tachie } from '../tachie/shared.js';
import { createStillCache } from '../image/still.js';
import { sourceKeysOf } from '../playback/audio-level.js';
import { createScratch, darken, drawMixed, drawOverlays, drawScene, sceneBrightness, sceneMix } from '../playback/draw-scene.js';
import { shownSourceUsAt } from '../playback/shown-source.js';
import { neededOverlayKeys, overlaysAtUs, stillBox } from '../playback/overlay-at.js';
import { createLookScene, motionKey, needsGpu, paintBelowTexts, paintTextsWithMotion, splitCompoundTexts } from '../playback/look-scene.js';
import { frameToUs } from '../edit-core/index.js';
import { sameTexts, textsAtFrame } from '../playback/text-at.js';
import { createClipReader } from '../playback/video-engine.js';
import { createAudioMixer } from './audio-mix.js';
import { AUDIO_PIECE_SAMPLES, AUDIO_WINDOW_SAMPLES, CLEANUP_WAIT_MS, JOB_FORMAT, MAX_ENCODE_QUEUE, MAX_PENDING_WRITES, MEMORY_LIMIT_BYTES, NEXT_READER_FRAMES, NEXT_READER_LEAD_US, OVERLAY_FRAMES, READER_FRAMES } from './constants.js';
import { pickVideoConfig } from './encoder-config.js';
import { createSoundNotes } from './content-check.js';
import { classify, ExportError } from './errors.js';
import { createFramePlan } from './frame-plan.js';
import { estimateBytes, isStandardJob, letterboxFor, requiredBytes, spanOf, validateExportJob } from './job.js';
import { containerMime } from './output.js';
import { pickAudioBitrate } from './support.js';
import { createGate, createStopper } from './stopper.js';
import { codeOfProblems, judgeOutput, probeFramesFor } from './verify.js';

/**
 * @param {{
 *   job: unknown,
 *   openSource: (sourceKey: string, kind?: 'video'|'audio'|'image') => Promise<{video: any, audio: any, load?: (box: {width: number, height: number}) => Promise<any>, close: () => void}>,
 *   canvas: any, createFrame: (canvas: any, init: {timestamp: number, duration: number}) => any,
 *   videoEncoder: {isConfigSupported: (c: any) => Promise<any>, create: (init: {output: (chunk: any, meta: any) => void, error: (e: unknown) => void}) => any},
 *   canEncodeAudio: (codec: string, bitrate: number, audio: {channels: number, sampleRate: number}) => Promise<boolean>,
 *   createOutput: (o: {stream: any, frameRate: any, audioCodec: string, audioBitrate: number, videoCodec: 'avc'|'hevc', container: 'mp4'|'mov', sampleRate: number}) => any,
 *   frames?: readonly number[], onPicture?: (shot: any) => void,
 *   look?: import('./content-check.js').Look,
 *   inspect: (file: Blob, expected: import('./verify.js').Expected, check: () => void, lookAt: (sample: any) => (number[]|null)) => Promise<import('./verify.js').Actual>,
 *   store: any, signal: AbortSignal, wasHidden: () => boolean,
 *   onProgress?: (p: {phase: 'prepare'|'encode'|'finish'|'verify', frames: number, frameCount: number}) => void,
 *   now?: () => number, pause?: () => Promise<void>, wait?: (ms: number) => Promise<void>,
 *   texts?: import('../overlay/layer.js').TextPainter & {load: () => Promise<{ok: boolean}>},
 *   audioWindowSamples?: number, testing?: {audioCodec?: string},
 *   picture?: (canvas: any) => Promise<any>, silent?: boolean
 * }} o
 *   picture: 渡すと、範囲の最初のコマを 1 枚描いてこれに渡し、その答えを output にする（VS-60 の画像の書き出し。エンコーダー・音・置き場は使わない）。
 *   silent: 音を作らず、映像だけのファイルにする（VS-100 の区間のレンダリング）。
 *   texts: 文字を描く関数（再生と同じもの）。文字のある依頼だけで使い、文字の形を読めなければ、何も作らずに断る。
 *   look: canvas の絵を小さくして読む（文字を描いたあとの絵。無ければ、絵の中身は比べない）。inspect の lookAt: 解読したコマを同じ道筋で小さくする。
 *   pause: 画面の処理に順番をゆずる。testing.audioCodec: 試験のときだけ、音声の形式を差し替える（AAC のエンコーダーが無い headless Chromium 用）。
 */
export async function runExport(o) {
  const now = o.now || (() => performance.now()), wait = o.wait || (ms => new Promise(r => { setTimeout(r, ms); }));
  const t0 = now(), stopper = createStopper(), { guard } = stopper;
  /** 記録のもと @type {any} */
  const stats = { durationUs: null, frameCount: null, width: null, height: null, frameRate: null, videoBitrate: null, audioBitrate: null, videoCodec: null, hardware: null, audioCodec: null, audioChannels: null, audioSampleRate: null, container: null, clips: null, target: null, bytes: null, elapsedMs: null, clamped: null, maxQueue: 0, verify: null };
  const onAbort = () => stopper.halt(new ExportError('CANCELLED', '中止'));
  if (o.signal.aborted) onAbort(); else o.signal.addEventListener('abort', onAbort);
  /** @param {unknown} e */
  const failed = e => { const r = classify(e, { aborted: o.signal.aborted, hidden: o.wasHidden() }); stats.elapsedMs = Math.round(now() - t0); return { ok: /** @type {false} */ (false), ...r, stats }; };
  try {
    const job = validateExportJob(o.job);
    const textTracks = [...(job.playlist.textTracks || []), ...(job.playlist.belowTextTracks || [])];
    if (textTracks.length) {
      if (!o.texts) throw new ExportError('TEXT_FONT_FAILED', '文字を描く部品が無い');
      const loaded = await guard(o.texts.load());
      if (!loaded.ok) throw new ExportError('TEXT_FONT_FAILED', '文字の形を読めない');
      // 取り込んだフォントが端末に無い・字が無いときは、何も作らないうちに断る（別の字体で代わりに書き出さない）
      if (o.texts.check) {
        const c = await guard(o.texts.check(textTracks));
        if (!c.ok) throw new ExportError('TEXT_DRAW_FAILED', '取り込んだフォントで描けない', { code: c.code });
      }
    }
    // 立ち絵の素材と声が読めなければ、何も作らないうちに断る（立ち絵なしで書き出さない）
    if (job.playlist.tachie) {
      const t = await guard(tachie.load(job.playlist.tachie));
      if (!t.ok) throw new ExportError(t.reason === 'missing' ? 'TACHIE_MISSING' : 'TACHIE_FAILED', '立ち絵を描けない');
    }
    const r = o.picture ? { ran: true, value: await exportLocked(job) } : await o.store.run(() => exportLocked(job));
    if (!r.ran) throw new ExportError('BUSY', 'ほかの画面が書き出している');
    stats.elapsedMs = Math.round(now() - t0);
    return { ok: /** @type {true} */ (true), output: r.value, stats };
  } catch (e) { return failed(e); } finally { o.signal.removeEventListener('abort', onAbort); }

  /** @param {import('./job.js').ExportJob} job */
  async function exportLocked(job) {
    const { playlist, output: want } = job, plan = createFramePlan(job), { frameCount } = plan, span = spanOf(job);
    const audioCodec = (o.testing && o.testing.audioCodec) || 'aac';
    Object.assign(stats, { durationUs: span.durationUs, frameCount, width: want.width, height: want.height, frameRate: want.frameRate, videoBitrate: want.video.bitrate, audioCodec, audioChannels: want.audio.channels, audioSampleRate: want.audio.sampleRate, container: want.container, clips: playlist.clips.length });
    const report = (/** @type {'prepare'|'encode'|'finish'|'verify'} */ phase, /** @type {number} */ frames) => { if (o.onProgress) o.onProgress({ phase, frames, frameCount }); };
    /** @type {Map<string, any>} */ const sources = new Map();
    /** @type {Map<number, ReturnType<typeof createClipReader>>} */ const readers = new Map();
    /** 重ねた動画の読み手（クリップの id ごと） @type {Map<string, ReturnType<typeof createClipReader>>} */ const overlayReaders = new Map();
    const stills = createStillCache();
    /** @type {any} */ let encoder = null;
    /** @type {any} */ let mp4 = null;
    /** @type {any} */ let file = null;
    /** @type {ReturnType<typeof createAudioMixer>|null} */ let mixer = null;
    /** 番号 5 の見た目を描くもの（要る編集だけ） @type {ReturnType<typeof createLookScene>|null} */ let lookScene = null;
    let done = false;
    /** 元の動画の失敗に、理由を付ける。 @template T @param {Promise<T>} p */
    const fromSource = p => guard(p).catch(e => { stopper.check(); throw e instanceof ExportError ? e : new ExportError('SOURCE_FAILED', '元の動画を読めない', e); });
    try {
      // ---- 始める前の確かめ ----
      report('prepare', 0);
      stopper.check();
      // 見た目（番号 5）を描けない端末では、何も作らないうちに断る
      if (needsGpu(playlist)) { try { lookScene = createLookScene({ createCanvas: () => createScratch(o.canvas) }); } catch (e) { throw gpuFailure(e); } }
      /** 絵を作らないとき（画像の書き出し）は、下の 3 つは使わない @type {any} */ let config = null;
      let audioBitrate = 0;
      if (!o.picture) {
        config = await guard(pickVideoConfig(want, o.videoEncoder.isConfigSupported));
        const standard = isStandardJob(job);
        if (!config) throw new ExportError(standard ? 'VIDEO_ENCODER_UNSUPPORTED' : 'VIDEO_SETTINGS_UNSUPPORTED', '映像のエンコーダーが使えない');
        stats.videoCodec = config.codec; stats.hardware = config.hardwareAcceleration;
        audioBitrate = o.silent ? 0 : await guard(pickAudioBitrate(want.audio, audioCodec, o.canEncodeAudio));
        if (!audioBitrate && !o.silent) throw new ExportError(standard ? 'AUDIO_ENCODER_UNSUPPORTED' : 'AUDIO_SETTINGS_UNSUPPORTED', '音声のエンコーダーが使えない');
        stats.audioBitrate = audioBitrate;
        try { file = await o.store.createFile(want.container); } catch (_) { file = null; }
        stats.target = file ? 'opfs' : 'memory';
        if (file) {
          const free = await guard(o.store.freeBytes());
          if (free !== null && free < requiredBytes(job)) throw new ExportError('NO_SPACE', '空きが足りない');
        } else if (estimateBytes(job) > MEMORY_LIMIT_BYTES) throw new ExportError('TOO_LARGE_FOR_MEMORY', 'メモリーで作るには大きすぎる');
      }
      for (const { key, audio, image } of sourceKeysOf(playlist)) {
        if ((o.picture || o.silent) && audio) continue; // 画像・音の無い映像には、音だけのファイルは要らない
        const opening = o.openSource(key, image ? 'image' : audio ? 'audio' : 'video');
        // 中止のあとに開き終わったものも閉じる
        opening.then(s => { if (done) s.close(); else sources.set(key, s); }, () => {});
        await fromSource(opening);
      }
      stopper.check();

      // ---- 準備 ----
      // 縦横の比が編集と違うカスタムの大きさ（VS-60）: o.canvas は編集の比で描き、出力の大きさの shot の中央に写す（余りは黒）。ほかは shot も o.canvas
      const inner = letterboxFor(job), drawSize = inner || { width: want.width, height: want.height };
      o.canvas.width = drawSize.width; o.canvas.height = drawSize.height;
      const g = o.canvas.getContext('2d', { alpha: false });
      const shot = inner ? createScratch(o.canvas) : o.canvas;
      if (inner) { shot.width = want.width; shot.height = want.height; }
      const shotG = inner ? shot.getContext('2d', { alpha: false }) : g;
      if (!o.picture) {
        mp4 = o.createOutput({ stream: file ? file.stream : null, frameRate: want.frameRate, audioCodec, audioBitrate, videoCodec: want.video.codec, container: want.container, sampleRate: want.audio.sampleRate, ...(o.silent ? { silent: true } : {}) });
        await guard(mp4.start());
        if (!o.silent) mixer = createAudioMixer({ playlist, sources, span, sampleRate: want.audio.sampleRate, channels: want.audio.channels });
      }
      const gate = createGate(stopper), sounds = createSoundNotes(want.audio.sampleRate, mixer ? mixer.totalSamples : 0), probeFrames = probeFramesFor(frameCount, plan.firstFrames);
      /** 確かめるコマの、書き出したときの小さな絵 @type {{frame: number, look: number[]}[]} */ const looks = [];
      let written = 0, pending = 0, writes = Promise.resolve();
      if (!o.picture) {
        encoder = o.videoEncoder.create({
          output: (chunk, meta) => {
            pending++;
            writes = writes.then(() => mp4.addVideo(chunk, meta)).then(() => { written++; pending--; gate.notify(); }, e => { pending--; stopper.halt(e); });
          },
          error: e => stopper.halt(new ExportError('FAILED', '映像のエンコードに失敗', e))
        });
        encoder.addEventListener('dequeue', gate.notify);
        encoder.configure(config);
      }

      // ---- 映像と音 ----
      /** @param {number} i @param {number} sourceUs @param {number} limit */
      const readerOf = (i, sourceUs, limit) => {
        let r = readers.get(i);
        if (!r) { const c = playlist.clips[i]; r = createClipReader(sources.get(c.sourceKey).video, c, sourceUs, limit, { maxSide: Infinity }); readers.set(i, r); r.kick(); }
        return r;
      };
      /** 写真の場面の絵（出力の大きさまで縮めたもの） @param {number} i */
      const stillOf = i => stillFor(playlist.clips[i].sourceKey);
      /** @param {string} key */
      const stillFor = key => stills.ensure(key, () => sources.get(key).load(stillBox(playlist, key, drawSize)));
      const sceneKeys = new Set(playlist.clips.filter(c => c.image).map(c => c.sourceKey));
      /** @type {readonly any[]} */ let drawnOverlays = [];
      /** @type {readonly any[]} */ let drawnFrames = [];
      /** @type {readonly any[]} */ let drawnBelow = [];
      /** 奥の文字を描く canvas @type {any[]} */ const belowPool = [], tachiePool = /** @type {any[]} */ ([]), compoundPool = /** @type {any[]} */ ([]);
      /** いま canvas に描いてあるもの（絵も文字も同じなら描き直さない） @type {any} */ let drawn = null;
      /** @type {readonly any[]} */ let drawnTexts = [];
      let current = -1, drawnClip = -1, drawnBright = 1, drawnMotion = '';
      /** 変形する文字を描く canvas @type {any} */ let textScratch = null, textCast = /** @type {any} */ (null);
      /** 混ざる時間の、前の場面の絵と濃さ @type {any} */ let drawnUnder = null;
      /** @type {number|null} */ let drawnMix = null;
      /** @type {any} */ let scratch = null;
      /** @param {number} k */
      async function encodeFrame(k) {
        const f = plan.at(k), i = f.place.kind === 'clip' ? f.place.clipIndex : -1;
        /** @type {any} */ let picture = null;
        /** @type {any} */ let under = null;
        const atUs = frameToUs(plan.editFrameOf(k), playlist.frameRate);
        const mix = i > 0 ? sceneMix(playlist.clips[i], atUs) : null; // 混ざる濃さ（再生と同じ時刻で決める）
        if (f.place.kind === 'clip') {
          if (i !== current) {
            current = i;
            // 混ざる間は、前の場面の読み手も残す
            for (const [n, r] of [...readers]) if (n !== i && !(n === i - 1 && mix !== null)) { readers.delete(n); await guard(r.dispose()); }
          } else if (mix === null && playlist.clips[i].crossfadeInUs) { // 混ざり終わったら、前の場面の読み手を片付ける
            const r = readers.get(i - 1);
            if (r) { readers.delete(i - 1); await guard(r.dispose()); }
          }
          if (mix !== null) {
            const prev = playlist.clips[i - 1];
            if (prev.image) under = await fromSource(stillOf(i - 1));
            else {
              const sourceUs = shownSourceUsAt(prev, Math.max(atUs, prev.timelineStartUs), playlist.frameRate);
              const reader = readerOf(i - 1, sourceUs, READER_FRAMES);
              reader.setLimit(READER_FRAMES);
              under = await fromSource(reader.frameAt(sourceUs));
            }
            if (!under) throw new ExportError('SOURCE_FAILED', '混ぜる前の場面のコマが無い');
          }
          if (playlist.clips[i].image) picture = await fromSource(stillOf(i)); // 写真の場面は、解読器を開かない
          else {
            const reader = readerOf(i, f.place.sourceUs, READER_FRAMES);
            reader.setLimit(READER_FRAMES);
            picture = await fromSource(reader.frameAt(f.place.sourceUs));
          }
          // クリップの中なのに絵が無い: 黒を書いて「できた」と言わない
          if (!picture) throw new ExportError('SOURCE_FAILED', 'クリップの中のコマが無い');
        }
        const next = plan.nextOf(current);
        if (next && next.tUs - f.tUs <= NEXT_READER_LEAD_US) {
          if (playlist.clips[next.clipIndex].image) stillOf(next.clipIndex).catch(() => {}); // 失敗は、その場面の番で知らせる
          else readerOf(next.clipIndex, next.sourceUs, NEXT_READER_FRAMES);
        }
        if (mix !== null) stats.mixFramesMax = Math.max(stats.mixFramesMax || 0, [...readers.values()].reduce((n, r) => n + r.queue.length, 0));
        // 文字は、見せる編集のコマの始まりの時刻で決める（再生と同じ）。出入りしたら、絵が同じでも（隙間でも）描き直す
        const texts = textsAtFrame(playlist.textTracks, plan.editFrameOf(k), playlist.frameRate);
        const bright = i >= 0 ? sceneBrightness(playlist.clips[i], atUs) : 1; // 暗くなる切り替え（再生と同じ時刻で決める）
        const overlays = overlaysAtUs(playlist.overlays, atUs); // 重ねた写真（再生と同じ時刻で決める）
        if (playlist.overlays) stills.hold(neededOverlayKeys(playlist.overlays, atUs, 0), key => sceneKeys.has(key));
        // 重ねた動画: 出ていないものは閉じ、出ているものはこの時刻のコマを取る
        for (const [id, r] of [...overlayReaders]) if (!overlays.some(x => x.clipId === id)) { overlayReaders.delete(id); await guard(r.dispose()); }
        /** @type {any[]} */ const frames = [];
        for (const x of overlays) {
          if (!x.video) { frames.push(null); continue; }
          const us = shownSourceUsAt(x, atUs, playlist.frameRate);
          let r = overlayReaders.get(x.clipId);
          if (!r) { r = createClipReader(sources.get(x.sourceKey).video, /** @type {any} */ (x), us, OVERLAY_FRAMES, { maxSide: Infinity }); overlayReaders.set(x.clipId, r); r.kick(); }
          const got = await fromSource(r.frameAt(us));
          if (!got) throw new ExportError('SOURCE_FAILED', '重ねた動画のコマが無い');
          frames.push(got);
        }
        const belowGroups = (playlist.belowTextTracks || []).map(t => ({ zOrder: t.zOrder, texts: textsAtFrame([t], plan.editFrameOf(k), playlist.frameRate) })).filter(x => x.texts.length), below = belowGroups.flatMap(x => x.texts);
        const overlaysChanged = overlays.length !== drawnOverlays.length || overlays.some((x, n) => x !== drawnOverlays[n] || frames[n] !== drawnFrames[n]);
        const motion = motionKey(playlist, atUs, i, [...texts, ...below]) + tachie.signature(playlist.tachie, atUs);
        if (k === 0 || motion !== drawnMotion || picture !== drawn || under !== drawnUnder || mix !== drawnMix || i !== drawnClip || bright !== drawnBright || overlaysChanged || !sameTexts(texts, drawnTexts) || !sameTexts(below, drawnBelow)) { // 同じ写真でも、場面が替われば見せ方が違いうる
          /** @type {{item: any, still: any, frame: any, transform: any}[]} */ const items = [];
          for (const [n, x] of overlays.entries()) items.push({ item: x, still: x.video ? null : await fromSource(stillFor(x.sourceKey)), frame: frames[n], transform: x.transform });
          const clip = i >= 0 ? playlist.clips[i] : null;
          const paint = (/** @type {any} */ to, /** @type {any} */ size) => { drawScene(to, size, clip && clip.image ? { still: picture } : picture, playlist, clip ? clip.transform : undefined); darken(to, size, bright); };
          if (lookScene) {
            const prev = mix === null ? null : playlist.clips[i - 1];
            try {
              let belowTexts;
              let inCompound;
              try {
                const open = belowGroups.map(b => ({ ...b, texts: splitCompoundTexts(playlist, b.texts).rest })).filter(b => b.texts.length);
                belowTexts = paintBelowTexts(belowPool, drawSize, playlist, /** @type {any} */ (o.texts), open, atUs, () => createScratch(o.canvas));
                inCompound = paintBelowTexts(compoundPool, drawSize, playlist, /** @type {any} */ (o.texts), splitCompoundTexts(playlist, [...texts, ...below]).groups, atUs, () => createScratch(o.canvas));
              } catch (e) { throw new ExportError('TEXT_DRAW_FAILED', '文字を描けない', e); }
              belowTexts = [...tachie.layers(tachiePool, drawSize, playlist, atUs, () => createScratch(o.canvas)), ...belowTexts];
              lookScene.paint(g, o.canvas, playlist, { atUs, mix, overlays: items, belowTexts, compoundTexts: inCompound,
                scene: clip ? { clip, picture: clip.image ? { still: picture } : picture } : null,
                under: prev ? { clip: prev, picture: prev.image ? { still: under } : under } : null });
            } catch (e) { throw e instanceof ExportError ? e : gpuFailure(e); }
          } else {
            if (mix === null) paint(g, o.canvas);
            else {
              const prev = playlist.clips[i - 1];
              if (!scratch) scratch = createScratch(o.canvas);
              drawMixed(g, o.canvas, scratch, mix, (to, size) => { drawScene(to, size, prev.image ? { still: under } : under, playlist, prev.transform); darken(to, size, sceneBrightness(prev, atUs)); }, paint);
            }
            drawOverlays(g, o.canvas, playlist, items);
          }
          tachie.paintOver(g, drawSize, playlist, atUs);
          const openTexts = splitCompoundTexts(playlist, texts).rest;
          if (openTexts.length) { try { paintTextsWithMotion(g, drawSize, playlist, /** @type {any} */ (o.texts), openTexts, atUs, () => textScratch || (textScratch = createScratch(o.canvas)), () => textCast || (textCast = createScratch(o.canvas))); } catch (e) { throw new ExportError('TEXT_DRAW_FAILED', '文字を描けない', e); } }
          if (inner) { shotG.fillStyle = '#000'; shotG.fillRect(0, 0, want.width, want.height); shotG.drawImage(o.canvas, (want.width - inner.width) / 2, (want.height - inner.height) / 2); }
          drawnMotion = motion; drawn = picture; drawnUnder = under; drawnMix = mix; drawnTexts = texts; drawnClip = i; drawnBright = bright; drawnOverlays = overlays; drawnFrames = frames; drawnBelow = below;
        }
        if (o.picture) return;
        if (o.look && probeFrames.includes(k)) { const look = o.look(shot); if (look) looks.push({ frame: k, look }); }
        await gate.until(() => encoder.encodeQueueSize < MAX_ENCODE_QUEUE && pending < MAX_PENDING_WRITES);
        const frame = o.createFrame(shot, { timestamp: f.tUs, duration: f.durationUs });
        try { encoder.encode(frame, { keyFrame: f.keyFrame }); } finally { frame.close(); }
        stats.maxQueue = Math.max(stats.maxQueue, encoder.encodeQueueSize);
      }
      if (o.picture) {
        if (o.frames) { // GIF などに使う: 決めたコマ（昇順）を順に描いて渡す
          let n = 0;
          for (const k of o.frames) { await encodeFrame(k); o.onPicture(shot); report('encode', ++n); if (o.pause || n % 4 === 0) await guard(new Promise(r => setTimeout(r, 0))); }
          return await guard(o.picture(shot));
        }
        await encodeFrame(0);
        return await guard(o.picture(shot));
      }
      const audio = mixer; // 音を作らないときは null
      const windowSamples = o.audioWindowSamples || AUDIO_WINDOW_SAMPLES;
      let k = 0, rested = now();
      for (;;) {
        const w = audio ? await fromSource(audio.next(windowSamples)) : null;
        if (w) sounds.add(w.channels);
        if (w) for (let a = 0; a < w.channels[0].length; a += AUDIO_PIECE_SAMPLES) await guard(mp4.addAudio(w.channels.map(c => c.subarray(a, a + AUDIO_PIECE_SAMPLES)), w.start + a));
        const untilUs = !audio || audio.rendered >= audio.totalSamples ? Infinity : audio.rendered * 1e6 / want.audio.sampleRate;
        while (k < frameCount && plan.at(k).tUs < untilUs) {
          await encodeFrame(k);
          report('encode', ++k);
          if (o.pause && now() - rested > 50) { await guard(o.pause()); rested = now(); }
        }
        if (untilUs === Infinity) break;
      }
      for (const [n, r] of [...readers]) { readers.delete(n); await guard(r.dispose()); }
      for (const [id, r] of [...overlayReaders]) { overlayReaders.delete(id); await guard(r.dispose()); }

      // ---- 仕上げ ----
      report('finish', k);
      await guard(encoder.flush());
      await guard(writes);
      stopper.check();
      if (written !== frameCount) throw new ExportError('FAILED', 'エンコーダーが出したコマ数が合わない');
      if (audio) stats.clamped = audio.stats().clamped;
      await guard(mp4.finalize());
      const made = file ? await guard(file.getFile()) : mp4.blob();
      // MOV の種類が付かない・違う環境では、付け直す（中身は写さない）。MP4 は今までどおり
      const blob = want.container === 'mov' && made.type !== containerMime('mov') ? made.slice(0, made.size, containerMime('mov')) : made;
      stats.bytes = blob.size;

      // ---- 検査（合格するまで、できたと言わない） ----
      report('verify', k);
      const expected = { width: want.width, height: want.height, frameRate: want.frameRate, frameCount, durationUs: span.durationUs, audioCodec, audioSamples: audio ? audio.totalSamples : 0, ...(audio ? {} : { silent: true }), probeFrames, looks, sounds: sounds.spots(), ...(job.format === JOB_FORMAT ? {} : { videoCodec: want.video.codec, channels: want.audio.channels, sampleRate: want.audio.sampleRate, container: want.container }) };
      /** @type {import('./verify.js').Actual} */ let actual;
      try { actual = await guard(o.inspect(blob, expected, stopper.check, sample => { if (!o.look) return null; drawScene(shotG, shot, { sample }); return o.look(shot); })); } catch (e) { stopper.check(); throw new ExportError('VERIFY_FAILED', 'できたファイルを開けない', e); }
      const problems = judgeOutput(actual, expected);
      stats.verify = { ok: problems.length === 0, problems, video: actual.video, audio: actual.audio, decoded: actual.decoded.filter(d => d.ok).length, probes: expected.probeFrames.length };
      if (problems.length) throw new ExportError(codeOfProblems(problems), '検査に不合格: ' + problems.join());
      stopper.check();
      const kept = file;
      done = true;
      return { blob, remove: async () => (kept ? kept.remove() : true), exists: async () => (kept ? kept.exists() : true) };
    } finally {
      // 片付け。応答が無いものがあっても、残りへ進む
      const ok = done;
      done = true;
      const step = async (/** @type {() => any} */ f) => { try { await Promise.race([Promise.resolve(f()), wait(CLEANUP_WAIT_MS)]); } catch (_) { /* 片付けの失敗は無視 */ } };
      for (const r of readers.values()) await step(() => r.dispose());
      readers.clear();
      for (const r of overlayReaders.values()) await step(() => r.dispose());
      overlayReaders.clear();
      stills.clear();
      if (lookScene) { const l = lookScene; await step(() => l.dispose()); }
      if (mixer) { const m = mixer; stats.clamped = m.stats().clamped; await step(() => m.dispose()); }
      if (encoder) await step(() => { if (encoder.state !== 'closed') encoder.close(); });
      if (!ok) {
        if (mp4) await step(() => mp4.cancel());
        if (file) { await step(() => file.abort()); await step(() => file.remove()); }
      }
      for (const s of sources.values()) await step(() => s.close());
      sources.clear();
      try { o.canvas.width = 2; o.canvas.height = 2; } catch (_) { /* 絵のメモリーを手放すだけ */ }
    }
  }
}

/** GPU の部品の失敗 → 書き出しの理由。 @param {any} e */
function gpuFailure(e) {
  const code = e && e.code === 'WEBGL2_UNAVAILABLE' ? 'GPU_UNAVAILABLE' : e && e.code === 'CONTEXT_LOST' ? 'GPU_CONTEXT_LOST' : 'GPU_FAILED';
  return new ExportError(code, '見た目を描けない', e);
}
