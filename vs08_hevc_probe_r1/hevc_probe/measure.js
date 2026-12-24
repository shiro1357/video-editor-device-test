// 1 本の動画を、決まった順に 1 回だけ測る。自動でやり直さない。失敗・中止・時間切れなら、そこで止めて全部片付ける。
// 解読器は同時に 1 つだけ（gate.js が見張る）。合格・不合格は決めない。
import { compareFrames, errorInfo, indexAt, outputSize, pickSpan, round, sameTime, SEEK_PLAN, speed, summarize, targetInside, visibleRange } from './core.js';
import { runExport } from './export.js';
import { createTools, expectedAt, frameTable, META, Stop } from './media.js';

/** 手順ごとに使ってよい時間（ミリ秒）。過ぎたら、そこまでの数字を記録して次へ進む（truncated: true）。 */
export const BUDGET = Object.freeze({ seek: 15000, decode: 12000, export: 25000, alternate: 8000 });
export const STEPS = Object.freeze([['support', '対応の問い合わせ'], ['frames', '最初・真ん中・最後のコマ'], ['seek', 'シーク 20 か所'], ['decode', '続けて解読'], ['export', '書き出し'], ['alternate', '2 つの読み手を交互に'], ['hdr', '色の値（HDR のときだけ）']]);
/** 起きたら、ページを開き直すまで測れなくする理由。 */
export const LOCKING = Object.freeze(['TIMEOUT', 'DECODER_NOT_RELEASED']);

/** 編集画面と同じ描き方: 黒で塗り、比率を保って中央に収める。回転は draw に任せる。 @param {any} g @param {any} s */
export function drawPicture(g, s) {
  const { width: W, height: H } = g.canvas, k = Math.min(W / s.displayWidth, H / s.displayHeight), w = s.displayWidth * k, h = s.displayHeight * k;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  s.draw(g, (W - w) / 2, (H - h) / 2, w, h);
}

/**
 * @param {{mb: any, gate: any, file: Blob, info: any, names: string[], signal: AbortSignal, store: any, outputName: string, waitMs?: number, budget?: any,
 *   testing?: {audioCodec?: string}, onStep?: (key: string, label: string, detail?: string) => void}} o
 * @returns {Promise<{run: any, output: Blob|null}>} 例外は外へ出さない
 */
export async function measure(o) {
  const t0 = performance.now(), budget = { ...BUDGET, ...o.budget }, tools = createTools({ gate: o.gate, signal: o.signal, waitMs: o.waitMs }), { check, guard, each } = tools;
  /** @type {any} */ const steps = {};
  /** @type {any} */ const run = { startedAt: new Date().toISOString(), outcome: 'running', stopCode: null, stoppedAt: null, errors: [], steps };
  /** @type {any[]} */ const inputs = [];
  /** @type {Blob|null} */ let output = null;
  let current = 'support';
  o.gate.resetStats();
  const canvas = document.createElement('canvas');
  const open = async () => {
    const input = new o.mb.Input({ source: new o.mb.BlobSource(o.file), formats: o.mb.ALL_FORMATS });
    inputs.push(input);
    const vt = await guard(input.getPrimaryVideoTrack());
    if (!vt) throw new Stop('NO_VIDEO', '映像が無い');
    return { input, vt, sink: new o.mb.VideoSampleSink(vt), packets: new o.mb.EncodedPacketSink(vt) };
  };
  try {
    const main = await open(), { vt, sink, packets } = main;
    const begin = Math.max(0, await guard(vt.getFirstTimestamp())), range = visibleRange(o.info.video && o.info.video.editList), whole = await guard(vt.computeDuration());
    const end = range.endSec === null ? whole : Math.min(whole, range.endSec); // 切り詰めた動画は、見える範囲だけを測る
    run.range = { beginSec: round(begin, 6), endSec: round(end, 6), containerEndSec: round(whole, 6), editList: range.kind };
    if (!(end > begin)) throw new Stop('BAD_DURATION', '長さが分からない');
    const size = outputSize(await vt.getDisplayWidth(), await vt.getDisplayHeight()), span = pickSpan(begin, end);
    canvas.width = size.width; canvas.height = size.height;
    const g = canvas.getContext('2d', { alpha: false });
    const at = (/** @type {number} */ ratio) => begin + (end - begin) * ratio;
    const table = (/** @type {number} */ from, /** @type {number} */ to) => frameTable(packets, from, to, tools);

    /** 1 コマだけ取り出して canvas に描く（編集画面のシークと同じく、読み手を毎回作り直す）。 @param {number} target @param {(s: any) => any} [look] */
    async function showOne(target, look) {
      /** @type {any} */ const r = { gotSec: null, decodeMs: null, drawMs: null, totalMs: null };
      await tools.idle();
      const a = performance.now();
      await each(sink, target, Infinity, s => {
        const b = performance.now();
        drawPicture(g, s);
        const c = performance.now();
        Object.assign(r, { gotSec: s.timestamp, decodeMs: round(b - a, 1), drawMs: round(c - b, 1), totalMs: round(c - a, 1) });
        if (look) look(s);
        return false;
      });
      return r;
    }

    const jobs = {
      async support() {
        const config = await guard(vt.getDecoderConfig());
        if (!config) throw new Stop('NO_DECODER_CONFIG', 'このコーデックの設定を作れない');
        const ask = async (/** @type {any} */ c) => { try { return (await guard(VideoDecoder.isConfigSupported(c))).supported === true; } catch (e) { if (e instanceof Stop) throw e; return { error: errorInfo(e, o.names) }; } };
        if (typeof VideoDecoder === 'undefined') throw new Stop('NO_WEBCODECS', 'VideoDecoder が無い');
        // Mediabunny は sample entry が hvc1 でも hev1 と書くことがある。動画に書いてあるとおりの名前でも尋ねる（解読には使わない）
        const entry = o.info.video && o.info.video.sampleEntry, written = /^h[ev][cv]1$/.test(entry) ? config.codec.replace(/^h[ev][cv]1/, entry) : config.codec;
        const mime = (o.info.container && o.info.container.kind === 'mov' ? 'video/quicktime' : 'video/mp4') + '; codecs="' + written + '"';
        steps.support = {
          codecString: config.codec, writtenCodecString: written, videoDecoder: await ask(config), videoDecoderAsWritten: await ask({ ...config, codec: written }), preferHardware: await ask({ ...config, hardwareAcceleration: 'prefer-hardware' }), preferSoftware: await ask({ ...config, hardwareAcceleration: 'prefer-software' }),
          canPlayType: { asWritten: document.createElement('video').canPlayType(mime) || 'no', asMp4: document.createElement('video').canPlayType('video/mp4; codecs="' + written + '"') || 'no' }
        };
        if (typeof steps.support.videoDecoder !== 'boolean') throw new Stop('SUPPORT_QUERY_FAILED', '解読できるかの問い合わせがエラーになった');
        if (!steps.support.videoDecoder) throw new Stop('DECODE_UNSUPPORTED', 'この端末のブラウザーは、このコーデックを解読できないと答えた');
      },
      async frames() {
        const list = steps.frames = /** @type {any[]} */ ([]);
        for (const [which, ratio] of /** @type {[string, number][]} */ ([['first', 0], ['middle', 0.5], ['last', 1]])) {
          const { times } = await table(at(ratio), at(ratio)), i = Math.max(indexAt(times, ratio === 1 ? end - 0.0005 : at(ratio)), times.findIndex(t => t >= begin)), target = targetInside(times, i);
          /** @type {any} */ const row = { which, expectedSec: round(times[i], 6) };
          list.push(row);
          const r = await showOne(target, s => {
            row.width = s.displayWidth; row.height = s.displayHeight; row.rotation = s.rotation; row.pixelFormat = s.format ?? null;
            const c = s.colorSpace; row.colorSpace = c ? { primaries: c.primaries ?? null, transfer: c.transfer ?? null, matrix: c.matrix ?? null, fullRange: c.fullRange ?? null } : null;
          });
          Object.assign(row, r, { gotSec: round(r.gotSec, 6), timeMatches: sameTime(r.gotSec, times[i]) });
        }
      },
      async seek() {
        const t = performance.now(), rows = /** @type {any[]} */ ([]), step = await table(at(0.4), at(0.4) + 0.5), base = Math.max(0, indexAt(step.times, at(0.4)));
        const key0 = await packets.getKeyPacket(at(0.6), META) || await packets.getFirstKeyPacket(META), keys = [key0, await packets.getNextKeyPacket(key0, META) || await packets.getKeyPacket(at(0.25), META) || key0];
        const s = steps.seek = { planned: SEEK_PLAN.length, truncated: false, rows, timesMatched: 0, ms: /** @type {any} */ (null) };
        const finish = () => {
          s.timesMatched = rows.filter(r => r.timeMatches).length;
          const pick = (/** @type {string|null} */ kind, /** @type {string} */ f) => summarize(rows.filter(r => !kind || r.kind === kind).map(r => r[f]));
          s.ms = { all: pick(null, 'totalMs'), jump: pick('jump', 'totalMs'), step: pick('step', 'totalMs'), keyframe: pick('keyframe', 'totalMs'), decodeOnly: pick(null, 'decodeMs') };
        };
        try {
          for (const p of /** @type {any[]} */ (SEEK_PLAN)) {
            if (performance.now() - t > budget.seek) { s.truncated = true; break; }
            let target, times, clamped = false;
            if (p.kind === 'step') { times = step.times; target = targetInside(times, Math.min(times.length - 1, base + p.step)); }
            else if (p.kind === 'jump') { times = (await table(at(p.at), at(p.at) + 0.2)).times; target = targetInside(times, Math.max(0, indexAt(times, at(p.at)))); }
            else { const k = keys[p.key].timestamp; times = (await table(k, k + 0.2)).times; const want = indexAt(times, k) + p.offset, i = Math.min(times.length - 1, Math.max(0, want)); target = targetInside(times, i); clamped = i !== want || (p.key === 1 && k === keys[0].timestamp); }
            target = Math.max(begin, target);
            const expected = expectedAt(times, target), r = await showOne(target);
            rows.push({ kind: p.kind, ...(p.kind === 'keyframe' ? { side: ['before', 'at', 'after'][p.offset + 1], clamped } : {}), targetSec: round(target, 6), expectedSec: round(expected, 6), ...r, gotSec: round(r.gotSec, 6), timeMatches: sameTime(r.gotSec, expected) });
            step1(rows.length + ' / ' + SEEK_PLAN.length);
          }
        } finally { finish(); }
      },
      async decode() {
        const { times } = await table(span.from, span.to), got = /** @type {number[]} */ ([]);
        // 端の時刻がコマの境目ちょうどだと、小数の誤差で 1 コマ増減するので、最初と最後のコマの少し内側にする
        const i = Math.max(0, indexAt(times, span.from), times.findIndex(t => t >= begin)), j = Math.max(i, indexAt(times, times[i] + span.length - 0.0001));
        const from = targetInside(times, i), to = targetInside(times, j), start = performance.now();
        let first = 0, last = start, truncated = false;
        await each(sink, from, to, s => {
          last = performance.now(); if (!got.length) first = last;
          got.push(s.timestamp);
          if (got.length % 30 === 0) step1(got.length + ' コマ');
          if (last - start > budget.decode) { truncated = true; return false; }
        });
        const expected = times.slice(i, truncated ? Math.max(i, indexAt(times, got[got.length - 1])) + 1 : j + 1);
        const media = truncated ? got[got.length - 1] - times[i] : Math.min(span.length, end - times[i]);
        steps.decode = { fromSec: round(times[i], 6), lengthSec: round(media, 6), truncated, firstFrameMs: got.length ? round(first - start, 1) : null, frames: compareFrames(expected, got), ...speed(got.length, last - start, media) };
      },
      async export() {
        const r = await runExport({ mb: o.mb, tools, input: main.input, sink, span, size, canvas, g, draw: drawPicture, budgetMs: budget.export, store: o.store, name: o.outputName, names: o.names, testing: o.testing, onProgress: step1, record: x => { steps.export = x; } });
        output = r;
      },
      async alternate() {
        const second = await open(), start = performance.now(), readers = [];
        for (const [i, src, ratio] of /** @type {[number, any, number][]} */ ([[0, main, 0.2], [1, second, 0.7]])) {
          const times = (await frameTable(src.packets, at(ratio), Math.min(end, at(ratio) + 3), tools)).times.filter(t => t < end - 0.0005);
          readers.push({ src, times, next: Math.max(0, indexAt(times, at(ratio)), times.findIndex(t => t >= begin)), log: { reader: i + 1, fromSec: round(at(ratio), 6), turns: 0, frames: 0, mismatched: 0, firstFrameMs: /** @type {any} */ ([]) } });
        }
        const s = steps.alternate = { turnsPlanned: 12, framesPerTurn: 5, decodersOpenAtOnce: 1, truncated: false, readers: readers.map(r => r.log), elapsedMs: /** @type {number|null} */ (null) };
        try { for (let turn = 0; turn < s.turnsPlanned; turn++) {
          if (performance.now() - start > budget.alternate) { s.truncated = true; break; }
          const r = readers[turn % 2], a = performance.now();
          if (r.next >= r.times.length) continue; // 短い動画で最後まで来た
          let n = 0;
          await each(r.src.sink, targetInside(r.times, r.next), Infinity, x => {
            if (n === 0) r.log.firstFrameMs.push(round(performance.now() - a, 1));
            drawPicture(g, x);
            if (!sameTime(x.timestamp, r.times[r.next])) r.log.mismatched++;
            r.next++; r.log.frames++;
            return ++n < s.framesPerTurn && r.next < r.times.length;
          });
          r.log.turns++;
          step1(turn + 1 + ' / ' + s.turnsPlanned);
        } } finally { for (const r of readers) r.log.firstFrameMs = summarize(r.log.firstFrameMs); }
        s.elapsedMs = round(performance.now() - start, 1);
      },
      async hdr() {
        if (!o.info.hdr || !o.info.hdr.isHdr) { steps.hdr = { skipped: 'NOT_HDR' }; return; }
        const c = document.createElement('canvas'); c.width = size.width; c.height = size.height;
        const g2 = c.getContext('2d', { alpha: false, willReadFrequently: true });
        const r = await showOne(at(0.5), s => {
          drawPicture(g2, s);
          const points = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]].map(([x, y]) => ({ x, y, rgb: [.../** @type {any} */ (g2).getImageData(Math.floor(c.width * x), Math.floor(c.height * y), 1, 1).data].slice(0, 3) }));
          steps.hdr = { canvasColorSpace: 'srgb', points };
        });
        if (steps.hdr) steps.hdr.atSec = round(r.gotSec, 6);
        c.width = c.height = 1;
      }
    };
    const step1 = (/** @type {string} */ detail) => { if (o.onStep) o.onStep(current, /** @type {any} */ (STEPS.find(x => x[0] === current))[1], detail); };
    for (const [key] of STEPS) { current = key; check(); step1(''); await jobs[/** @type {'support'} */ (key)](); }
    run.outcome = 'finished';
  } catch (/** @type {any} */ e) {
    run.outcome = e instanceof Stop ? (e.code === 'CANCELLED' ? 'cancelled' : 'stopped') : 'error';
    run.stopCode = e && typeof e.code === 'string' ? e.code : null;
    run.stoppedAt = current;
    run.errors.push(errorInfo(e, o.names));
  } finally {
    run.leftOpenAtEnd = o.gate.closeAll(); // ふつうは 0
    for (const i of inputs) { try { i.dispose(); } catch (_) { /* 片付け */ } }
    canvas.width = canvas.height = 1;
    run.decoders = o.gate.stats();
    run.elapsedMs = Math.round(performance.now() - t0);
  }
  return { run, output };
}
