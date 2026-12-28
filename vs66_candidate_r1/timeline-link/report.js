// 確認ページの記録（JSON）を組み立てる。VS-01c の buildReport に、タイムライン側の版と集計を足す。
// 動画の中身・ファイル名・パス・URL・指紋は入れない。

import { buildReport } from '../preview/index.js';
import { TIMELINE_LINK_VERSION } from './version.js';
import { TIMELINE_API_VERSION, TIMELINE_HTML_SHA256 } from './timeline-copy.js';

export const TIMELINE_RECORD_FORMAT = 'vs01d-timeline-preview-check/1';

/**
 * @param {{
 *   device: string|null,
 *   browser: Record<string, unknown>,
 *   media: Record<string, unknown>|null,
 *   log: Parameters<typeof buildReport>[0]['log'],
 *   linkStats: unknown,
 *   timelineApiVersion?: string|null,
 *   resources?: Record<string, number>,
 *   linkResources?: Record<string, number>|null,
 *   createdAt?: string
 * }} input
 */
export function buildTimelineReport(input) {
  const base = buildReport({ device: input.device, browser: /** @type {any} */ (input.browser), media: input.media, log: input.log, resources: input.resources, createdAt: input.createdAt });
  return {
    ...base,
    format: TIMELINE_RECORD_FORMAT,
    versions: {
      ...base.versions,
      timelineLink: TIMELINE_LINK_VERSION,
      timelineApi: input.timelineApiVersion ?? null,
      timelineApiExpected: TIMELINE_API_VERSION,
      timelineHtmlSha256: TIMELINE_HTML_SHA256
    },
    timelineHtmlSha256Note: 'app/timeline/timeline_only.html の SHA-256（コードに控えた値。テストでファイルの実物と一致を確認している）',
    link: input.linkStats,
    linkResources: input.linkResources || null
  };
}
