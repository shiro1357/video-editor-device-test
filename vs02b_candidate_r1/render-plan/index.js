// 再生計画（Render Plan v1）部品の入口。呼び出し側はここから import する。
export { RenderPlanError, RENDER_PLAN_ERROR_CODES } from './errors.js';
export { compileRenderPlan, COMPILER_VERSION } from './compile-render-plan.js';
export { validateRenderPlan } from './validate-render-plan.js';
export { DIAGNOSTIC_TABLE, DIAGNOSTIC_CODES, makeDiagnostic, derivePlanStatus } from './diagnostics.js';
export { sourceCoverage } from './source-coverage.js';
export {
  clipContainsTime, mapProjectTimeToSourceTime, frameIndexToProjectTimeUs, projectTimeUsToFrameIndex,
  findSourceFrameAtProjectTime, findActiveVideoClips
} from './time-mapping.js';
