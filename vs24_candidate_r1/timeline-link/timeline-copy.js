// app/timeline/timeline_only.html（timeline/timeline_only.html のバイト同一のコピー）の SHA-256 と、期待する窓口の版。
// 確認ページはブラウザーの中でファイルを読み直さない（connect-src 'none'）ので、ここに控えた値を記録（JSON）に入れる。
// この値がコピーの実物と一致することは、テスト（tests/step-c/timeline-link/static.test.mjs）で確かめる。
// timeline/timeline_only.html を直したら、app/timeline/ のコピーとこの値を一緒に更新する（README の決まり）。
export const TIMELINE_API_VERSION = 'timeline-api/1';
export const TIMELINE_HTML_SHA256 = '0fae72eac16b2a5593323a62e165867c06122cc33b07c44e0082eeadf24b8e1f';
