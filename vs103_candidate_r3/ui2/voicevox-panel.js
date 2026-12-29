// 左の欄の「VOICEVOX」（VS-73）: 接続、キャラクターと声、セリフと設定、「追加」、作り直し、台本の一括追加、クレジット。
// - 通信と声の部品は app/voicevox/。保存庫と編集の窓口は window.__editorV5（editor/page.js）。編集は COMMANDS_V5 の命令だけ。表示は textContent だけ。
// - 「追加」と「台本を追加」は、声と字幕と組を pasteClips の 1 回で入れる（元に戻す 1 回で全部戻る）。
// - 「作り直す」は、古い組を消す命令と、新しい組を入れる命令の 2 回（元に戻すも 2 回）。
// - 接続は押したときだけ。自動でつなぎ直さない。住所は端末ごと（localStorage）。セリフは記録に残さない。
// - 範囲・初めの値は「実験的な初期値」。
import { COMMANDS_V5, DEFAULT_TEXT_STYLE, frameToUs } from '../edit-core/index.js';
import { textBox } from '../overlay/layout.js';
import { createClient, DEFAULT_ADDRESS, parseAddress, parseScript, PARAMS, resolveScript, synthesizeBatch, toVoiceRecord, fromVoiceRecord, VoicevoxError } from '../voicevox/index.js';
import { messageFor, codeOf } from '../editor/messages.js';
import { newTextStyle, placeText } from '../editor/text-plan.js';
import { checkText, EFFECT_LIMITS, planCredit, planVoiceTimes, wrapText } from '../editor/voice-plan.js';
import { createSlider } from './slider.js';
import { characterForVoice, faceBox, faceFor, facesOf, setCurrentVoice, setEngineVoices } from './tachie-panel.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const v5 = () => /** @type {any} */ (window).__editorV5;
const edit = () => /** @type {any} */ (window).__editorPage.get();
const newId = (/** @type {string} */ head) => head + '-' + crypto.randomUUID();
const ADDRESS_KEY = 'voicevox-address';

// ---------------------------------------------------------------- 欄を作る

const box = $('vvBox');
/** @param {string} tag @param {Record<string, any>} [props] @param {any[]} [children] */
function el(tag, props = {}, children = []) {
  const node = /** @type {any} */ (document.createElement(tag));
  for (const [k, v] of Object.entries(props)) if (k === 'text') node.textContent = v; else if (k === 'class') node.className = v; else if (k === 'aria') node.setAttribute('aria-label', v); else node[k] = v;
  node.append(...children);
  return node;
}
const button = (/** @type {string} */ id, /** @type {string} */ text, /** @type {string} */ cls = 'btn') => el('button', { type: 'button', id, class: cls, text });
const field = (/** @type {string} */ label, /** @type {any} */ control) => el('label', { class: 'vv-field' }, [el('span', { text: label }), control]);
const head = (/** @type {string} */ text) => el('h3', { text });

const address = el('input', { type: 'url', id: 'vvAddress', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, inputMode: 'url' });
const connectBtn = button('vvConnect', 'つなぐ');
const status = el('p', { id: 'vvStatus', class: 'vv-status', role: 'status', text: 'まだつないでいません。' });
const speaker = el('select', { id: 'vvSpeaker' });
const style = el('select', { id: 'vvStyle' });
const line = el('textarea', { id: 'vvLine', rows: 3, maxLength: 500, aria: 'セリフ' });
const reading = el('input', { type: 'text', id: 'vvReading', maxLength: 500, autocomplete: 'off' });
const sliderBox = el('div', { id: 'vvParams' });
const addBtn = button('vvAdd', '追加', 'btn main');
const remakeBtn = button('vvRemake', '選んだ声を作り直す');
const cancelBtn = button('vvCancel', '中止');
const message = el('p', { id: 'vvMessage', class: 'vv-status', role: 'status' });
const script = el('textarea', { id: 'vvScript', rows: 5, aria: '台本', placeholder: 'ずんだもん「こんにちは」\n四国めたん,よろしくね' });
const scriptBtn = button('vvScriptAdd', '台本を追加');
const creditBtn = button('vvCredit', 'クレジットを足す');

box.append(
  head('接続'),
  field('エンジンの住所', address),
  el('p', { class: 'muted', text: 'この PC の VOICEVOX は http://127.0.0.1:50021。iPad などは Tailscale の https://〜.ts.net（ポート番号は付けない）。' }),
  el('div', { class: 'row' }, [connectBtn]),
  status,
  head('声'),
  field('キャラクター', speaker),
  field('声（スタイル）', style),
  faceBox,
  field('セリフ（字幕になります）', line),
  field('読み方（声だけがこれを読みます。空ならセリフ）', reading),
  sliderBox,
  el('div', { class: 'row' }, [addBtn, remakeBtn, cancelBtn]),
  el('p', { id: 'vvRemakeNote', class: 'muted', text: '作り直すと、「元に戻す」2 回で前の声に戻ります。', hidden: true }),
  message,
  head('台本の一括追加'),
  el('p', { class: 'muted', text: '1 行が 1 つの声。「キャラ「セリフ」」か「キャラ,セリフ」。名前はキャラクター名。話速などは上の値を使います。' }),
  script,
  el('div', { class: 'row' }, [scriptBtn]),
  head('クレジット'),
  el('p', { class: 'muted', text: '使った声の「VOICEVOX:名前」を、動画の終わりに出します。声ごとの利用規約も確かめてください。' }),
  el('div', { class: 'row' }, [creditBtn])
);

/** 話速・音高・抑揚・音量のつまみ（声を作るときに使う値。編集データには、作った声の設定として入る）。 */
const STEPS = { speed: 0.05, pitch: 0.01, intonation: 0.05, volume: 0.05 };
const params = /** @type {Record<string, number>} */ ({});
const sliders = Object.entries(STEPS).map(([key, step]) => {
  const p = /** @type {any} */ (PARAMS)[key];
  params[key] = p.default;
  const s = createSlider(document, { id: 'vv-' + key, label: p.label, min: p.min, max: p.max, step, def: p.default, onCommit: v => { params[key] = v; } });
  sliderBox.append(s.el);
  s.set(p.default);
  return { key, s };
});
const setParams = (/** @type {Record<string, number>} */ values) => { for (const { key, s } of sliders) { s.drop(); params[key] = values[key] ?? /** @type {any} */ (PARAMS)[key].default; s.set(params[key]); } };
const commitParams = () => { for (const { s } of sliders) s.commit(); };

// ---------------------------------------------------------------- 接続

/** @type {ReturnType<typeof createClient>|null} */ let client = null;
/** @type {import('../voicevox/voices.js').Voice[]} */ let voices = [];
/** 通信か追加の途中 @type {AbortController|null} */ let working = null;

const say = (/** @type {string} */ text) => { message.textContent = text; };

function fillStyles() {
  const names = voices.filter(v => v.speakerName === speaker.value);
  style.replaceChildren(...names.map(v => el('option', { value: String(v.styleId), text: v.styleName })));
}
function fillSpeakers() {
  speaker.replaceChildren(...[...new Set(voices.map(v => v.speakerName))].map(n => el('option', { value: n, text: n })));
  fillStyles();
}
/** 保存してある声を選ぶ。一覧に無ければ false。 @param {number} styleId */
function pickVoice(styleId) {
  const v = voices.find(x => x.styleId === styleId);
  if (!v) return false;
  speaker.value = v.speakerName; fillStyles(); style.value = String(styleId);
  return true;
}
speaker.addEventListener('change', fillStyles);
setCurrentVoice(() => (speaker.value && style.value ? { speakerName: speaker.value, styleId: style.value } : null));
setEngineVoices(() => voices);

try { address.value = localStorage.getItem(ADDRESS_KEY) || DEFAULT_ADDRESS; } catch (_) { address.value = DEFAULT_ADDRESS; }
address.addEventListener('input', () => { client = null; voices = []; fillSpeakers(); status.textContent = '住所を変えたら、もう一度「つなぐ」を押してください。'; });

connectBtn.addEventListener('click', async () => {
  if (working) return;
  const target = parseAddress(address.value);
  client = null; voices = []; fillSpeakers();
  // このサイトの決まり（CSP）が通すのは、ts.net の既定のポートだけ
  if (!target || (target.kind === 'tailscale' && new URL(target.url).port)) { status.textContent = new VoicevoxError('address').message; return; }
  const ctl = working = new AbortController();
  status.textContent = 'つないでいます…（ブラウザーが許可を聞いたら、「許可」を押してください）';
  try {
    const c = createClient({ address: target.url });
    const r = await c.connect({ signal: ctl.signal });
    client = c; voices = r.voices; fillSpeakers();
    status.textContent = 'つながりました（VOICEVOX ' + r.version + '）。';
    address.value = target.url;
    try { localStorage.setItem(ADDRESS_KEY, target.url); } catch (_) { /* 覚えられなくても使える */ }
  } catch (e) {
    status.textContent = e instanceof VoicevoxError ? e.message : 'つなげませんでした。';
  } finally { working = null; }
});
cancelBtn.addEventListener('click', () => working?.abort());

// ---------------------------------------------------------------- 編集データ

const sequenceOf = (/** @type {any} */ project) => project.sequences.find((/** @type {any} */ s) => s.id === project.activeSequenceId);
/** 字幕にできる形にする。できなければ理由の文。 @param {string} text @param {{width: number, height: number}} size */
function subtitle(text, size) {
  const bad = checkText(text);
  if (bad) return { error: messageFor(bad.reason) + (bad.chars.length ? '（' + bad.chars.join(' ') + '）' : '') };
  const look = newTextStyle(size), wrapped = wrapText(text, look.fontSizePx, size.width);
  const probe = { text: wrapped, style: { align: 'center', lineHeight: 1.3, ...look }, transform: { positionX: 0, positionY: 0 } };
  const b = textBox(/** @type {any} */ (probe), size);
  if (b.width > size.width || b.height > size.height) return { error: messageFor('VOICE_TEXT_DOES_NOT_FIT') };
  return { text: wrapped, style: look, transform: placeText(/** @type {any} */ (probe), size, 'bottom') };
}

/** pasteClips に渡す「コピーしたもの」を作る（声のクリップ・字幕・組）。 @param {{asset: any, voice: any, text: any, audio: any, startUs: number, characterId?: string}[]} made */
function clipboardOf(made) {
  const origin = Math.min(...made.map(m => m.startUs));
  const items = [], voiceGroups = [], assets = new Map();
  for (const m of made) {
    assets.set(m.asset.id, m.asset);
    const offsetUs = m.startUs - origin;
    for (const [kind, clip] of /** @type {const} */ ([['audio', m.audio], ['text', m.text]])) items.push({ kind, offsetUs, clip: { ...clip, timelineStartUs: 0, timelineEndUs: m.asset.durationUs }, followMode: 'follow-main', below: false });
    voiceGroups.push({ id: newId('voice-group'), textClipId: m.text.id, audioClipId: m.audio.id, ...(m.characterId !== undefined ? { characterId: m.characterId } : {}), voice: m.voice });
  }
  return { atUs: origin, clipboard: { format: 'clip-clipboard/1', items, assets: [...assets.values()], voiceGroups } };
}
/** 新しい声のクリップと字幕。 @param {any} asset @param {{text: string, style: any, transform: any}} sub */
const newPair = (asset, sub) => ({
  audio: { kind: 'audio', id: newId('clip'), assetId: asset.id, streamId: asset.audioStreams[0].streamId, sourceInUs: 0, sourceOutUs: asset.audioStreams[0].durationUs, gain: 1, pan: 0, fadeInUs: 0, fadeOutUs: 0, muted: false },
  text: { kind: 'text', id: newId('clip'), text: sub.text, style: { ...DEFAULT_TEXT_STYLE, ...sub.style }, transform: { scaleX: 1, scaleY: 1, rotationDeg: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5, ...sub.transform } }
});

const headUs = (/** @type {any} */ e) => frameToUs(e.session.clampFrame(e.bridge.getFrame()), e.session.frameRate);

/**
 * 声を作る前の確かめと、できた声を保存庫に入れる流れ。fn が false を返したら、入れた声は保存庫に残さない。
 * @param {File[]} files @param {AbortSignal} signal @param {(items: {file: File, asset: any}[], failures: Record<string, number>) => Promise<boolean>} fn
 */
async function withSounds(files, signal, fn) {
  const got = await v5().addSounds(files, signal);
  if (!got) { say('ほかの処理の途中です。終わってから、もう一度押してください。'); return; }
  let used = false;
  try {
    if (signal.aborted) { say('中止しました。何も足していません。'); return; }
    used = await fn(got.items.filter((/** @type {any} */ i) => i.asset), got.failures);
  } finally {
    if (!used) await v5().dropSounds([...new Set(got.items.filter((/** @type {any} */ i) => i.fresh).map((/** @type {any} */ i) => i.storeId))]);
  }
}
const wavFile = (/** @type {ArrayBuffer} */ wav, /** @type {number} */ n) => new File([wav], 'voicevox-' + n + '.wav', { type: 'audio/wav' });

/** 通信を伴う操作を 1 つずつ。失敗は文にする。 @param {(signal: AbortSignal) => Promise<void>} fn */
async function run(fn) {
  if (working) return;
  commitParams();
  const ctl = working = new AbortController();
  try { await fn(ctl.signal); } catch (e) { say(e instanceof VoicevoxError ? e.message : messageFor(codeOf(e))); } finally { working = null; }
}
/** 今の編集の、置ける状態か。だめなら理由の文。 */
function cannotAdd() {
  const e = edit();
  if (!e || !e.session.clips.length) return '先に、動画の場面を作ってください。';
  if (!client) return '先に「つなぐ」を押してください。';
  return '';
}

/** pasteClips で 1 回で入れる。入ったら true。 @param {any} e @param {ReturnType<typeof clipboardOf>} board @param {string} selectId */
async function paste(e, board, selectId) {
  if (edit() !== e) { say('編集が替わったので、足していません。'); return false; }
  const r = await v5().apply('pasteClips', board, (/** @type {any} */ s, /** @type {any} */ result) => s.selectVoice(result.idMap[selectId]));
  if (!r.ok) say($('message').textContent || messageFor(r.code));
  return r.ok;
}

// ---------------------------------------------------------------- 1 つ追加

addBtn.addEventListener('click', () => void run(async signal => {
  const why = cannotAdd();
  if (why) { say(why); return; }
  const e = edit(), s = e.session, c = /** @type {any} */ (client);
  if (!style.value) { say('声を選んでください。'); return; }
  const text = line.value.trim(), read = reading.value.trim();
  if (!text) { say('セリフを入れてください。'); return; }
  const sub = subtitle(text, s.size);
  if (sub.error !== undefined) { say(sub.error); return; }
  if (s.voices.length + 1 > EFFECT_LIMITS.count) { say(messageFor('EFFECT_TOO_MANY')); return; }
  const startUs = headUs(e);
  const who = faceFor(speaker.value, style.value);
  const request = { styleId: Number(style.value), line: text, reading: read, params: { ...params }, ...(who.expression ? { expression: who.expression } : {}) };
  say('声を作っています…');
  const made = await synthesizeBatch(c, [request], { signal });
  const one = made.results[0];
  if (one.status !== 'ok') { say(one.status === 'failed' ? one.error.message : /** @type {any} */ (made.stopped).message); return; }
  await withSounds([wavFile(one.audio.wav, 1)], signal, async (items, failures) => {
    if (!items.length) { say(Object.keys(failures).map(messageFor).join(' ') || messageFor('INPUT_INVALID')); return false; }
    const { asset } = items[0];
    const t = planVoiceTimes({ durations: [asset.durationUs], fromUs: startUs, existing: s.voices, scenes: s.clips, durationUs: s.durationUs, rate: s.frameRate });
    if (!t.placed.length) { say(messageFor('VOICE_PAST_END')); return false; }
    const pair = newPair(asset, /** @type {any} */ (sub));
    const ok = await paste(e, clipboardOf([{ asset, ...pair, voice: toVoiceRecord(request).voice, startUs: t.placed[0].startUs, ...(who.characterId !== undefined ? { characterId: who.characterId } : {}) }]), pair.audio.id);
    if (ok) say('声と字幕を足しました。' + (t.placed[0].cut ? '動画の終わりより後ろの部分は鳴りません。' : ''));
    return ok;
  });
}));

// ---------------------------------------------------------------- 台本の一括追加

scriptBtn.addEventListener('click', () => void run(async signal => {
  const why = cannotAdd();
  if (why) { say(why); return; }
  const e = edit(), s = e.session, c = /** @type {any} */ (client);
  const parsed = parseScript(script.value);
  // 名前のあるキャラは、その声で作る（立ち絵の表情の名前も、ここで結び付ける）
  const known = (s.project.characters || []).flatMap((/** @type {any} */ x) => {
    const id = x.voice?.engine === 'voicevox' ? Number(x.voice.speaker) : voices.find(v => v.speakerName === x.name)?.styleId;
    return id === undefined ? [] : [{ name: x.name, styleId: id }];
  });
  const resolved = resolveScript(parsed.entries, { voices, characters: known });
  const problems = [...parsed.errors, ...resolved.errors].map(x => x.message);
  /** @type {any[]} */ const requests = [];
  for (const it of resolved.items) {
    const sub = subtitle(it.line, s.size);
    if (sub.error !== undefined) problems.push(it.lineNumber + ' 行目: ' + sub.error);
    else {
      const who = (s.project.characters || []).find((/** @type {any} */ x) => x.name === it.character) || characterForVoice(it.speakerName, it.styleId);
      const face = it.expression && (it.expressionMatched || facesOf(who).includes(it.expression));
      requests.push({ lineNumber: it.lineNumber, styleId: it.styleId, line: it.line, ...(face ? { expression: it.expression } : {}), ...(who ? { characterId: who.id } : {}), params: { ...params }, sub });
    }
  }
  if (!requests.length) { say(problems.join('\n') || '台本を入れてください。'); return; }
  if (s.voices.length + requests.length > EFFECT_LIMITS.count) { say(messageFor('EFFECT_TOO_MANY')); return; }
  const startUs = headUs(e);
  say('声を作っています… 0 / ' + requests.length);
  const made = await synthesizeBatch(c, requests, { signal, onProgress: (done, total) => say('声を作っています… ' + done + ' / ' + total) });
  // つながりの失敗と中止では、途中まで足さない（もう一度押したときに、二重にならない）
  if (made.stopped) { say(made.stopped.message + '\n何も足していません。'); return; }
  const ok = /** @type {any[]} */ (made.results.filter(r => r.status === 'ok'));
  for (const r of made.results) if (r.status === 'failed') problems.push(/** @type {any} */ (r.item).lineNumber + ' 行目: ' + r.error.message);
  if (!ok.length) { say(problems.join('\n')); return; }
  await withSounds(ok.map((r, i) => wavFile(r.audio.wav, i + 1)), signal, async (items, failures) => {
    const byName = new Map(items.map(i => [i.file.name, i.asset]));
    const sounds = ok.map((r, i) => ({ r, asset: byName.get('voicevox-' + (i + 1) + '.wav') })).filter(x => x.asset);
    for (const code of Object.keys(failures)) problems.push(messageFor(code));
    const t = planVoiceTimes({ durations: sounds.map(x => x.asset.durationUs), fromUs: startUs, existing: s.voices, scenes: s.clips, durationUs: s.durationUs, rate: s.frameRate });
    if (t.unplaced.length) problems.push(t.unplaced.length + ' 行は置けませんでした（動画の終わりより後ろ、または数の上限）。');
    if (!t.placed.length) { say(problems.join('\n')); return false; }
    const clips = t.placed.map(p => { const { r, asset } = sounds[p.index]; return { asset, ...newPair(asset, r.item.sub), voice: toVoiceRecord(r.item).voice, startUs: p.startUs, ...(r.item.characterId !== undefined ? { characterId: r.item.characterId } : {}) }; });
    const done = await paste(e, clipboardOf(clips), clips[0].audio.id);
    if (done) say(['声と字幕を ' + clips.length + ' 個足しました。', ...problems].join('\n'));
    return done;
  });
}));

// ---------------------------------------------------------------- 作り直す

/** 選んでいる声か字幕の、VOICEVOX の組。 */
function selectedGroup() {
  const e = edit();
  if (!e) return null;
  const s = e.session, voice = s.selectedVoice(), text = s.selectedText();
  if (!voice && !text) return null;
  const seq = sequenceOf(s.project);
  const group = (seq.voiceGroups || []).find((/** @type {any} */ g) => (voice ? g.audioClipId === voice.id : g.textClipId === text.id));
  return group && fromVoiceRecord(group.voice) ? group : null;
}
/** 段の中のクリップ。 @param {any} seq @param {string} id */
const clipOf = (seq, id) => [...seq.audioTracks, ...seq.textTracks].flatMap((/** @type {any} */ t) => t.clips).find((/** @type {any} */ c) => c.id === id);

remakeBtn.addEventListener('click', () => void run(async signal => {
  const why = cannotAdd();
  if (why) { say(why); return; }
  const e = edit(), s = e.session, c = /** @type {any} */ (client), group = selectedGroup();
  if (!group) { say('作り直す声か字幕を、帯で選んでください。'); return; }
  const text = line.value.trim(), read = reading.value.trim();
  if (!text) { say('セリフを入れてください。'); return; }
  const sub = subtitle(text, s.size);
  if (sub.error !== undefined) { say(sub.error); return; }
  if (!style.value) { say('声を選んでください。'); return; }
  const before = s.project, seq = sequenceOf(before);
  const oldAudio = clipOf(seq, group.audioClipId), oldText = clipOf(seq, group.textClipId);
  const request = { styleId: Number(style.value), line: text, reading: read, params: { ...params }, ...(group.voice.expression ? { expression: group.voice.expression } : {}) };
  say('声を作り直しています…');
  const made = await synthesizeBatch(c, [request], { signal });
  const one = made.results[0];
  if (one.status !== 'ok') { say(one.status === 'failed' ? one.error.message : /** @type {any} */ (made.stopped).message); return; }
  await withSounds([wavFile(one.audio.wav, 1)], signal, async (items, failures) => {
    if (!items.length) { say(Object.keys(failures).map(messageFor).join(' ') || messageFor('INPUT_INVALID')); return false; }
    if (edit() !== e || s.project !== before) { say('作っている間に編集が変わったので、作り直していません。'); return false; }
    const { asset } = items[0];
    // 古い字幕と声の見た目・音量は引き継ぐ。セリフが同じなら、手で直した字幕の文も残す
    const fresh = newPair(asset, /** @type {any} */ (sub));
    const keepText = group.voice.line === request.line;
    const length = asset.durationUs, fade = (/** @type {number} */ us) => Math.min(us, Math.floor(length / 2));
    const audio = { ...oldAudio, id: fresh.audio.id, assetId: asset.id, streamId: fresh.audio.streamId, sourceInUs: 0, sourceOutUs: fresh.audio.sourceOutUs, fadeInUs: fade(oldAudio.fadeInUs), fadeOutUs: fade(oldAudio.fadeOutUs) };
    const caption = { ...oldText, id: fresh.text.id, text: keepText ? oldText.text : fresh.text.text };
    if (caption.animation && (caption.animation.in?.durationUs || 0) + (caption.animation.out?.durationUs || 0) > length) delete caption.animation;
    const board = clipboardOf([{ asset, audio, text: caption, voice: toVoiceRecord(request).voice, startUs: oldAudio.timelineStartUs, ...(group.characterId !== undefined ? { characterId: group.characterId } : {}) }]);
    // 消してから入れる。消したあとで断られないように、先に同じ 2 つを試す（番号 5 の編集なので、移し替えは要らない）
    try { COMMANDS_V5.pasteClips(COMMANDS_V5.deleteItems(before, { clipIds: [group.audioClipId] }).project, board); } catch (err) { say(messageFor(codeOf(err))); return false; }
    const removed = await v5().apply('deleteItems', { clipIds: [group.audioClipId] });
    if (!removed.ok) { say($('message').textContent); return false; }
    const ok = await paste(e, board, audio.id);
    if (ok) say('作り直しました（「元に戻す」2 回で前の声に戻ります）。');
    return ok;
  });
}));

// ---------------------------------------------------------------- クレジット

creditBtn.addEventListener('click', () => void run(async () => {
  const e = edit();
  if (!e) return;
  if (!client) { say('先に「つなぐ」を押してください（声の名前を、エンジンから読みます）。'); return; }
  const project = e.session.project, seq = sequenceOf(project);
  const used = [...new Set((seq.voiceGroups || []).filter((/** @type {any} */ g) => g.voice.engine === 'voicevox').map((/** @type {any} */ g) => Number(g.voice.speaker)))];
  if (!used.length) { say('VOICEVOX で作った声がありません。'); return; }
  const names = used.map(id => voices.find(v => v.styleId === id)?.speakerName);
  if (names.includes(undefined)) { say('この VOICEVOX の一覧に無い声があります。作ったときと同じエンジンにつないでください。'); return; }
  const r = planCredit({ project, names: /** @type {string[]} */ (names), newId: () => newId('clip') });
  if (!r.input) { say(messageFor(r.reason === 'credit-exists' ? 'CREDIT_EXISTS' : r.reason === 'text-does-not-fit' ? 'CREDIT_DOES_NOT_FIT' : r.reason === 'no-voice' ? 'VOICE_MISSING' : String(r.reason))); return; }
  const done = await v5().apply('addTextClip', r.input);
  say(done.ok ? 'クレジットを足しました（動画の終わりに出ます）。' : $('message').textContent);
}));

// ---------------------------------------------------------------- 表示

/** 欄に読み込んである組（替わったときだけ、値を入れ直す） @type {string|null} */
let drawnGroup = null;
function draw() {
  const group = selectedGroup(), key = group ? group.id + '|' + JSON.stringify(group.voice) : '';
  if (key !== drawnGroup) {
    drawnGroup = key;
    if (group) {
      const r = /** @type {any} */ (fromVoiceRecord(group.voice));
      line.value = r.line; reading.value = r.reading || '';
      setParams(r.params);
      if (voices.length && !pickVoice(r.styleId)) say('この声は、つないでいるエンジンの一覧にありません。作り直すと、選んでいる声になります。');
    }
  }
  const busy = !!working;
  remakeBtn.hidden = !group; $('vvRemakeNote').hidden = !group;
  cancelBtn.hidden = !busy;
  for (const b of [connectBtn, addBtn, remakeBtn, scriptBtn, creditBtn]) b.disabled = busy;
}
function tick() { requestAnimationFrame(tick); draw(); }
tick();
