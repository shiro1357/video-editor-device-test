// 編集データ（Project Model v1）部品の入口。呼び出し側はここから import する。
export { ProjectError, PROJECT_ERROR_CODES } from './errors.js';
export { createSingleClipProject, uniformFrameRateFromIndex } from './create-project.js';
export { validateProject, canonicalFingerprintKey } from './validate-project.js';
export { colorInterpretationFromIndex, classifyUnknownColor } from './color-interpretation.js';
export { opaqueRefProblem } from './opaque-ref.js';
export { deepFreeze } from './deep-freeze.js';
