// 声（効果音）をまとめて置く計画（D-086）。純粋な計算（DOM・保存庫・画面に触らない）。作るのは edit-v2 の addVoices の入力と、置けなかった理由。
// - ファイル名・.txt の文は、返す「理由」や「旗」に入れない（どの声かは、渡された並びの番号で返す）。文は、文字のクリップの中身にだけ入る。
// - 数値はどれも「実験的な初期値」。
import { frameToUs } from '../edit-core/index.js';
import { composeKana, advanceOf, findMissingGlyphs } from '../overlay/glyphs.js';
import { textBox } from '../overlay/layout.js';
import { EFFECT_LIMITS, effectClips } from '../project/edit-v2.js';
import { mainDurationUs } from '../project/index.js';
import { textProblem } from '../project/validate-project-v2.js';
import { frameAtOrAfter } from './frames.js';
import { newTextStyle, placeText } from './text-plan.js';

export { EFFECT_LIMITS };
/** 前の声の終わりから、次の声までの間。 */
export const VOICE_GAP_US = 300000;
/** クレジットを出す長さ（動画の終わりの、この長さの間）。 */
export const CREDIT_US = 3000000;
export const CREDIT_PREFIX = 'VOICEVOX:';
/** クレジットの字の大きさ（声の文字に対する倍率）。 */
const CREDIT_SCALE = 0.6;
/** 声の文字の 1 行の幅の上限（画面の幅に対する割合）。自動の折り返しは描く部品に無いので、ここで改行を入れる。 */
const LINE_WIDTH = 0.9;
/** 行の頭に置かない字。 */
const NO_LINE_START = '、。，．！？!?,.」』）)】〕》〉ー…・ぁぃぅぇぉっゃゅょァィゥェォッャュョ';

// ---------------------------------------------------------------- 順番

/** @param {string} name */
const stemOf = name => name.normalize('NFC').replace(/\.[^./\\]*$/, '').toLowerCase();

/**
 * ファイル名の順。数字の並びは、数として比べる（2 < 10。全角の数字も数）。端末の言語の設定に左右されない。
 * @param {string} a @param {string} b @returns {number}
 */
export function compareNames(a, b) {
  const chunks = (/** @type {string} */ s) => s.normalize('NFKC').toLowerCase().match(/\d+|\D+/g) || [];
  const x = chunks(stemOf(a)), y = chunks(stemOf(b));
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    let p = x[i], q = y[i];
    if (/^\d/.test(p) && /^\d/.test(q)) {
      p = p.replace(/^0+(?=\d)/, ''); q = q.replace(/^0+(?=\d)/, '');
      if (p.length !== q.length) return p.length - q.length;
    }
    if (p !== q) return p < q ? -1 : 1;
  }
  return x.length - y.length || (a < b ? -1 : a > b ? 1 : 0);
}

// ---------------------------------------------------------------- .txt

/**
 * UTF-8（BOM があっても）か Shift_JIS の文章を読む。どちらでもなければ null。
 * @param {ArrayBuffer|Uint8Array} bytes @returns {string|null}
 */
export function decodeText(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) return null; // UTF-16 は読まない
  for (const encoding of ['utf-8', 'shift_jis']) {
    try { const s = new TextDecoder(encoding, { fatal: true }).decode(b); return s.includes('\u0000') ? null : s; } catch (_) { /* 次の文字コード */ }
  }
  return null;
}

/** 前後の空行と行末の空白を除き、改行をそろえる。 @param {string} s */
const cleanText = s => composeKana(s.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[^\S\n]+$/gm, '').replace(/^\n+|\n+$/g, ''));

/**
 * 文字にできない理由。できるなら null。chars: 同梱していない字（画面に出すだけ。記録しない）。
 * @param {string} text @returns {{reason: string, chars: string[]}|null}
 */
export function checkText(text) {
  const code = textProblem(text);
  if (code) return { reason: code, chars: [] };
  const chars = findMissingGlyphs(text);
  return chars.length ? { reason: 'TEXT_GLYPH_MISSING', chars } : null;
}

/**
 * .txt の文を、声と組にする。
 * - .txt が 1 つで、空でない行の数が声の数（2 以上）と同じ: 1 行が 1 つの声（上の行から順）
 * - それ以外で、声と同じ名前の .txt: 1 ファイルが 1 つの声（中の改行は残す）
 * - 声が 1 つで .txt も 1 つ、1 行だけ: その声の文
 * @param {readonly string[]} voiceNames 置く順の、声のファイル名 @param {readonly {name: string, bytes: ArrayBuffer|Uint8Array}[]} txtFiles
 * @returns {{mode: 'none'|'lines'|'files', texts: (string|null)[], reasons: (string|null)[], unusedFiles: number}} reasons: .txt を渡したのに、文が無い理由
 */
export function pairTexts(voiceNames, txtFiles) {
  const n = voiceNames.length, texts = /** @type {(string|null)[]} */ (Array(n).fill(null)), reasons = /** @type {(string|null)[]} */ (Array(n).fill(null));
  if (!txtFiles.length) return { mode: 'none', texts, reasons, unusedFiles: 0 };
  const stems = voiceNames.map(stemOf), files = txtFiles.map(f => ({ stem: stemOf(f.name), text: decodeText(f.bytes) }));
  const all = (/** @type {string} */ r) => { reasons.fill(r); return { mode: /** @type {'none'} */ ('none'), texts, reasons, unusedFiles: files.length }; };
  if (files.length === 1) {
    const [f] = files;
    if (f.text === null) return all('text-encoding');
    const lines = cleanText(f.text).split('\n').filter(l => l.trim() !== ''), same = stems.includes(f.stem);
    if ((n > 1 && lines.length === n) || (n === 1 && !same && lines.length === 1)) return { mode: 'lines', texts: lines.map(l => l.trim()), reasons, unusedFiles: 0 };
    if (!same) return all('text-count-mismatch');
  }
  const used = new Set();
  stems.forEach((stem, i) => {
    const hits = files.filter(f => f.stem === stem);
    if (!hits.length) { reasons[i] = 'text-missing'; return; }
    for (const f of hits) used.add(f);
    if (hits.length > 1 || stems.indexOf(stem) !== stems.lastIndexOf(stem)) reasons[i] = 'text-ambiguous';
    else if (hits[0].text === null) reasons[i] = 'text-encoding';
    else texts[i] = cleanText(hits[0].text);
  });
  return { mode: 'files', texts, reasons, unusedFiles: files.length - used.size };
}

/**
 * 画面の幅に収まらない行に、改行を入れる。字は足しも消しもしない。字数の上限を超えるなら、そのまま返す。
 * @param {string} text 同梱している字だけの文 @param {number} fontSizePx @param {number} width 編集の画面の幅 @param {number} [charSpacing] 字間（字の大きさに対する倍率）
 */
export function wrapText(text, fontSizePx, width, charSpacing = 0) {
  const room = width * LINE_WIDTH * 1000 / fontSizePx; // 字の幅の単位（字の大きさの 1/1000）
  const gap = charSpacing * 1000;
  const out = text.split('\n').map(line => {
    let at = 0, s = '';
    for (const ch of line) {
      const w = (advanceOf(ch) || 0) + (at > 0 ? gap : 0);
      if (at > 0 && at + w > room && !NO_LINE_START.includes(ch)) { s += '\n' + ch; at = advanceOf(ch) || 0; continue; }
      s += ch; at += w;
    }
    return s;
  }).join('\n');
  return checkText(out) ? text : out;
}

// ---------------------------------------------------------------- 時間

/**
 * 声の時間を決める。今の位置から順に、前の声の終わり ＋ 0.3 秒（コマの始まりにそろえる）。
 * - すでにある声・効果音と、0.3 秒より近くなる所は、その後ろへ飛ばす（重ねない）。
 * - 場面の終わりを越える声は、そのまま置く（始まりの場面に付く）。crossesScene を立てる。
 * - 始まりが動画の終わり以後になる声は、置かない（past-end）。始まりが中なら置き、終わりの外は鳴らない（cut を立てる。長さは変えない）。
 * - 全部で 100 個を超える分は置かない（too-many）。
 * unplaced の理由は、画面の code ではない小文字の名前（言葉は、画面の側で付ける）。
 * @param {{durations: readonly number[], fromUs: number, existing: readonly {timelineStartUs: number, timelineEndUs: number}[],
 *   scenes: readonly {timelineStartUs: number, timelineEndUs: number}[], durationUs: number, rate: {num: number, den: number}, overlap?: boolean}} o
 *   overlap: すでにある声と重なっても、そこに置く（録音）
 */
export function planVoiceTimes(o) {
  const snap = (/** @type {number} */ us) => frameToUs(frameAtOrAfter(us, o.rate), o.rate);
  const taken = o.existing.slice().sort((a, b) => a.timelineStartUs - b.timelineStartUs);
  /** @type {{index: number, startUs: number, endUs: number, crossesScene: boolean, cut: boolean}[]} */
  const placed = [];
  /** @type {{index: number, reason: 'past-end'|'too-many'}[]} */
  const unplaced = [];
  let at = snap(Math.max(0, o.fromUs));
  o.durations.forEach((len, index) => {
    if (o.existing.length + placed.length >= EFFECT_LIMITS.count) { unplaced.push({ index, reason: 'too-many' }); return; }
    // 始まりの順に見るので、後ろへ飛ばしたあとに、前のものと重なることは無い
    if (!o.overlap) for (const x of taken) if (at < x.timelineEndUs + VOICE_GAP_US && x.timelineStartUs < at + len + VOICE_GAP_US) at = snap(x.timelineEndUs + VOICE_GAP_US);
    if (at >= o.durationUs) { unplaced.push({ index, reason: 'past-end' }); return; }
    const endUs = at + len, scene = o.scenes.find(c => c.timelineStartUs <= at && at < c.timelineEndUs);
    placed.push({ index, startUs: at, endUs, crossesScene: !!scene && endUs > scene.timelineEndUs && scene.timelineEndUs < o.durationUs, cut: endUs > o.durationUs });
    at = snap(endUs + VOICE_GAP_US);
  });
  return { placed, unplaced };
}

// ---------------------------------------------------------------- クレジット

/**
 * クレジットの文（1 人 1 行「VOICEVOX:名前」）。名前は、人が入れたものだけを使う。無ければ null。
 * @param {readonly string[]} names
 */
export function creditText(names) {
  const list = [...new Set(names.map(x => cleanText(String(x)).replace(/\n/g, ' ').trim().replace(/^VOICEVOX\s*[:：]\s*/i, '')).filter(Boolean))];
  return list.length ? list.map(x => CREDIT_PREFIX + x).join('\n') : null;
}

/** 画面の下（声の文字）・上（クレジット）の位置。 @param {string} text @param {any} s @param {'top'|'bottom'} place @param {{width: number, height: number}} size */
const placeAt = (text, s, place, size) => placeText({ text, style: { align: 'center', lineHeight: 1.3, ...s }, transform: { positionX: 0, positionY: 0 } }, size, place);
/** @param {string} text @param {any} s @param {{positionX: number, positionY: number}} transform @param {{width: number, height: number}} size */
const boxOf = (text, s, transform, size) => textBox(/** @type {any} */ ({ text, style: { align: 'center', lineHeight: 1.3, ...s }, transform }), size);

/**
 * クレジットの文字 1 つ（動画の終わりの CREDIT_US の間・画面の上）。名前が無ければ credit も reason も無い。
 * @param {any} seq @param {number} durationUs @param {readonly string[]} names @param {() => string} newId
 * @returns {{credit: any, reason: string|null}} reason: 'credit-exists'・'text-does-not-fit'・TEXT_*
 */
function creditClip(seq, durationUs, names, newId) {
  const words = creditText(names);
  if (words === null) return { credit: undefined, reason: null };
  const no = (/** @type {string} */ reason) => ({ credit: undefined, reason });
  // すでにあるクレジット（どの行も「VOICEVOX:」で始まる文字）にある名前は、足さない
  const old = (seq.textTracks || []).flatMap((/** @type {any} */ t) => t.clips).filter((/** @type {any} */ c) => c.text.split('\n').every((/** @type {string} */ l) => l.startsWith(CREDIT_PREFIX)));
  const known = new Set(old.flatMap((/** @type {any} */ c) => c.text.split('\n')));
  const fresh = words.split('\n').filter(l => !known.has(l)).join('\n');
  if (!fresh) return no('credit-exists');
  const bad = checkText(fresh);
  if (bad) return no(bad.reason);
  const size = { width: seq.width, height: seq.height };
  const k = frameAtOrAfter(Math.max(0, durationUs - CREDIT_US), seq.frameRate), startUs = frameToUs(k, seq.frameRate) < durationUs ? frameToUs(k, seq.frameRate) : frameToUs(Math.max(0, k - 1), seq.frameRate);
  const small = newTextStyle({ width: size.width * CREDIT_SCALE, height: size.height * CREDIT_SCALE }), transform = placeAt(fresh, small, 'top', size);
  // 同じ時間に出ているクレジットがあれば、その下に置く（上に重ねない）
  const bottom = old.filter((/** @type {any} */ c) => c.timelineEndUs > startUs && c.timelineStartUs < durationUs)
    .reduce((/** @type {number} */ m, /** @type {any} */ c) => { const b = boxOf(c.text, c.style, c.transform, size); return Math.max(m, b.y + b.height); }, 0);
  const box = boxOf(fresh, small, transform, size);
  if (bottom > box.y) transform.positionY = Math.round(transform.positionY + bottom - box.y);
  if (boxOf(fresh, small, transform, size).y + box.height > size.height) return no('text-does-not-fit');
  return { credit: { clipId: newId(), startUs, durationUs: durationUs - startUs, text: fresh, style: small, transform }, reason: null };
}

/**
 * あとから足すクレジット（知らせのボタンを押したとき）。input は history.apply('addTextClip', input) にそのまま渡す。
 * @param {{project: any, names: readonly string[], newId: () => string}} o
 * @returns {{input: any, reason: string|null}} reason: 'no-voice'・'no-name'・'credit-exists'・'text-does-not-fit'・TEXT_*
 */
export function planCredit(o) {
  const p = o.project, seq = p.sequences.find((/** @type {any} */ s) => s.id === p.activeSequenceId);
  if (p.schemaVersion === 1 || !effectClips(seq).length) return { input: null, reason: 'no-voice' };
  if (creditText(o.names) === null) return { input: null, reason: 'no-name' };
  const c = creditClip(seq, mainDurationUs(seq), o.names, o.newId);
  return { input: c.credit || null, reason: c.reason };
}

// ---------------------------------------------------------------- まとめ

/**
 * 声・文字・クレジットを置く計画を作る。編集データは変えない。
 * input は history.apply('addVoices', input) にそのまま渡す（元に戻す 1 回分）。置ける声が無ければ null。
 * @param {{project: any, voices: readonly {name: string, asset: any}[], txtFiles?: readonly {name: string, bytes: ArrayBuffer|Uint8Array}[],
 *   playheadUs: number, overlap?: boolean, creditNames?: readonly string[], newId: () => string, audioStreamsByAsset?: Record<string, any[]>}} o
 *   voices: 選んだ順でよい（asset は materials.openAudio の素材）。audioStreamsByAsset: 番号 1 の編集データのときに要る
 */
export function planVoices(o) {
  const p = o.project, seq = p.sequences.find((/** @type {any} */ s) => s.id === p.activeSequenceId);
  const primary = p.schemaVersion !== 1 ? seq.videoTracks.find((/** @type {any} */ t) => t.id === seq.primaryVideoTrackId) : seq.videoTracks[0];
  const scenes = primary ? primary.clips : [];
  const durationUs = p.schemaVersion !== 1 ? mainDurationUs(seq) : scenes.reduce((/** @type {number} */ m, /** @type {any} */ c) => Math.max(m, c.timelineEndUs), 0);
  const order = o.voices.map((_, i) => i).sort((a, b) => compareNames(o.voices[a].name, o.voices[b].name) || a - b);
  const paired = pairTexts(order.map(i => o.voices[i].name), o.txtFiles || []);
  const times = scenes.length ? planVoiceTimes({
    durations: order.map(i => o.voices[i].asset.durationUs), fromUs: o.playheadUs, existing: p.schemaVersion !== 1 ? effectClips(seq) : [], overlap: o.overlap, scenes, durationUs, rate: seq.frameRate
  }) : { placed: [], unplaced: [] };
  const size = { width: seq.width, height: seq.height }, style = newTextStyle(size);
  const items = [];
  const placed = times.placed.map(t => {
    const index = order[t.index], { asset } = o.voices[index];
    /** @type {any} */ const item = { asset, clipId: o.newId(), startUs: t.startUs };
    let textReason = paired.reasons[t.index], chars = /** @type {string[]} */ ([]), wrapped = false;
    const raw = paired.texts[t.index];
    if (raw !== null) {
      const bad = checkText(raw);
      if (bad) { textReason = bad.reason; chars = bad.chars; } else {
        const text = wrapText(raw, style.fontSizePx, size.width);
        const box = boxOf(text, style, { positionX: 0, positionY: 0 }, size);
        // 折り返しても画面に収まらない文は、付けない（画面の外に出たまま書き出されないように）
        if (box.width > size.width || box.height > size.height) textReason = 'text-does-not-fit';
        else {
          wrapped = text !== raw;
          item.text = { clipId: o.newId(), text, style: { ...style }, transform: placeAt(text, style, 'bottom', size) };
        }
      }
    }
    items.push(item);
    return { ...t, index, textReason, chars, wrapped };
  });
  const unplaced = scenes.length ? times.unplaced.map(t => ({ ...t, index: order[t.index] })) : order.map(index => ({ index, reason: /** @type {const} */ ('NO_CLIPS') }));

  const c = items.length ? creditClip(seq, durationUs, o.creditNames || [], o.newId) : { credit: undefined, reason: null };
  const credit = c.credit, creditReason = c.reason;
  const migration = p.schemaVersion === 1 ? { migration: { audioStreamsByAsset: o.audioStreamsByAsset } } : {};
  return {
    input: items.length ? { items, ...(credit ? { credit } : {}), ...migration } : null,
    order, placed, unplaced, textMode: paired.mode, unusedTextFiles: paired.unusedFiles, creditReason
  };
}
