// 動画の保存庫（VS-01e-1）部品の入口。呼び出し側はここから import する。
export { MEDIA_STORE_VERSION } from './version.js';
export * as MEDIA_STORE_CONSTANTS from './constants.js';
export { DEFAULT_CHUNK_BYTES, SPACE_MARGIN_BYTES, ENTRY_FORMAT } from './constants.js';
export { MediaStoreError, describeFailure } from './errors.js';
export { createSha256 } from './sha256-stream.js';
export { importStream } from './import-stream.js';
export { createMediaStore, entryKind, isAudioEntry, isImageEntry, isValidEntry } from './store.js';
export { createOpfsBackend, opfsSupport, OPFS_DIR_NAME } from './opfs-backend.js';
