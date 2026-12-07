// Google Picker: the person selects the file, which grants this app access to just that file (drive.file).
// The selected file ID stays in memory and is never displayed, stored or reported.
//
// Every path ends the returned Promise: picked, cancelled, invalid result, timeout, abort (reset)
// or a thrown error. Unexpected callbacks (e.g. "loaded") are ignored but bounded by the timeout.
import { loadScript } from './drive-auth.js';
const GAPI_SRC = 'https://apis.google.com/js/api.js';

/** Pure helper (unit-tested). `P` holds google.picker constants. */
export function extractPickedFile(data, P) {
  if (!data) return { status: 'none' };
  const action = data[P.Response.ACTION];
  if (action === P.Action.CANCEL) return { status: 'cancelled' };
  if (action === P.Action.PICKED) {
    const doc = (data[P.Response.DOCUMENTS] ?? [])[0];
    const fileId = doc?.[P.Document.ID];
    if (typeof fileId !== 'string' || fileId.length === 0) return { status: 'invalid' };
    return { status: 'picked', fileId, mimeType: doc[P.Document.MIME_TYPE] ?? null };
  }
  if (P.Action.LOADED !== undefined && action === P.Action.LOADED) return { status: 'loaded' };
  return { status: 'none' };
}

/** Load the Picker library ahead of time (async work happens here, not at pick time). */
export async function preparePicker({ timeoutMs = 15000, g = globalThis, loadScriptFn = loadScript } = {}) {
  await loadScriptFn(GAPI_SRC);
  if (!g.gapi?.load) throw new Error('gapi is not available');
  let timer;
  const guard = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('picker library timeout')), timeoutMs); });
  try {
    await Promise.race([
      new Promise((resolve, reject) => {
        g.gapi.load('picker', { callback: resolve, onerror: () => reject(new Error('picker library load failed')), timeout: timeoutMs, ontimeout: () => reject(new Error('picker library timeout')) });
      }),
      guard,
    ]);
  } finally { clearTimeout(timer); }
  if (!g.google?.picker) throw new Error('google.picker is not available');
}

/**
 * Open the Picker. Resolves { status:'picked', fileId, mimeType } or { status:'cancelled' }.
 * Rejects on timeout, abort, an unusable result, or a Picker error.
 */
export function pickFile({ accessToken, apiKey, appId, mimeTypes = 'video/mp4', timeoutMs = 180000, signal = null, g = globalThis } = {}) {
  return new Promise((resolve, reject) => {
    if (!accessToken || !apiKey || !appId) { reject(new Error('access token, API key and app ID are required')); return; }
    const gp = g.google?.picker;
    if (!gp) { reject(new Error('Picker is not prepared')); return; }
    if (signal?.aborted) { reject(new Error('picker aborted')); return; }

    let done = false; let picker = null; let timer = null;
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      try { picker?.dispose?.(); } catch { /* ignore */ }
      fn(value);
    };
    const onAbort = () => finish(reject, new Error('picker aborted'));
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => finish(reject, new Error('picker timeout')), timeoutMs);

    try {
      const view = new gp.DocsView(gp.ViewId.DOCS).setMimeTypes(mimeTypes).setIncludeFolders(false);
      picker = new gp.PickerBuilder()
        .addView(view)
        .setOAuthToken(accessToken)
        .setDeveloperKey(apiKey)
        .setAppId(appId)
        .setCallback((data) => {
          const r = extractPickedFile(data, gp);
          if (r.status === 'picked' || r.status === 'cancelled') finish(resolve, r);
          else if (r.status === 'invalid') finish(reject, new Error('Picker returned no usable file'));
          // 'loaded' / 'none': ignored; the timeout bounds the wait
        })
        .build();
      picker.setVisible(true);
    } catch (e) { finish(reject, e); }
  });
}
