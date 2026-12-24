// 映像プレビュー（VS-01c）部品の入口。呼び出し側はここから import する。
export { PREVIEW_VERSION } from './version.js';
export * as PREVIEW_TIMING from './constants.js';
export { createPreviewHost } from './host.js';
export { createPreviewController } from './controller.js';
export { prepareSource, FIXED_DISPLAY_NAME } from './load-source.js';
export { createFrameTimeline, classifyMatch, toleranceForFrame, secondsToUs } from './frame-timeline.js';
export { createResourceTracker } from './resources.js';
export { runFixedCheck, FIXED_CHECK_FRAMES } from './fixed-check.js';
export { createRecordLog, buildReport, seekEntry, RECORD_FORMAT } from './record.js';
export { refusalMessage, diagnosticLabel } from './messages.js';
export { stepTargetFrame } from './step-target.js';
export { createSliderGuard } from './slider-guard.js';
export { startJsonDownload } from './save-json.js';
export { canAssignColor, applyColorAssignment, isValidAssignment, COLOR_OVERRIDE_NOTE } from './color-assignment.js';
