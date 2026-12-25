// 確認ページの材料: 色の板（A）・1 秒ごとに光って鳴る動画（B）・動く縞（D。4K・60 コマの編集のつもり）を、ページの中で作る。ファイルは読まない。
// 書き出しの核へは、本物の動画と同じ取り出し口（samples・buffers）の形で渡す。絵の中に「試験用」と書く。
const WIDTH = 1280, HEIGHT = 720, FPS = 30, RATE = 48000;

/** 白・黒・灰 5 段・赤・緑・青・黄・水・紫・肌色（sRGB の値）。 */
export const PATCHES = Object.freeze([
  ['白', 255, 255, 255], ['黒', 0, 0, 0], ['灰1', 43, 43, 43], ['灰2', 85, 85, 85], ['灰3', 128, 128, 128], ['灰4', 170, 170, 170], ['灰5', 213, 213, 213],
  ['赤', 255, 0, 0], ['緑', 0, 255, 0], ['青', 0, 0, 255], ['黄', 255, 255, 0], ['水', 0, 255, 255], ['紫', 255, 0, 255], ['肌色', 224, 172, 138]
].map(([name, r, g, b]) => Object.freeze({ name: String(name), rgb: Object.freeze([Number(r), Number(g), Number(b)]) })));
const COLS = 7, BAND = 80; // 下の帯に文字
/** 板の四角（1280×720 の中）。 @param {number} i */
export const patchBox = i => { const w = WIDTH / COLS, h = (HEIGHT - BAND) / 2; return { x: (i % COLS) * w, y: Math.floor(i / COLS) * h, w, h }; };

/** B: 光る・鳴る時刻（秒）と、その長さ。10 秒の音の窓をまたぐように 12 秒にする。 */
export const SYNC_SEC = 12;
/** 材料ごとの長さ（秒）・コマの速さ・編集の画面の大きさ。 @type {Readonly<Record<string, {sec: number, fps: number, width: number, height: number}>>} */
const SPEC = Object.freeze({
  color: { sec: 3, fps: FPS, width: WIDTH, height: HEIGHT }, sync: { sec: SYNC_SEC, fps: FPS, width: WIDTH, height: HEIGHT },
  settings: { sec: 2, fps: 60, width: 3840, height: 2160 }
});
export const FLASH_AT = Object.freeze(Array.from({ length: SYNC_SEC - 1 }, (_, i) => i + 1));
const FLASH_FRAMES = 3, BEEP_SEC = 0.1;

/** 絵 1 枚（n コマ目）を描く。 @type {Readonly<Record<string, (g: any, n: number) => void>>} */
const PAINT = Object.freeze({
  color(g) {
    PATCHES.forEach((p, i) => { const b = patchBox(i); g.fillStyle = 'rgb(' + p.rgb.join() + ')'; g.fillRect(Math.floor(b.x), Math.floor(b.y), Math.ceil(b.w) + 1, Math.ceil(b.h) + 1); });
    label(g, '試験用の合成動画（VS-03 A 色の板）');
  },
  sync(g, n) {
    const on = n >= FPS && n % FPS < FLASH_FRAMES;
    g.fillStyle = on ? '#fff' : '#000'; g.fillRect(0, 0, WIDTH, HEIGHT - BAND);
    label(g, '試験用の合成動画（VS-03 B 光と音） ' + Math.floor(n / FPS) + ' 秒');
  },
  settings(g, n) {
    for (let i = 0; i < 16; i++) { g.fillStyle = 'hsl(' + (i * 22 + n * 3) % 360 + ' 70% 50%)'; g.fillRect(i * WIDTH / 16, 0, WIDTH / 16 + 1, HEIGHT - BAND); }
    g.fillStyle = '#fff'; g.fillRect(n * 9 % (WIDTH - 120), 200, 120, 120);
    label(g, '試験用の合成動画（VS-06 D 設定） ' + n);
  }
});
/** @param {any} g @param {string} text */
function label(g, text) {
  g.fillStyle = '#333'; g.fillRect(0, HEIGHT - BAND, WIDTH, BAND);
  g.fillStyle = '#ccc'; g.font = '36px sans-serif'; g.textBaseline = 'middle'; g.fillText(text, 24, HEIGHT - BAND / 2);
}
/** 音の値（A は無音に近い小さな音、B は 1 秒ごとの 1 kHz）。 @param {string} key @param {number} n サンプル番号 */
export function soundAt(key, n) {
  const t = n % RATE;
  if (key !== 'sync') return 0.05 * Math.sin(2 * Math.PI * 440 * n / RATE);
  return n >= RATE && t < BEEP_SEC * RATE ? 0.7 * Math.cos(2 * Math.PI * 1000 * t / RATE) : 0; // 立ち上がりがはっきりするように、大きい値から始める
}

/** 材料の再生リスト（playlist/1）。 @param {'color'|'sync'|'settings'} key */
export function checkPlaylist(key) {
  const { sec, fps, width, height } = SPEC[key], us = sec * 1000000;
  return {
    format: 'playlist/1', frameRate: { num: fps, den: 1 }, width, height, audioSampleRate: RATE, durationUs: us,
    clips: [{ clipId: 'check-' + key, sourceKey: key, sourceInUs: 0, sourceOutUs: us, timelineStartUs: 0, timelineEndUs: us }]
  };
}

/** 書き出しの核へ渡す取り出し口。 @param {string} key */
export async function openCheckSource(key) {
  const paint = PAINT[key];
  if (!paint) throw new Error('知らない材料');
  const { sec: total, fps } = SPEC[key];
  return {
    video: {
      originUs: 0,
      sink: {
        /** @param {number} start @param {number} end 秒 */
        async *samples(start, end) {
          for (let n = Math.max(0, Math.floor(start * fps + 1e-6)); n < total * fps && n / fps < end; n++) {
            yield {
              timestamp: n / fps, duration: 1 / fps, displayWidth: WIDTH, displayHeight: HEIGHT,
              draw(/** @type {any} */ g, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ h) { g.save(); g.translate(x, y); g.scale(w / WIDTH, h / HEIGHT); paint(g, n); g.restore(); },
              close() { /* 持っているものは無い */ }
            };
          }
        }
      }
    },
    audio: {
      originUs: 0, plan: { layout: 'stereo', gain: 1 },
      sink: {
        /** @param {number} start @param {number} end 秒 */
        async *buffers(start, end) {
          const size = 4800;
          for (let at = Math.max(0, Math.floor(start * RATE / size + 1e-9)) * size; at < total * RATE && at / RATE < end; at += size) {
            const data = Float32Array.from({ length: size }, (_, i) => soundAt(key, at + i));
            yield { buffer: { numberOfChannels: 2, sampleRate: RATE, length: size, getChannelData: () => data }, timestamp: at / RATE, duration: size / RATE };
          }
        }
      }
    },
    close() { /* 持っているものは無い */ }
  };
}
