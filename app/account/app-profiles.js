// この画面で使うプロフィールの係。scope.js が無い画面（試験など）では null。
import { createProfiles } from './profiles.js';

const scope = /** @type {any} */ (globalThis).accountScope || null;
export const appProfiles = scope ? createProfiles(scope, { newNs: () => 'p-' + crypto.randomUUID() }) : null;
export const accountScope = scope;
