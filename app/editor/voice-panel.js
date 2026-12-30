// 声・効果音の画面（VS-37）: まとめて選んで足す流れ（準備中と中止）、足したあとの知らせとクレジット、選んだ声の欄（音量・消す）。
// - ファイル名と .txt の文は、画面の処理の中だけで使う。記録には、理由の code と数だけを数える。
// - クレジットは、知らせのボタンを押したときだけ足す。名前は、人が入れたものだけ（ファイル名から取らない）。
// - 1 回に足した声と文字は、「元に戻す」1 回で全部消える。
// page: page.js と分けた部品が一緒に使う値の入れ物（読むのは ed・rows・exporting・switching・voicePlan。書くのは importCtl・soundOpen）。
import { GAIN_PERCENT_MAX } from './bgm-plan.js';
import { secondsText } from './clip-strip.js';
import { codeOf, messageFor } from './messages.js';
import { EFFECT_LIMITS, planCredit, planVoices } from './voice-plan.js';

/** .txt の大きさの上限（台本には十分。実験的な初期値）。 */
export const MAX_TEXT_BYTES = 1024 * 1024;

const isText = (/** @type {{name: string, type?: string}} */ f) => /\.txt$/i.test(f.name) || f.type === 'text/plain';

/** 文字を付けられなかった理由・置けなかった理由 → code（言葉は messages.js、記録はこの code だけ）。 */
const TEXT_CODES = /** @type {Record<string, string>} */ ({
  'text-missing': 'VOICE_TEXT_MISSING', 'text-ambiguous': 'VOICE_TEXT_AMBIGUOUS', 'text-encoding': 'VOICE_TEXT_ENCODING', 'text-count-mismatch': 'VOICE_TEXT_COUNT_MISMATCH', 'text-does-not-fit': 'VOICE_TEXT_DOES_NOT_FIT',
  TEXT_EMPTY: 'TEXT_EMPTY', TEXT_TOO_LONG: 'TEXT_TOO_LONG', TEXT_GLYPH_MISSING: 'TEXT_GLYPH_MISSING'
});
const PLACE_CODES = /** @type {Record<string, string>} */ ({ 'past-end': 'VOICE_PAST_END', 'too-many': 'EFFECT_TOO_MANY', NO_CLIPS: 'NO_CLIPS' });
/** クレジットを足せなかった理由 → 画面の code。 */
const CREDIT_REASONS = /** @type {Record<string, string>} */ ({ 'no-voice': 'VOICE_MISSING', 'no-name': 'CREDIT_NAME_EMPTY', 'credit-exists': 'CREDIT_EXISTS', 'text-does-not-fit': 'CREDIT_DOES_NOT_FIT' });

/** 同じ理由をまとめて「N 個: 理由」にする。 @param {readonly string[]} reasons */
const grouped = reasons => [...new Set(reasons)].map(r => ({ reason: r, count: reasons.filter(x => x === r).length }));

/**
 * @param {any} page @param {{$: (id: string) => any, say: (t: string|null) => void, refresh: () => void, redraw: () => void, refuse: (code: string) => void,
 *   command: (fn: (s: any, frame: number) => any) => boolean, exclusive: (fn: () => Promise<void>) => Promise<void>, commitText: () => void, leaveText: () => boolean,
 *   stopPlayback: (snap: boolean) => void, changed: () => void, loadPlaylist: (frame: number) => void, headFrame: () => number, audioInfo: () => Promise<any>,
 *   importVoices: (files: readonly File[], o: {signal: AbortSignal, onProgress: (n: number, total: number) => void}) => Promise<{got: {file: File, entry: any, fresh: boolean}[], failures: Record<string, number>}>,
 *   mediaStore: any, refreshList: () => Promise<void>, newId: () => string}} deps
 */
export function createVoicePanel(page, { $, say, refresh, redraw, refuse, command, exclusive, commitText, leaveText, stopPlayback, changed, loadPlaylist, headFrame, audioInfo, importVoices, mediaStore, refreshList, newId }) {
  // ボタンは操作の段の「BGM を足す」の後ろへ、欄は映像の横へ
  $('bgmAddBtn').after($('voiceAddBtn'));
  $('soundPanel').after($('voicePanel'));

  /** 準備中の表示（null なら準備中でない） @type {string|null} */ let working = null;
  /** @type {AbortController|null} */ let ctl = null;
  /** 足したあとの知らせ（編集ごと。閉じるまで出す） @type {{session: any, head: string, lines: string[], credit: boolean}|null} */ let notice = null;
  /** 動かしている途中の音量つまみ（まだ入れていない） @type {string|null} 声の clipId */ let dirty = null;
  let drawn = '';
  const text = (/** @type {any} */ e, /** @type {string} */ v) => { if (e.textContent !== v) e.textContent = v; };
  const count = (/** @type {string} */ code, /** @type {number} */ n) => { for (let i = 0; page.ed && i < n; i++) page.ed.session.countRefusal(code); };

  // ---------------------------------------------------------------- 選んだ声の欄

  /** 画面を合わせる（refresh のたびに呼ぶ。変わっていなければ何もしない）。 @param {any} s 今の編集（無ければ null） */
  function draw(s) {
    const locked = page.switching || page.exporting;
    $('voiceAddBtn').disabled = !s || !s.clips.length || working !== null || locked;
    if (s && s.voices.length) $('voiceRow').hidden = false; else if (!s) $('voiceRow').hidden = true; // 一度出したら、元に戻しても場所がずれないように残す
    const voice = s ? s.selectedVoice() : null;
    if (dirty && (!voice || voice.id !== dirty)) dirty = null;
    const note = !!notice && !!s && notice.session === s && !voice && !s.selectedText() && !s.selectedBgm() && !page.soundOpen && !(page.speedOpen && s.selected()?.kind === 'video'); // 速さの欄を出している間は、知らせの欄を引っ込める（横に並べると、はみ出す）
    const mode = working !== null ? 'work' : voice ? 'edit' : note ? 'notice' : '';
    const plan = page.voicePlan;
    const key = [mode, working, locked, voice && voice.id, voice && voice.clip.gain, voice && voice.timelineStartUs, voice && voice.timelineEndUs, voice && s.voices.indexOf(voice), plan && plan.startUs + '-' + plan.endUs, notice && notice.head].join('|');
    if (key === drawn) return;
    drawn = key;
    $('voicePanel').hidden = !mode;
    $('voiceWork').hidden = mode !== 'work';
    $('voiceNotice').hidden = mode !== 'notice';
    $('voiceEditBox').hidden = mode !== 'edit';
    if (mode === 'work') text($('voiceWorkText'), /** @type {string} */ (working));
    if (mode === 'edit') {
      const t = plan || { startUs: voice.timelineStartUs, endUs: Math.min(voice.timelineEndUs, s.durationUs) };
      text($('voiceName'), '声 ' + (s.voices.indexOf(voice) + 1));
      text($('voiceTime'), '長さ ' + secondsText(t.endUs - t.startUs) + '・' + secondsText(t.startUs) + ' 〜 ' + secondsText(t.endUs) + (plan ? (plan.limited ? '（' + messageFor('VOICE_TRIM_LIMIT') + '）' : '（指を離すと決まります）') : ''));
      if (!dirty) { const v = Math.round(voice.clip.gain * 100); $('voiceGain').value = String(Math.min(v, GAIN_PERCENT_MAX)); text($('voiceGainText'), v + ' %'); }
      $('voiceGain').disabled = $('voiceDeleteBtn').disabled = locked;
    }
    if (mode === 'notice') {
      const n = /** @type {any} */ (notice);
      text($('voiceNoticeHead'), n.head);
      $('voiceNoticeList').replaceChildren(...n.lines.map((/** @type {string} */ l) => { const li = document.createElement('li'); li.textContent = l; return li; }));
      $('voiceCreditBox').hidden = !n.credit;
    }
  }

  /** つまみの値を編集データに入れる（指を離したとき・ほかの操作の前に 1 回）。 */
  function commit() {
    if (!dirty || !page.ed) return;
    const id = dirty, gain = Number($('voiceGain').value) / 100;
    dirty = null;
    if (page.switching || page.exporting || page.ed.session.selectedVoiceId !== id) return;
    const r = page.ed.session.voiceEdit({ gain }, headFrame());
    if (!r.ok) { if (r.code !== 'NO_CHANGE') say(messageFor(r.code)); redraw(); return; }
    stopPlayback(true);
    changed();
    loadPlaylist(headFrame());
    redraw();
  }
  $('voiceGain').max = String(GAIN_PERCENT_MAX);
  $('voiceGain').addEventListener('input', () => { if (!page.ed) return; dirty = page.ed.session.selectedVoiceId; text($('voiceGainText'), $('voiceGain').value + ' %'); });
  $('voiceGain').addEventListener('change', () => { if (page.ed) dirty = page.ed.session.selectedVoiceId; commit(); });
  $('voiceDeleteBtn').addEventListener('click', () => { command((s, f) => s.voiceDelete(f)); redraw(); });
  $('voiceCloseBtn').addEventListener('click', () => { commit(); if (page.ed) page.ed.session.selectVoice(null); redraw(); });

  // ---------------------------------------------------------------- 知らせとクレジット

  $('voiceNoticeCloseBtn').addEventListener('click', () => { notice = null; redraw(); });
  $('voiceCreditBtn').addEventListener('click', () => {
    if (!page.ed) return;
    const names = String($('voiceCreditInput').value).split(/[、,\n]/);
    const r = planCredit({ project: page.ed.session.project, names, newId: () => 'clip-' + newId() });
    if (!r.input) {
      const code = CREDIT_REASONS[String(r.reason)] || String(r.reason);
      text($('voiceCreditText'), messageFor(code));
      refuse(code);
      return;
    }
    const ok = command((s, f) => s.creditAdd(r.input, f));
    text($('voiceCreditText'), ok ? 'クレジットを足しました（動画の終わりに出ます。文字の帯で直せます）。' : '');
  });

  // ---------------------------------------------------------------- まとめて足す

  /** @param {string} v */
  const progress = v => { working = v; redraw(); };

  /**
   * recordedAt: 録音のとき、録り始めたコマ。ほかの声と重なっても、そこに置く。
   * 選んだファイルを足す。今の位置から並べる。途中の中止・編集の入れ替わりでは、何も置かず、今回入れた分を保存庫から消す。
   * @param {readonly File[]} files @param {number} [recordedAt]
   */
  async function add(files, recordedAt) {
    const e = page.ed;
    if (!e || !e.session.clips.length) { say(messageFor('VOICE_NEEDS_EDIT')); return; }
    const audio = files.filter(f => !isText(f)), texts = files.filter(isText);
    if (!audio.length) { refuse('VOICE_NO_AUDIO'); return; }
    // 上限を超える分があるときは、何も取り込まず、何も変えない
    if (e.session.voices.length + audio.length > EFFECT_LIMITS.count) { refuse('EFFECT_TOO_MANY'); return; }
    if (!leaveText()) return;
    stopPlayback(true);
    const playheadUs = Math.round((recordedAt ?? headFrame()) * 1e6 * e.session.frameRate.den / e.session.frameRate.num);
    const mine = ctl = page.importCtl = new AbortController();
    notice = null;
    page.soundOpen = false;
    e.session.select(null);
    say(null);
    progress('声・効果音を準備しています…');
    /** @type {{file: File, entry: any, fresh: boolean}[]} */ let got = [];
    /** 置いたものが使っている保存庫の id */ const used = new Set();
    try {
      const imported = await importVoices(audio, { signal: mine.signal, onProgress: (n, total) => progress('声・効果音を準備しています… ' + n + ' / ' + total) });
      got = imported.got;
      await refreshList();
      const stopped = () => mine.signal.aborted || page.ed !== e;
      /** @type {Record<string, number>} */ const failures = { ...imported.failures };
      /** @type {{name: string, asset: any, storeId: string}[]} */ const voices = [];
      for (const [i, g] of got.entries()) {
        if (stopped()) break;
        progress('声・効果音を確かめています… ' + (i + 1) + ' / ' + got.length);
        const row = page.rows.find((/** @type {any} */ r) => r.id === g.entry.id);
        try { voices.push({ name: g.file.name, asset: (await e.materials.openAudio({ id: g.entry.id, number: row ? row.number : 1 })).asset, storeId: g.entry.id }); }
        catch (err) { const code = codeOf(err); failures[code] = (failures[code] || 0) + 1; }
      }
      /** @type {{name: string, bytes: ArrayBuffer}[]} */ const txtFiles = [];
      let unreadable = 0;
      for (const f of texts) {
        if (stopped()) break;
        try { if (f.size > MAX_TEXT_BYTES) throw new Error('too large'); txtFiles.push({ name: f.name, bytes: await f.arrayBuffer() }); } catch (_) { unreadable++; }
      }
      const info = stopped() ? undefined : await audioInfo();
      if (stopped() || info === undefined) { say(mine.signal.aborted ? '中止しました。何も足していません。' : null); return; }
      const plan = voices.length ? planVoices({ project: e.session.project, voices, txtFiles, playheadUs, overlap: recordedAt !== undefined, newId: () => 'clip-' + newId(), ...(info ? { audioStreamsByAsset: info } : {}) }) : null;
      let added = false;
      if (plan && plan.input) added = command((s, f) => s.voiceAdd(plan.input, f));
      if (plan && plan.input && !added) return; // 理由は command が出している
      if (added && plan) for (const p of plan.placed) used.add(voices[p.index].storeId);
      show(e.session, plan, failures, unreadable);
      if (added && recordedAt !== undefined) { const n = /** @type {any} */ (notice); n.head = '録音を足しました。'; n.credit = false; redraw(); }
    } finally {
      // 置かなかった分のうち、今回新しく入れたものは、保存庫に残さない
      const extra = [...new Set(got.filter(g => g.fresh && !used.has(g.entry.id)).map(g => g.entry.id))];
      for (const id of extra) try { await mediaStore.remove(id); } catch (_) { /* 消せなければ、素材の一覧の「消す」で消せる */ }
      if (extra.length) await refreshList();
      if (page.importCtl === mine) page.importCtl = null;
      ctl = null; working = null;
      redraw();
    }
  }

  /** 足したあとの知らせ。数と理由だけ。 @param {any} session @param {any} plan @param {Record<string, number>} failures @param {number} unreadable */
  function show(session, plan, failures, unreadable) {
    const placed = plan ? plan.placed : [], unplaced = plan ? plan.unplaced : [];
    /** @type {string[]} */ const lines = [];
    for (const [code, n] of Object.entries(failures)) { lines.push('置けなかった ' + n + ' 個: ' + messageFor(code)); count(code, n); }
    for (const g of grouped(unplaced.map((/** @type {any} */ u) => u.reason))) { const code = PLACE_CODES[g.reason]; lines.push('置けなかった ' + g.count + ' 個: ' + messageFor(code)); count(code, g.count); }
    for (const g of grouped(placed.map((/** @type {any} */ p) => p.textReason).filter(Boolean))) { const code = TEXT_CODES[g.reason] || 'INPUT_INVALID'; lines.push('文字を付けなかった声 ' + g.count + ' 個: ' + messageFor(code)); count(code, g.count); }
    if (plan && plan.unusedTextFiles) lines.push('使わなかった .txt: ' + plan.unusedTextFiles + ' 個');
    if (unreadable) lines.push('読めなかった .txt: ' + unreadable + ' 個');
    const cut = placed.filter((/** @type {any} */ p) => p.cut).length;
    if (cut) lines.push(cut + ' 個は、動画の終わりより後ろの部分が鳴りません。');
    const withText = plan && plan.input ? plan.input.items.filter((/** @type {any} */ i) => i.text).length : 0;
    notice = { session, head: placed.length ? '声・効果音を ' + placed.length + ' 個足しました' + (withText ? '（文字 ' + withText + ' 個）' : '') + '。' : '声・効果音は、足せませんでした。', lines, credit: placed.length > 0 };
    $('voiceCreditInput').value = '';
    text($('voiceCreditText'), '');
    session.select(null);
    redraw();
  }

  $('voiceAddBtn').addEventListener('click', () => {
    if (!page.ed || !page.ed.session.clips.length) { refuse('VOICE_NEEDS_EDIT'); return; }
    if (!leaveText()) return;
    commitText();
    $('voiceInput').click();
  });
  $('voiceInput').addEventListener('change', () => { const files = [...$('voiceInput').files]; $('voiceInput').value = ''; if (files.length) void exclusive(() => add(files)); });
  $('voiceCancelBtn').addEventListener('click', () => { if (ctl) ctl.abort(); });

  /** 録音を 1 つ、録り始めた位置に置く。置けたら true。 @param {File} file @param {number} startFrame */
  async function addRecording(file, startFrame) {
    const e = page.ed;
    if (!e || page.busy || page.switching || page.exporting) return false;
    const count = () => e.session.voices.length, before = count();
    await exclusive(() => add([file], startFrame));
    return page.ed === e && count() > before;
  }

  return { draw, commit, addRecording };
}
