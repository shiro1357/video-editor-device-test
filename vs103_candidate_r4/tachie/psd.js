// PSD（Photoshop の形式）のレイヤーを読む（自前）。仕様と、読む範囲の決め方は PSD-NOTES.md。
// - 読むのは、版 1・RGB・8 ビット、画素は無圧縮と PackBits だけ。数は big endian。
// - 最初は、レイヤーの記録（名前・フォルダー・位置・見える/隠す・不透明度）だけを読む。画素は、使うレイヤーだけを readPsdLayer で解読する。
// - 同じ見え方にできないレイヤーは使わず、理由を付けて skipped に入れる（黙って違う絵にしない）。
import { TachieError } from './errors.js';
import { MAX_NAME_BYTES, MAX_PARTS, MAX_PART_SIDE, MAX_PSD_BYTES, MAX_PSD_LAYERS } from './limits.js';

/**
 * @typedef {'MASK'|'CLIPPED'|'BLEND'|'ADJUSTMENT'|'EFFECT'|'TEXT'|'SMART'|'FOLDER_OPACITY'|'EMPTY'|'COMPRESSION'|'TOO_LARGE'|'BROKEN'} PsdReason
 * @typedef {{file: Blob, opacity: number, channels: Record<'r'|'g'|'b'|'a', {at: number, length: number}|null>}} PsdSource a が null なら不透明
 * @typedef {{name: string, width: number, height: number, x: number, y: number, visible: boolean, psd: PsdSource}} PsdPart x・y は、絵全体の左上からの画素
 * @typedef {{name: string, reason: PsdReason, inFolder: boolean, visible: boolean}} PsdSkipped inFolder: 理由は、入っているフォルダーのほうにある
 * @typedef {{parts: Map<string, PsdPart>, skipped: PsdSkipped[], canvas: {width: number, height: number}, profile: boolean}} PsdPack parts は下から順。profile: sRGB でない色の決まりが付いている（色が少し違うことがある）
 */

const broken = (/** @type {string} */ why) => new TachieError('PSD_BROKEN', 'PSD が壊れている: ' + why);
const unsupported = (/** @type {string} */ why) => new TachieError('PSD_UNSUPPORTED', '扱えない形の PSD: ' + why);
/** 1 つのレイヤーの追加情報の数の上限。ふつうは 10〜20。 */
const MAX_BLOCKS = 200;
const CHUNK = 256 * 1024;

/** 先頭が PSD・PSB か。 @param {Blob} file */
export async function isPsd(file) {
  const b = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return b.length === 4 && String.fromCharCode(...b) === '8BPS';
}

/** 前から少しずつ読む係。end を超えて読もうとしたら、壊れているとして止める。 @param {Blob} file */
function reader(file) {
  let base = 0, buffer = new Uint8Array(0), view = new DataView(buffer.buffer);
  const r = {
    at: 0, end: file.size,
    /** n バイトを取り出す（写しではない。次に読むまでに使い終える）。 @param {number} n */
    async bytes(n) {
      if (n < 0 || r.at + n > r.end) throw broken('長さが足りない');
      if (r.at < base || r.at + n > base + buffer.length) {
        base = r.at;
        buffer = new Uint8Array(await file.slice(base, Math.min(file.size, base + Math.max(n, CHUNK))).arrayBuffer());
        view = new DataView(buffer.buffer);
        if (buffer.length < n) throw broken('長さが足りない');
      }
      const from = r.at - base;
      r.at += n;
      return buffer.subarray(from, from + n);
    },
    async u8() { return (await r.bytes(1))[0]; },
    async u16() { await r.bytes(2); return view.getUint16(r.at - 2 - base); },
    async i16() { await r.bytes(2); return view.getInt16(r.at - 2 - base); },
    async u32() { await r.bytes(4); return view.getUint32(r.at - 4 - base); },
    async i32() { await r.bytes(4); return view.getInt32(r.at - 4 - base); },
    async text(/** @type {number} */ n) { return String.fromCharCode(...await r.bytes(n)); },
    /** 長さの付いた区切りの終わりの位置。 */
    async section() { const n = await r.u32(), end = r.at + n; if (end > r.end) throw broken('区切りの長さ'); return end; }
  };
  return r;
}
/** @typedef {ReturnType<typeof reader>} Reader */

const ADJUSTMENTS = new Set(['SoCo', 'GdFl', 'PtFl', 'brit', 'levl', 'curv', 'expA', 'vibA', 'hue ', 'hue2', 'blnc', 'blwh', 'phfl', 'mixr', 'clrL', 'nvrt', 'post', 'thrs', 'grdm', 'selc']);
const SMART = new Set(['SoLd', 'SoLE', 'PlLd', 'plLd']);
const EFFECTS = new Set(['lfx2', 'lfxs', 'lmfx']);
/** 中身も読む追加情報の、読む大きさの上限（効果は大きいことがある）。 */
const MAX_EFFECT_BYTES = 4 * 1024 * 1024;

/** バイト列に、文字の並びがあるか。 @param {Uint8Array} b @param {string} s */
function includes(b, s) {
  outer: for (let i = b.indexOf(s.charCodeAt(0)); i >= 0 && i + s.length <= b.length; i = b.indexOf(s.charCodeAt(0), i + 1)) {
    for (let k = 1; k < s.length; k++) if (b[i + k] !== s.charCodeAt(k)) continue outer;
    return true;
  }
  return false;
}
/** 効果が 1 つも働いていないと言い切れるか（全体が切、または、どの効果も切）。言い切れなければ、働いているとみなす。 @param {Uint8Array} b */
const effectsOff = b => includes(b, 'masterFXSwitchbool\0') || (includes(b, 'enabbool\0') && !includes(b, 'enabbool\x01'));

/** 名前の文字コード（luni が無いとき）: Shift_JIS は日本語の Windows、UTF-8 は一部のソフト。 @param {Uint8Array} raw */
function oldName(raw) {
  for (const enc of ['utf-8', 'shift_jis']) try { return new TextDecoder(enc, { fatal: true }).decode(raw); } catch (_) { /* 次を試す */ }
  return '';
}

/**
 * レイヤー 1 つの記録。
 * @param {Reader} r
 */
async function readRecord(r) {
  const top = await r.i32(), left = await r.i32(), bottom = await r.i32(), right = await r.i32(), count = await r.u16();
  if (count > 56) throw broken('チャンネルの数');
  if (bottom < top || right < left) throw broken('レイヤーの四角');
  /** @type {{id: number, length: number}[]} */ const channels = [];
  for (let i = 0; i < count; i++) channels.push({ id: await r.i16(), length: await r.u32() });
  if (await r.text(4) !== '8BIM') throw broken('レイヤーの記録');
  const blend = await r.text(4), opacity = await r.u8(), clipped = await r.u8() !== 0, flags = await r.u8();
  await r.u8();
  const layer = {
    // 旗の 2 番目のビットは、立っていると「隠す」（仕様の文には向きが書かれていない）
    x: left, y: top, width: right - left, height: bottom - top, channels, blend, opacity: opacity / 255, clipped, visible: !(flags & 2),
    name: '', /** 0: ふつう、1・2: フォルダー、3: フォルダーの中身の終わり（いちばん下） */ kind: 0, reason: /** @type {PsdReason|null} */ (null), folderBlend: ''
  };
  const why = (/** @type {PsdReason} */ x) => { layer.reason ??= x; };
  const end = await r.section(), outer = r.end;
  r.end = end;
  const maskEnd = await r.section();
  // マスク: 四角 16、外の色 1、旗 1（2 番目のビットは「切」）。大きさ 0 なら無い
  if (maskEnd - r.at >= 18) { await r.bytes(17); if (!(await r.u8() & 2)) why('MASK'); }
  r.at = maskEnd;
  const rangesEnd = await r.section();
  // 「混ぜる範囲」: 灰と RGB の、自分と下（4 バイトずつ）。はじめの値は 0,0,255,255（全部 0 は、書いていないとみなす）
  for (let i = 0; i < 8 && rangesEnd - r.at >= 4; i++) { const v = await r.u32(); if (v !== 0x0000ffff && v !== 0) why('BLEND'); }
  r.at = rangesEnd;
  const nameLength = await r.u8();
  layer.name = oldName(await r.bytes(nameLength));
  r.at = Math.min(end, r.at + (3 - nameLength % 4));
  let blocks = 0;
  while (end - r.at >= 12) {
    if (++blocks > MAX_BLOCKS) throw broken('追加情報の数');
    const sign = await r.text(4);
    if (sign !== '8BIM' && sign !== '8B64') throw broken('追加情報の区切り');
    const key = await r.text(4), next = await r.section(), size = next - r.at;
    if (key === 'luni' && size >= 4) {
      const n = await r.u32();
      if (n * 2 > size - 4) throw broken('名前の長さ');
      layer.name = new TextDecoder('utf-16be').decode(await r.bytes(Math.min(n, 1000) * 2));
    } else if ((key === 'lsct' || key === 'lsdk') && size >= 4) {
      layer.kind = await r.u32();
      if (size >= 12) { await r.bytes(4); layer.folderBlend = await r.text(4); }
    } else if (key === 'iOpa' && size >= 1) layer.opacity *= await r.u8() / 255; // 「塗り」の不透明度
    else if (key === 'knko' && size >= 1) { if (await r.u8()) why('BLEND'); }
    else if (key === 'brst') { if (size) why('BLEND'); }
    else if (key === 'vmsk' || key === 'vsms') {
      // 版 4、旗 4（3 番目のビットは「切」）
      if (size < 8) why('MASK'); else { await r.u32(); if (!(await r.u32() & 4)) why('MASK'); }
    } else if (ADJUSTMENTS.has(key)) why('ADJUSTMENT');
    else if (key === 'TySh' || key === 'tySh') why('TEXT');
    else if (SMART.has(key)) why('SMART');
    else if (EFFECTS.has(key)) { if (size > MAX_EFFECT_BYTES || !effectsOff(await r.bytes(size))) why('EFFECT'); }
    r.at = next;
    // 長さは偶数にそろえる決まりだが、4 の倍数まで詰め物をするソフトもある
    for (let i = 0; i < 3 && end - r.at >= 1; i++) { if (await r.u8() !== 0) { r.at--; break; } }
  }
  r.at = end; r.end = outer;
  return layer;
}
/** @typedef {Awaited<ReturnType<typeof readRecord>>} Layer */

const clean = (/** @type {string} */ n) => n.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\//g, '／').normalize('NFC').trim() || '名前なし';
/** 対応表の名前は 300 字まで。長い名前は、後ろ（レイヤーの名前のほう）を残す。 @param {string} n */
const short = n => (n.length > MAX_NAME_BYTES - 20 ? '…' + n.slice(-(MAX_NAME_BYTES - 21)).replace(/^[\udc00-\udfff]/, '') : n);

/**
 * 画素を除いて、レイヤーの一覧を読む。
 * @param {Blob} file @returns {Promise<PsdPack>}
 */
export async function readPsdPack(file) {
  if (file.size > MAX_PSD_BYTES) throw new TachieError('PSD_TOO_LARGE', 'PSD が大きすぎる');
  const r = reader(file);
  if (await r.text(4) !== '8BPS') throw broken('先頭');
  const version = await r.u16();
  if (version !== 1) throw unsupported(version === 2 ? 'PSB' : '版 ' + version);
  await r.bytes(6); await r.u16();
  const height = await r.u32(), width = await r.u32(), depth = await r.u16(), mode = await r.u16();
  if (depth !== 8) throw unsupported(depth + ' ビット');
  if (mode !== 3) throw unsupported('RGB ではない');
  if (!width || !height) throw broken('絵の大きさ');
  if (width > MAX_PART_SIDE || height > MAX_PART_SIDE) throw new TachieError('PSD_TOO_WIDE', '絵の縦か横が大きすぎる', { width, height });
  r.at = await r.section();
  const resourcesEnd = await r.section(), profile = await foreignProfile(r, resourcesEnd);
  r.at = resourcesEnd;
  const sectionEnd = await r.section();
  if (sectionEnd - r.at < 4) throw new TachieError('PSD_NO_LAYERS', 'レイヤーが無い');
  const infoEnd = await r.section();
  if (infoEnd > sectionEnd) throw broken('レイヤーの区切り');
  if (infoEnd - r.at < 2) throw new TachieError('PSD_NO_LAYERS', 'レイヤーが無い');
  r.end = sectionEnd;
  const count = Math.abs(await r.i16()); // 負の数は、合成済みの絵の透明度の印
  if (!count) throw new TachieError('PSD_NO_LAYERS', 'レイヤーが無い');
  if (count > MAX_PSD_LAYERS) throw new TachieError('PSD_TOO_MANY', 'レイヤーが多すぎる');
  /** @type {Layer[]} */ const layers = [];
  for (let i = 0; i < count; i++) layers.push(await readRecord(r));
  // 画素は、記録と同じ順に続く
  let at = r.at;
  const places = layers.map(l => l.channels.map(c => { const p = { id: c.id, at, length: c.length }; at += c.length; return p; }));
  if (at > sectionEnd) throw broken('画素の長さ');

  /** @type {[string, PsdPart][]} */ const parts = [];
  /** @type {PsdSkipped[]} */ const skipped = [];
  /** @type {{path: string, visible: boolean, reason: PsdReason|null}[]} */ const folders = [];
  // 上から見る（フォルダーの記録は中身の上、中身の終わりの印は下にある）
  for (let i = count - 1; i >= 0; i--) {
    const l = layers[i], parent = folders.at(-1);
    if (l.kind === 3) { folders.pop(); continue; }
    const name = (parent ? parent.path : '') + clean(l.name), visible = l.visible && (parent ? parent.visible : true);
    if (l.kind === 1 || l.kind === 2) {
      // 中が「通常」のレイヤーだけで、不透明なら、「通過」も「通常」も同じ絵になる
      const blend = l.folderBlend || l.blend;
      const reason = parent?.reason || l.reason || (l.clipped ? 'CLIPPED' : blend !== 'pass' && blend !== 'norm' ? 'BLEND' : l.opacity < 1 ? 'FOLDER_OPACITY' : null);
      // 何段あっても、持つ名前は長くしない
      folders.push({ path: short(name) + '/', visible, reason });
      continue;
    }
    const channel = (/** @type {number} */ id) => { const c = places[i].find(p => p.id === id); return c ? { at: c.at, length: c.length } : null; };
    const channels = { r: channel(0), g: channel(1), b: channel(2), a: channel(-1) };
    const own = l.reason || (l.clipped ? 'CLIPPED' : l.blend !== 'norm' ? 'BLEND' : !l.width || !l.height ? 'EMPTY'
      : l.width > MAX_PART_SIDE || l.height > MAX_PART_SIDE ? 'TOO_LARGE' : !channels.r || !channels.g || !channels.b ? 'BROKEN' : await compression(file, channels));
    const reason = own || parent?.reason;
    if (reason) skipped.push({ name: short(name), reason, inFolder: !own, visible });
    else parts.push([short(name), { name: '', width: l.width, height: l.height, x: l.x, y: l.y, visible, psd: { file, opacity: l.opacity, channels } }]);
  }
  if (parts.length > MAX_PARTS) throw new TachieError('PACK_TOO_MANY', 'レイヤーが多すぎる');
  if (!parts.length) throw new TachieError('PACK_EMPTY', '使えるレイヤーが無い', { skipped });
  // 下から順に並べ直し、同じ名前には番号を付ける（同じファイルなら、いつも同じ名前になる）
  /** @type {PsdPack['parts']} */ const named = new Map();
  const taken = new Set(parts.map(p => p[0]));
  /** @type {Map<string, number>} */ const last = new Map();
  for (const [name, part] of parts.reverse()) {
    let unique = name;
    if (named.has(name)) {
      let n = last.get(name) || 1;
      do unique = name + ' (' + ++n + ')'; while (taken.has(unique));
      last.set(name, n); taken.add(unique);
    }
    named.set(unique, { ...part, name: unique });
  }
  return { parts: named, skipped, canvas: { width, height }, profile };
}

/** 扱わない圧縮（ZIP）のチャンネルがあれば、その理由。 @param {Blob} file @param {PsdSource['channels']} channels @returns {Promise<PsdReason|null>} */
async function compression(file, channels) {
  for (const c of Object.values(channels)) {
    if (!c) continue;
    if (c.length < 2) return 'BROKEN';
    const b = new Uint8Array(await file.slice(c.at, c.at + 2).arrayBuffer()), kind = b[0] * 256 + b[1];
    if (kind > 1) return kind > 3 ? 'BROKEN' : 'COMPRESSION';
  }
  return null;
}

/** 画像リソースに、sRGB でない色の決まり（ICC、番号 1039）があるか。読めなければ無いとみなす（絵には使わない所なので、断らない）。 @param {Reader} r @param {number} end */
async function foreignProfile(r, end) {
  for (let i = 0; i < 1000 && end - r.at >= 12; i++) {
    if (await r.text(4) !== '8BIM') return false;
    const id = await r.u16(), nameLength = await r.u8();
    r.at += nameLength + (nameLength % 2 ? 0 : 1);
    if (end - r.at < 4) return false;
    const size = await r.u32(), from = r.at;
    if (from + size > end) return false;
    if (id === 1039) {
      if (size > MAX_EFFECT_BYTES) return true;
      const b = await r.bytes(size);
      return !includes(b, 'sRGB') && !includes(b, '\0s\0R\0G\0B');
    }
    r.at = from + size + size % 2;
  }
  return false;
}

/**
 * 1 つのチャンネルを、RGBA の並びの 1 つ（to）に入れる。
 * @param {Blob} file @param {{at: number, length: number}} c @param {number} width @param {number} height @param {Uint8ClampedArray} out @param {number} to
 */
async function readChannel(file, c, width, height, out, to) {
  const b = new Uint8Array(await file.slice(c.at, c.at + c.length).arrayBuffer());
  if (b.length !== c.length || b.length < 2) throw broken('画素の長さ');
  const kind = b[0] * 256 + b[1], pixels = width * height;
  let p = 2, q = to;
  if (kind === 0) {
    if (b.length < 2 + pixels) throw broken('画素の長さ');
    for (let i = 0; i < pixels; i++, q += 4) out[q] = b[p++];
    return;
  }
  if (kind !== 1) throw unsupported('圧縮の方式 ' + kind);
  p += height * 2;
  if (p > b.length) throw broken('行の長さ');
  for (let y = 0; y < height; y++) {
    const end = p + b[2 + y * 2] * 256 + b[3 + y * 2];
    if (end > b.length) throw broken('行の長さ');
    let left = width;
    while (left > 0) {
      if (p >= end) throw broken('行が短い');
      const n = b[p++];
      if (n === 128) continue;
      const run = n < 128 ? n + 1 : 257 - n;
      if (run > left || p + (n < 128 ? run : 1) > end) throw broken('行が長い');
      if (n < 128) for (let i = 0; i < run; i++, q += 4) out[q] = b[p++];
      else { const v = b[p++]; for (let i = 0; i < run; i++, q += 4) out[q] = v; }
      left -= run;
    }
    p = end;
  }
}

/**
 * 1 つのレイヤーの画素を解読する。不透明度は、透明度に掛けておく。
 * @param {PsdPart} part @returns {Promise<{data: Uint8ClampedArray, width: number, height: number}>} RGBA
 */
export async function readPsdLayer({ width, height, psd }) {
  const data = new Uint8ClampedArray(width * height * 4), { r, g, b, a } = psd.channels;
  if (!r || !g || !b) throw broken('色が足りない');
  await readChannel(psd.file, r, width, height, data, 0);
  await readChannel(psd.file, g, width, height, data, 1);
  await readChannel(psd.file, b, width, height, data, 2);
  if (a) await readChannel(psd.file, a, width, height, data, 3);
  if (!a || psd.opacity < 1) for (let i = 3; i < data.length; i += 4) data[i] = (a ? data[i] : 255) * psd.opacity;
  return { data, width, height };
}
