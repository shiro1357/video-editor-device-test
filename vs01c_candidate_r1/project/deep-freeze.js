// 深い freeze（入れ子のオブジェクト・配列もすべて変更できなくする）。

/**
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const k of Object.keys(value)) deepFreeze(/** @type {any} */ (value)[k]);
  return Object.freeze(value);
}
