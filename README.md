# Video Editor Device Test

This public repository hosts static browser-based diagnostics for the browser video editor project.

## Verification pages

- [Media Format Probe (Step A)](media_format_probe.html)
- [Video Probe B (Step B)](video_probe_b.html)
- [Cloud Media Cache Probe M1 (P0 / P1)](cloud_media_cache_probe.html)

These are separate verification tools, not the video editor product itself. Cloud Media Cache Probe M1 checks browser environment and a small Google Drive HTTP Range handshake. It does not implement editor integration, caching, decoding, timeline interaction, playback, or export.

See [Cloud Media Cache Probe M1 setup and operation](cloud-media-cache-probe/README.md) before running the new page.

The repository is public because the pages are served with GitHub Pages. Do not commit OAuth credentials, API keys, Drive file IDs, private media, or result JSON files. Credentials are entered in the page at runtime and are not part of the source files.
