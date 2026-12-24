// 確認ページの D: この端末で使える設定を、短い合成の動画で 1 つずつ試す順番と、結果のまとめ。純粋な部品（DOM に触らない。書き出しは外から渡す）。
// 軽いものから重いものへ。1 つ終わるごとに片付け（run の中）、失敗したらそこで止めて、続けるかは人が決める。自動でやり直さない。
import { buildExportJob, DEFAULT_CHOICE } from '../export/index.js';
import { exportRunReport } from '../editor/report.js';

/** 試す設定（標準との違い）。全部の組み合わせは多すぎるので、項目ごとに 1 つずつと、重い組み合わせだけ。 */
export const TRIALS = Object.freeze([
  ['標準（FHD・30・H.264・MP4）', {}],
  ['SD', { size: 'sd' }], ['HD', { size: 'hd' }], ['FHD', { size: 'fhd' }],
  ['24 コマ', { rate: '24' }], ['25 コマ', { rate: '25' }],
  ['画質 軽い', { quality: 'light' }], ['画質 高い', { quality: 'high' }],
  ['MOV', { container: 'mov' }],
  ['モノラル', { channels: 1 }], ['44.1 kHz', { sampleRate: 44100 }], ['モノラル・44.1 kHz・MOV', { channels: 1, sampleRate: 44100, container: 'mov' }],
  ['音 128 kbps', { audioBitrate: 128000 }], ['音 256 kbps', { audioBitrate: 256000 }],
  ['50 コマ', { rate: '50' }], ['60 コマ', { rate: '60' }],
  ['H.265', { codec: 'hevc' }], ['H.265・MOV', { codec: 'hevc', container: 'mov' }], ['H.265・60 コマ', { codec: 'hevc', rate: '60' }],
  ['4K・30 コマ', { size: '4k', rate: '30' }], ['4K・30 コマ・H.265', { size: '4k', rate: '30', codec: 'hevc' }],
  ['4K・60 コマ', { size: '4k', rate: '60' }], ['4K・60 コマ・H.265', { size: '4k', rate: '60', codec: 'hevc' }]
].map(([name, d]) => Object.freeze({ name: String(name), choice: Object.freeze({ ...DEFAULT_CHOICE, .../** @type {any} */ (d) }) })));

/** 結果の種類: ok 成功 / unsupported 使えない（始めていない） / failed 失敗 / cancelled 中止 */
/**
 * @param {{playlist: any, check: (job: any) => Promise<string|null>, run: (job: any) => Promise<any>, onChange: (rows: any[], now: string|null) => void, trials?: readonly {name: string, choice: any}[]}} o
 *   check: 始められない理由か null。run: 書き出して検査し、出来たファイルを消すところまで
 */
export function createTrialRunner(o) {
  const trials = o.trials || TRIALS;
  /** @type {any[]} */ const rows = [];
  let running = false, stopped = false, asked = false;
  return {
    rows, total: trials.length,
    /** まだ試していないものがあるか。 */
    get left() { return !stopped && rows.length < trials.length; },
    /** 中止を頼む（ちょうど 1 つ終わるところでも、次へ進まない）。 */
    stop() { if (running) asked = true; },
    /** 続きから進める。全部終わるか、失敗・中止で戻る。 @returns {Promise<'done'|'failed'|'cancelled'>} */
    async go() {
      if (running) throw new Error('もう動いている');
      running = true;
      try {
        while (rows.length < trials.length && !stopped) {
          const t = trials[rows.length], row = { name: t.name, choice: t.choice, state: 'failed', code: /** @type {string|null} */ (null), run: /** @type {any} */ (null) };
          o.onChange(rows, t.name);
          try {
            const job = buildExportJob(o.playlist, t.choice), why = await o.check(job);
            if (why) { row.state = 'unsupported'; row.code = why; } else {
              const { output: _file, ...r } = await o.run(job);
              row.run = r; row.code = r.ok ? null : r.code; row.state = r.ok ? 'ok' : r.code === 'CANCELLED' ? 'cancelled' : 'failed';
            }
          } catch (_) { row.code = 'FAILED'; }
          rows.push(row);
          o.onChange(rows, null);
          if (row.state === 'cancelled' || asked) { stopped = true; return 'cancelled'; }
          if (row.state === 'failed') return 'failed';
        }
        return 'done';
      } finally { running = false; }
    }
  };
}

/** 記録に入れる項目だけ。 @param {any[]} rows @param {number} total */
export const trialReport = (rows, total) => ({
  total, tried: rows.length,
  results: rows.map(r => {
    const s = (r.run && r.run.stats) || {};
    return {
      name: r.name, choice: { ...r.choice }, state: r.state, code: r.code,
      container: s.container ?? null, audioChannels: s.audioChannels ?? null, audioSampleRate: s.audioSampleRate ?? null, export: r.run ? exportRunReport(r.run) : null
    };
  })
});
