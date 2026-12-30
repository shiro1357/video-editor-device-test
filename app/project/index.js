// 編集データ（Project Model v1）部品の入口。呼び出し側はここから import する。
export { ProjectError, PROJECT_ERROR_CODES } from './errors.js';
export { createSingleClipProject, uniformFrameRateFromIndex } from './create-project.js';
export { validateProject, canonicalFingerprintKey } from './validate-project.js';
export { colorInterpretationFromIndex, classifyUnknownColor } from './color-interpretation.js';
export { opaqueRefProblem } from './opaque-ref.js';
export { deepFreeze } from './deep-freeze.js';
export { SPEEDS, speedOf, speedValue, isPlayableSpeed, isSpeedChanged, timelineLengthFor, sourceLengthFor, maxTimelineLength, sourceUsAt, playSourceUsAt, timelineUsAtSource, contentUsAt, trimRanges } from './speed.js';
// 番号 2（v1.1: 文字・BGM・画像・複数トラック）。validateProject は番号 1 だけのまま。編集の命令と履歴は app/edit-core/index.js から使う。
export { validateProjectV2, validateProjectV3, validateProjectV4, FOLLOW_MODES, FONT_IDS, TEXT_ALIGNS, TEXT_LIMITS } from './validate-project-v2.js';
// 番号 5（v1.4: これからの機能の値の入れ物）。番号 1〜5 を見分ける validateAnyProject もここ。
export { validateProjectV5, TYPE_NAME } from './validate-project-v5.js';
// 番号 6（v1.5: ペンの形・マスクの動き・音の加工・逆再生の入れ物）。番号 1〜6 を見分ける validateAnyProject もここ。
export { validateProjectV6 } from './validate-project-v6.js';
// 番号 7（v1.7: 段の番号）。
export { validateProjectV7 } from './validate-project-v7.js';
// 番号 8（v1.8: 速度カーブ）。
export { validateProjectV8 } from './validate-project-v8.js';
// 番号 9（v1.9: 見た目の効果）。
export { validateProjectV9 } from './validate-project-v9.js';
export { MOVING_EFFECTS, PICTURE_EFFECTS, effectsProblems, usesEffects } from './effects-v9.js';
// 番号 10（v1.10: 文字の字間・影）
export { validateProjectV10 } from './validate-project-v10.js';
// 番号 11（v1.11: 動きが終わったあと・フロート・ポップ）。
export { validateProjectV11 } from './validate-project-v11.js';
export { KEYFRAME_LOOPS, canLoop } from './keyframe-loop.js';
export { TEXT_DETAIL_KEYS, TEXT_DETAIL_RANGES } from './text-details.js';
// 番号 12（v1.12: ノイズリダクション）。番号 1〜12 を見分ける validateAnyProject もここ。
export { validateProjectV12 } from './validate-project-v12.js';
export { validateProjectV13 } from './validate-project-v13.js';
export { validateProjectV14 } from './validate-project-v14.js';
export { validateProjectV15 } from './validate-project-v15.js';
// 番号 16（v1.16: コンパウンド）。番号 1〜16 を見分ける validateAnyProject もここ。
export { validateProjectV16, validateAnyProject } from './validate-project-v16.js';
export { compoundsOf, usesCompounds } from './compound.js';
export { usesSkin } from './skin.js';
export { fillOf, isBackgroundColor, usesBackgroundColor } from './background.js';
export { noiseProblems, noiseReductionOf, sameNoise } from './noise-reduction.js';
export { CURVE_LIMITS, curveCut, curveLength, curvePercent, curveProblem, curveSource, curveTime } from './speed-curve.js';
export { LANE_LIMIT, laneMap, laneTracks, usesLanes } from './lanes.js';
export { MASK_KEYFRAME_PROPERTIES, PEN_SHAPE, PEN_POINT_LIMITS, AUDIO_EFFECTS, AUDIO_EFFECT_LIMIT, usesV6 } from './v6.js';
export { BLEND_MODES, AUDIO_CHANNELS, FRAME_FITS, BACKGROUNDS, COLOR_KEYS, KEYFRAME_PROPERTIES, USER_FONT_PREFIX, SPEED_LIMITS, usesV5, undrawableFeatures, userFontOf, sampleKeyframes } from './v5.js';
export { TEXT_RANGES } from './text-rules.js';
export { migrateProjectToV2, MIGRATION_ERROR_CODES } from './migrate-to-v2.js';
export { fitFades, fitSceneFades, ORIGINAL_AUDIO_TRACK_ID } from './linked-audio.js';
export { mainDurationUs } from './follow-main.js';
export { createEditV2, OVERLAY_LIMIT, overlayClips, SCENE_FADE_US, DEFAULT_TEXT_STYLE, EDIT_ERROR_CODES_V2 } from './edit-v2.js';
export { EDIT_ERROR_CODES_V5, SILENCE_RANGE_LIMIT } from './edit-v5.js';
export { coverAtRisk } from './edit-replace.js';
export { CROSSFADE_US, openClips, closeClips } from './crossfade.js';
export { createHistoryFactory } from './edit-history-v2.js';
export { effectsTooHeavy, reverseTooLong, REVERSE_MAX_US } from './media-limits.js';
