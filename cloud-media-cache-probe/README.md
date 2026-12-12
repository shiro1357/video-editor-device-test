# Cloud Media Cache Probe M1 — GitHub Pages deployment

## Purpose and scope

This is an independent technical verification tool for the browser video editor project. It is not the editor product and does not replace the formal Step A–G roadmap.

M1 contains only:
- P0: browser environment/capability checks and an offline synthetic stop-logic self-test.
- P1: Google Drive metadata access and three small sequential HTTP Range requests (head, tail, head again).

M1 does not implement cache, decode, scrub, playback, audio, Worker, timeline integration or export. Do not proceed to M2 or Step C based only on a successful mock test.

## P0-only browser validation

Use the standalone [P0 Browser Validation page](../p0_browser_validation.html) first when checking a real browser. It runs the existing `runP0()` implementation and displays the four required checks, environment details and offline synthetic self-test results. It does not load Google SDKs, request credentials, access Google Drive, or run P1. The result JSON is generated locally by the browser and is not uploaded.

Open it over the GitHub Pages HTTPS URL on each device. `secure-context` must be `true`; do not bypass that requirement if it fails.

## Public page

GitHub Pages URL:

https://shiro1357.github.io/video-editor-device-test/cloud_media_cache_probe.html

The page and JavaScript source are public. The same URL should be used from Windows Chrome and iPad Safari. No local HTML server, Tailscale, router port forwarding or PC always-on hosting is required.

## Google Cloud setup

Use a dedicated Google Cloud project for this probe where practical.

1. Enable **Google Drive API** and **Google Picker API**.
2. Configure Google Auth Platform / OAuth consent:
   - User type: External (for a personal Google account).
   - Publishing status: Testing.
   - Add the Google account used for testing as a test user.
   - Request only the drive.file scope.
3. Create an OAuth Client ID for a **Web application**.
4. Add this exact JavaScript origin to the OAuth client:

   https://shiro1357.github.io

   An origin has no repository path and no HTML filename.
5. Create an API key for Google Picker. Restrict it to the GitHub Pages site/referrer and to the Google Picker API and Google Drive API as appropriate for the project configuration. Do not put the key in source code.
6. Record the Google Cloud **project number** (numeric App ID), not the project name or project ID.

The OAuth Client ID, API key and project number are entered into the page when testing. Do not commit credentials or paste them into chat. The API key is visible to browser code while the page runs, so restrict it by HTTP referrer and API.

## Run on Windows and iPad

1. Open the public page over HTTPS.
2. Enter the OAuth Client ID, API key and numeric project number in the page. These fields are held in page memory and are not written to browser storage or the result JSON.
3. Run P0 and confirm it passes.
4. Enter an alias such as win-chrome or ipad-safari, plus a short network label if useful.
5. Optionally select the same local H.264 MP4 used for the Step B baseline. The local file is hashed locally and is not uploaded.
6. In the Remote section, follow the four explicit steps:
   1. Prepare Google SDKs.
   2. Click sign-in separately (the popup request is tied to that user click).
   3. Select the video in Google Picker.
   4. Run P1.
7. Save the result JSON on each device.

Use the same Google account and the same Drive video on both devices. The sample Step B reference is 7,590,582 bytes. If a different file is used, label it as a different fixture; do not claim it is the same baseline.

### Windows-only Network inspection

In Chrome DevTools → Network, inspect the Drive requests:
- CORS preflight OPTIONS should complete.
- Each media Range request should return HTTP 206.
- Content-Range must be readable by JavaScript.
- There must be no HTTP 200 full-response fallback.

JavaScript cannot directly observe the OPTIONS preflight. A successful authorized Range response implies the preflight passed; inspect DevTools for the explicit OPTIONS entry.

Safari on iPad does not provide the same built-in desktop DevTools view in this procedure. Use the saved result JSON and visible P1 gates.

## Stop conditions

If P0 fails, do not run Remote operations.

P1 intentionally stops on conditions including:
- FULL_RESPONSE_200
- CONTENT_RANGE_MISSING_OR_UNREADABLE
- SIZE_UNKNOWN
- FILE_TOO_SMALL
- TOTAL_SIZE_MISMATCH
- ETAG_CHANGED
- AUTH_FAILED

Do not attempt to bypass a stop condition or repeatedly retry a failing request. Save the failure report for review.

After each device test, use **Remote停止・ローカル状態の破棄**. This drops the page's local token/file references and resets the UI. It does **not** revoke the user's Google authorization.

## Security and privacy

- This repository and the page source are public.
- Never commit credentials, API keys, Drive file IDs, private videos, or result JSON files.
- OAuth and Picker credentials are entered at runtime. The code does not persist them in localStorage, sessionStorage, IndexedDB or cookies.
- The access token is held in page memory only and sent to Google API requests in the Authorization header, not in the URL.
- The report is designed to omit token, API key, client ID, Drive file ID, URL, ETag value and Drive checksum values. Review the JSON before sharing it anyway.
- M1 never calls Google's OAuth revoke(). Reset/cancel only forgets local state; it does not remove Google-side authorization.
- A JavaScript string cannot be guaranteed to be physically erased from memory. The page drops references and prevents further use, storage, display and transmission.

## Current verification status

The r4 code is version 0.1.3-m1. Node and mock-Chromium tests were run against the r4 deliverable, but real Google authentication, Google Picker, Drive CORS/Range behavior, Windows Chrome and iPad Safari are still to be verified on the actual accounts/devices. A GitHub Pages deployment alone does not count as M1 acceptance.

The complete test suite and MANIFEST are retained in the r4 delivery package / source project. This public Pages repository contains the runtime files required to serve the browser probe.
