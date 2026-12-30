// Worker とのやりとり。コマは、要るときに 1 枚ずつ頼む（全部は送らない）。
//   画面 → Worker: {type: 'start', frameCount, anchors, from?, to?, options?}
//                  {type: 'frame', index, frame: {data, width, height}} / {type: 'frame', index, error} / {type: 'cancel'}
//   Worker → 画面: {type: 'need-frame', index} / {type: 'progress', done, total} / {type: 'done', results} / {type: 'error', code, message}
import { TrackerError } from './errors.js';
import { trackSequence } from './sequence.js';

/** @param {(message: any) => void} post */
export function createWorkerHandler(post) {
  let job = null;
  return (message) => {
    if (message?.type === 'start') {
      if (job) { post({ type: 'error', code: 'BUSY', message: '追いかけは 1 つずつです' }); return; }
      const controller = new AbortController();
      const current = { controller, waiting: null };
      job = current;
      const getFrame = (index) => new Promise((resolve, reject) => {
        current.waiting = { index, resolve, reject };
        post({ type: 'need-frame', index });
      });
      trackSequence({ ...message, getFrame, signal: controller.signal, onProgress: (done, total) => post({ type: 'progress', done, total }) })
        .then((results) => post({ type: 'done', results }), (error) => post({ type: 'error', code: error.code ?? 'FAILED', message: error.message }))
        .finally(() => { if (job === current) job = null; });
      return;
    }
    const waiting = job?.waiting;
    if (message?.type === 'frame' && waiting?.index === message.index) {
      job.waiting = null;
      if (message.error) waiting.reject(new TrackerError('FRAME_FAILED', String(message.error)));
      else waiting.resolve(message.frame);
    } else if (message?.type === 'cancel' && job) {
      job.controller.abort();
      job.waiting = null;
      waiting?.reject(new TrackerError('ABORTED'));
    }
  };
}
