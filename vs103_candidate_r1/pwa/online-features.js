// 「ネットが無いと使えない機能」の宣言と、オフラインのときに断る小さな仕組み（D-024）。
// ここでは名前だけ登録する（voicevox は中身が無い。cloud-save の中身は編集画面の「Google ドライブ」）。
import { createConnectivity } from './connectivity.js';

export const UNAVAILABLE_OFFLINE_TEXT = 'ネットにつながっていないので使えません';

/** @param {{connectivity: {get: () => string}}} deps */
export function createOnlineFeatures({ connectivity }) {
  /** @type {Map<string, {id: string, label: string}>} */
  const features = new Map();
  return {
    registerOnlineFeature(def) {
      if (!def || typeof def.id !== 'string' || !def.id || typeof def.label !== 'string' || !def.label) throw new TypeError('id と label（文字列）が必要');
      if (features.has(def.id)) throw new Error('同じ id が登録済み: ' + def.id);
      features.set(def.id, Object.freeze({ id: def.id, label: def.label }));
    },
    /** 登録のない id は使えない（推測で許可しない）。 */
    isAvailable(id) { return features.has(id) && connectivity.get() !== 'offline'; },
    /** 使えないときの理由。使えるときは null。 */
    describeUnavailable(id) {
      if (!features.has(id)) return '登録されていない機能です';
      return connectivity.get() === 'offline' ? UNAVAILABLE_OFFLINE_TEXT : null;
    },
    list() { return [...features.values()].map(f => ({ id: f.id, label: f.label, available: this.isAvailable(f.id), reason: this.describeUnavailable(f.id) })); }
  };
}

// アプリ全体で 1 つ使う入口（ブラウザー用）。テストでは createOnlineFeatures に偽の connectivity を渡す。
let sharedConn = null, shared = null;
/** 共有の接続状態（入口ページの表示・購読にも同じものを使う）。 */
export const sharedConnectivity = () => sharedConn || (sharedConn = createConnectivity());
const get = () => shared || (shared = createOnlineFeatures({ connectivity: sharedConnectivity() }));
export const registerOnlineFeature = def => get().registerOnlineFeature(def);
export const isAvailable = id => get().isAvailable(id);
export const describeUnavailable = id => get().describeUnavailable(id);
export const listOnlineFeatures = () => get().list();
