// キャラと声の対応、台本の一括、クレジット、編集データ（v1.4）の声の形との変換。
import { FATAL_KINDS, VoicevoxError } from './errors.js';
import { normalizeParams, synthesizeLine } from './query.js';

/** @typedef {{speakerName: string, speakerUuid: string, styleId: number, styleName: string}} Voice client.connect() の voices の 1 つ */
/** @typedef {{name: string, styleId: number, params?: import('./query.js').Params, expressions?: Record<string, number>}} Character expressions: 表情の名前 → 声の番号 */

/**
 * 台本の行に声を割り当てる。
 * - 名前が一致するキャラ → 表情の対応、無ければ、そのキャラの話者の同じ名前のスタイル、それも無ければキャラの声
 * - キャラが無く、名前が VOICEVOX の話者の名前 → 同じ名前のスタイル、無ければ最初のスタイル
 * 表情が声に結び付かなかった行は expressionMatched: false（声は作れる）。
 * @param {ReturnType<typeof import('./script.js').parseScript>['entries']} entries
 * @param {{voices: readonly Voice[], characters?: readonly Character[]}} o
 */
export function resolveScript(entries, o) {
  const items = [], errors = [];
  for (const e of entries) {
    const character = (o.characters || []).find(c => c.name === e.character);
    const own = character ? o.voices.find(v => v.styleId === character.styleId) : o.voices.find(v => v.speakerName === e.character);
    if (!own) {
      const reason = character ? 'voice-missing' : 'unknown-character';
      errors.push({ lineNumber: e.lineNumber, reason, message: e.lineNumber + ' 行目: ' + (character ? 'このキャラに設定した声が、VOICEVOX にありません。' : 'このキャラの声が決まっていません。') });
      continue;
    }
    let voice = own, matched = !e.expression;
    if (e.expression) {
      const mapped = character?.expressions && Object.hasOwn(character.expressions, e.expression) ? o.voices.find(v => v.styleId === character.expressions?.[e.expression]) : undefined;
      const hit = mapped || o.voices.find(v => v.speakerName === own.speakerName && v.styleName === e.expression);
      if (hit) { voice = hit; matched = true; }
    }
    items.push({ ...e, styleId: voice.styleId, speakerName: voice.speakerName, params: { ...character?.params }, expressionMatched: matched });
  }
  return { items, errors };
}

/**
 * 順に 1 つずつ作る。1 行だけの失敗は次へ進む。つながりの失敗と取りやめは、そこで止める（残りは skipped）。
 * @template {import('./query.js').Request} T
 * @param {any} client @param {readonly T[]} items
 * @param {{signal?: AbortSignal, onProgress?: (done: number, total: number) => void}} [o]
 */
export async function synthesizeBatch(client, items, o = {}) {
  /** @type {({index: number, item: T} & ({status: 'ok', audio: Awaited<ReturnType<typeof synthesizeLine>>}|{status: 'failed', error: VoicevoxError}|{status: 'skipped'}))[]} */
  const results = [];
  /** @type {VoicevoxError|null} */ let stopped = null;
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (!stopped && o.signal?.aborted) stopped = new VoicevoxError('canceled');
    if (stopped) { results.push({ index, item, status: 'skipped' }); continue; }
    try { results.push({ index, item, status: 'ok', audio: await synthesizeLine(client, item, { signal: o.signal }) }); }
    catch (error) {
      if (!(error instanceof VoicevoxError)) throw error;
      results.push({ index, item, status: 'failed', error });
      if (FATAL_KINDS.includes(error.kind)) stopped = error;
    }
    o.onProgress?.(index + 1, items.length);
  }
  return { results, stopped };
}

/**
 * クレジットの文（1 人 1 行「VOICEVOX:話者の名前」）。使った声が無ければ null。
 * 名前はエンジンの話者の名前（利用者が付けたキャラの名前ではない）。声ごとの利用規約の書き方は、利用者が確かめる。
 * @param {readonly Voice[]} voices @param {readonly number[]} styleIds 使った声の番号
 */
export function creditText(voices, styleIds) {
  const names = styleIds.map(id => {
    const v = voices.find(x => x.styleId === id);
    if (!v) throw new VoicevoxError('invalid-input', { message: 'クレジットに入れる声が、VOICEVOX の一覧にありません。' });
    return v.speakerName;
  });
  return names.length ? [...new Set(names)].map(n => 'VOICEVOX:' + n).join('\n') : null;
}

/**
 * 編集データ v1.4 の声の組の `voice` にする。
 * v1.4 に入れる項目が無いので、余韻（params.tail）とアクセントの調整は入らない（unsaved に名前を返す）。
 * @param {import('./query.js').Request & {expression?: string}} r
 */
export function toVoiceRecord(r) {
  const p = normalizeParams(r.params), reading = String(r.reading ?? '').trim();
  const voice = {
    version: 1, engine: 'voicevox', speaker: String(r.styleId), line: r.line.trim(), ...(reading ? { reading } : {}),
    speed: p.speed, pitch: p.pitch, intonation: p.intonation, volume: p.volume, ...(r.expression ? { expression: r.expression } : {})
  };
  const unsaved = [];
  if (p.tail !== normalizeParams().tail) unsaved.push('tail');
  if (r.accents?.length) unsaved.push('accents');
  return { voice, unsaved };
}

/** 保存した `voice` から、作り直すための指定に戻す。VOICEVOX の声でなければ null。 @param {any} voice */
export function fromVoiceRecord(voice) {
  if (voice?.version !== 1 || voice.engine !== 'voicevox' || !/^\d+$/.test(voice.speaker)) return null;
  const params = /** @type {Record<string, number>} */ ({});
  for (const k of ['speed', 'pitch', 'intonation', 'volume']) if (k in voice) params[k] = voice[k];
  return { styleId: Number(voice.speaker), line: voice.line, ...(voice.reading ? { reading: voice.reading } : {}), params, ...(voice.expression ? { expression: voice.expression } : {}) };
}
