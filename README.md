# Video Editor Device Test

This public repository hosts static browser-based diagnostics for the browser video editor project.

## The editor (fixed URL)

https://shiro1357.github.io/video-editor-device-test/app/editor2.html

`app/` always holds the latest editor. Publishing means replacing the contents of `app/` with the source repository's `app/` (`tools/publish_pages.sh` there). Do not create new `vsNNN_candidate_rN/` folders.

## Verification pages

- [P0 Browser Validation (P0 only)](p0_browser_validation.html)
- [A-02 Touch Timeline Validation](a02_touch_timeline_validation.html)
- [Media Format Probe (Step A)](media_format_probe.html)
- [Video Probe B (Step B)](video_probe_b.html)
- [Cloud Media Cache Probe M1 (P0 / P1)](cloud_media_cache_probe.html)

The A-02 page is an experimental touch-timeline candidate for device interaction review. It is not the editor product and its snap/gesture defaults are not yet user-approved. It does not load media or send results. The checklist is temporary in the current tab; report results manually with the device, OS/iPadOS and browser version.

The P0-only page runs the four P0 requirements in the current browser without Google sign-in or P1 requests. Save its JSON result locally for review. The full M1 page remains separate. These are separate verification tools, not the video editor product itself. Cloud Media Cache Probe M1 checks browser environment and a small Google Drive HTTP Range handshake. It does not implement editor integration, caching, decoding, timeline interaction, playback, or export.

See [Cloud Media Cache Probe M1 setup and operation](cloud-media-cache-probe/README.md) before running the new page.

The repository is public because the pages are served with GitHub Pages. Do not commit OAuth credentials, API keys, Drive file IDs, private media, or result JSON files. Credentials are entered in the page at runtime and are not part of the source files.
