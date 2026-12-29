// 画面で 1 つだけ使う係（再生と書き出しが同じ絵になるように）。
import { createTachieRuntime } from './runtime.js';
import { createTachieStore } from './store.js';

export const tachieStore = createTachieStore();
export const tachie = createTachieRuntime({ store: tachieStore });
