// 書き出しの設定を選ぶ画面（VS-06、D-066）。始める前の表示（#exportPlan）の中に作る。選べる値と決まりは app/export、覚えるのはこの端末だけ。
// 前に選んだものが今の編集・この端末で選べないときは、選べるものに替えて画面に書く（覚えたものは、選び直すまで消さない）。書き出しの途中では替えない。
import { CHOICES, DEFAULT_CHOICE, normalizeChoice, rateFor, sizeFor } from '../export/index.js';

export const OPTIONS_KEY = 'editor.export/1';
/** @typedef {import('../export/settings.js').Choice} Choice */
/** @typedef {{value: string, label: string, disabled?: boolean}} Item */

/** 端末に覚える（使えなければ、この画面を開いている間だけ）。 @param {() => {getItem: (k: string) => string|null, setItem: (k: string, v: string) => void, removeItem: (k: string) => void}} getStorage */
export function createChoiceMemory(getStorage) {
  return {
    load() { try { return normalizeChoice(JSON.parse(getStorage().getItem(OPTIONS_KEY) || '{}')); } catch (_) { return { ...DEFAULT_CHOICE }; } },
    /** @param {Choice} c */
    save(c) { try { getStorage().setItem(OPTIONS_KEY, JSON.stringify(c)); } catch (_) { /* 覚えられないだけ */ } },
    clear() { try { getStorage().removeItem(OPTIONS_KEY); } catch (_) { /* 同上 */ } }
  };
}

/** @param {{num: number, den: number}} r */
const fpsText = r => String(Math.round(r.num / r.den * 1000) / 1000);
const SIZE_NAMES = /** @type {Record<string, string>} */ ({ same: '編集と同じ', '4k': '4K', fhd: 'FHD', hd: 'HD', sd: 'SD' });
/** この編集で選べる大きさ（拡大になるものは入れない）。 @param {any} playlist @returns {Item[]} */
export const sizeItems = playlist => CHOICES.size.flatMap(value => {
  const s = sizeFor(value, playlist);
  return s ? [{ value, label: SIZE_NAMES[value] + '（' + s.width + '×' + s.height + '）' + (value === '4k' ? '・実験的' : '') }] : [];
});
/** @param {any} playlist @returns {Item[]} */
export const rateItems = playlist => CHOICES.rate.map(value => {
  const t = fpsText(/** @type {any} */ (rateFor(value, playlist.frameRate)));
  return { value, label: value === 'same' ? '編集と同じ（' + t + '）' : t };
});
/** @param {boolean|null} hevc H.265 が使えるか（まだ分からなければ null） @returns {Item[]} */
export const codecItems = hevc => [{ value: 'avc', label: 'H.264' }, { value: 'hevc', label: 'H.265（実験的）' + (hevc ? '' : hevc === null ? '・調べています' : '・この端末では使えません'), disabled: !hevc }];

/** 覚えたもの → この編集・この端末で使うもの。 @param {Choice} wanted @param {any} playlist @param {boolean|null} hevc @returns {{choice: Choice, dropped: string[]}} dropped: 替えたものの名前 */
export function usableChoice(wanted, playlist, hevc) {
  const choice = { ...wanted }, dropped = [];
  if (!sizeFor(choice.size, playlist)) { dropped.push('解像度 ' + SIZE_NAMES[choice.size]); choice.size = 'same'; }
  if (choice.codec === 'hevc' && hevc === false) { dropped.push('H.265'); choice.codec = 'avc'; }
  return { choice, dropped };
}
/** コマの速さの短い説明。 @param {Choice} c @param {{num: number, den: number}} edit */
export function rateNote(c, edit) {
  const r = /** @type {any} */ (rateFor(c.rate, edit)), out = BigInt(r.num) * BigInt(edit.den), now = BigInt(edit.num) * BigInt(r.den);
  if (out > now) return '編集より速くしても、動きは滑らかになりません（同じフレームをくり返して入れます）。';
  return c.rate !== 'same' && out < now ? '編集のフレームを間引きます。動きが少しぎくしゃくすることがあります。' : '';
}
/** 折りたたみの中で、初めの値と違うもの（閉じていても分かるように、見込みの文の後ろに足す）。 @param {Choice} c */
export function detailText(c) {
  const d = DEFAULT_CHOICE, out = [];
  if (c.codec !== d.codec) out.push('H.265');
  if (c.container !== d.container) out.push('MOV');
  if (c.channels !== d.channels) out.push('モノラル');
  if (c.sampleRate !== d.sampleRate) out.push('44.1 kHz');
  if (c.audioBitrate !== d.audioBitrate) out.push('音 ' + c.audioBitrate / 1000 + ' kbps');
  return out.map(t => '・' + t).join('');
}

/**
 * @param {{box: any, after: any, getStorage: () => any, canUseHevc: () => Promise<boolean>, onChange: () => void}} o
 *   box: #exportPlan。after: この要素の後ろに作る。onChange: 選び直した・H.265 が使えるか分かった
 */
export function createExportOptions(o) {
  const doc = o.box.ownerDocument, memory = createChoiceMemory(o.getStorage);
  let wanted = memory.load();
  /** @type {boolean|null} */ let hevc = null;
  let asked = false;
  /** @type {any} */ let playlist = null;

  const make = (/** @type {string} */ tag, /** @type {string} */ cls, /** @type {string} */ text = '') => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  /** @type {Record<string, any>} */ const selects = {};
  /** 選ぶ欄 1 つ。 @param {string} key @param {string} id @param {string} label */
  function field(key, id, label) {
    const l = make('label', 'toggle'), s = make('select', 'btn');
    s.id = id; l.append(make('span', '', label), s); selects[key] = s;
    s.addEventListener('change', () => {
      const v = /** @type {any} */ (CHOICES)[key].find((/** @type {any} */ x) => String(x) === s.value);
      if (v === undefined) return;
      wanted = /** @type {any} */ ({ ...wanted, [key]: v });
      memory.save(wanted);
      o.onChange();
    });
    return l;
  }
  const main = make('div', 'row'), more = make('details', ''), rest = make('div', 'row'), note = make('p', 'muted'), changed = make('p', 'warn'), reason = make('p', 'warn'), last = make('div', 'row'), reset = make('button', 'btn', '標準に戻す');
  main.append(field('size', 'exportSize', '解像度'), field('rate', 'exportRate', 'フレームレート'), field('quality', 'exportQuality', '動画品質'));
  rest.append(field('codec', 'exportCodec', '映像の形式'), field('container', 'exportContainer', 'ファイルの形'), field('channels', 'exportChannels', '音'), field('sampleRate', 'exportSampleRate', '音のサンプルレート'), field('audioBitrate', 'exportAudioBitrate', '音のビットレート'));
  more.id = 'exportMore'; more.append(make('summary', 'btn', 'くわしい設定'), rest);
  note.id = 'exportRateNote'; changed.id = 'exportChangedNote'; reason.id = 'exportReason'; reason.setAttribute('role', 'status');
  reset.id = 'exportResetBtn'; reset.type = 'button'; last.append(reset);
  reset.addEventListener('click', () => { wanted = { ...DEFAULT_CHOICE }; memory.clear(); o.onChange(); });
  o.after.after(main, note, more, last, changed, reason);

  /** 中身が変わったときだけ作り直す（開いている選ぶ欄を閉じない）。 @param {string} key @param {Item[]} items @param {string} value */
  function fill(key, items, value) {
    const s = selects[key], mark = JSON.stringify(items);
    if (s.dataset.items !== mark) { s.dataset.items = mark; s.replaceChildren(...items.map(i => { const e = make('option', '', i.label); e.value = i.value; e.disabled = !!i.disabled; return e; })); }
    if (s.value !== value) s.value = value;
  }
  const show = (/** @type {any} */ e, /** @type {string} */ text) => { e.hidden = !text; if (e.textContent !== text) e.textContent = text; };

  return {
    /** 始める前の表示を開いた。 @param {any} p 再生リスト */
    open(p) {
      playlist = p;
      if (asked) return;
      asked = true;
      o.canUseHevc().then(v => { hevc = v === true; }, () => { hevc = false; }).then(o.onChange);
    },
    /** いま使う設定。 */
    choice: () => usableChoice(wanted, playlist, hevc).choice,
    /** H.265 を選んであって、使えるかをまだ調べている（決まるまで始めない）。 */
    waiting: () => wanted.codec === 'hevc' && hevc === null,
    /** @param {string} why 始められない理由の文（無ければ空） */
    draw(why) {
      const { choice: c, dropped } = usableChoice(wanted, playlist, hevc);
      fill('size', sizeItems(playlist), c.size); fill('rate', rateItems(playlist), c.rate);
      fill('quality', [{ value: 'light', label: '軽い' }, { value: 'standard', label: '標準' }, { value: 'high', label: '高い' }], c.quality);
      fill('codec', codecItems(hevc), c.codec); fill('container', [{ value: 'mp4', label: 'MP4' }, { value: 'mov', label: 'MOV' }], c.container);
      fill('channels', [{ value: '2', label: 'ステレオ' }, { value: '1', label: 'モノラル' }], String(c.channels));
      fill('sampleRate', [{ value: '48000', label: '48 kHz' }, { value: '44100', label: '44.1 kHz' }], String(c.sampleRate));
      fill('audioBitrate', CHOICES.audioBitrate.map(b => ({ value: String(b), label: b / 1000 + ' kbps' + (b === DEFAULT_CHOICE.audioBitrate ? '（使えなければ 128）' : '') })), String(c.audioBitrate));
      show(note, rateNote(c, playlist.frameRate));
      show(changed, dropped.length ? '前に選んだ「' + dropped.join('・') + '」は、この編集かこの端末では選べないため、標準の設定にしています。' : '');
      show(reason, why);
      reset.disabled = JSON.stringify(wanted) === JSON.stringify(DEFAULT_CHOICE);
    }
  };
}
