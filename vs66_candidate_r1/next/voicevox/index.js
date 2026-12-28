// VOICEVOX でセリフから声と字幕を作る部品の入口（VS-62）。画面・編集データの保存には、まだつないでいない。README.md を参照。
export { VoicevoxError, FATAL_KINDS } from './errors.js';
export { createClient, parseAddress, DEFAULT_ADDRESS, TIMEOUT } from './client.js';
export { PARAMS, LIMITS, normalizeParams, spokenText, applyParams, setAccents, accentView, adjustAccents, synthesizeLine } from './query.js';
export { parseScript, SCRIPT_LIMIT } from './script.js';
export { resolveScript, synthesizeBatch, creditText, toVoiceRecord, fromVoiceRecord } from './voices.js';
export { normalizeWord, moraCount, toKatakana } from './dictionary.js';
export { parseWav } from './wav.js';
