// Worker で動かすための入口（type: 'module' の Worker）。やりとりは worker-handler.js。
import { createWorkerHandler } from './worker-handler.js';

const handle = createWorkerHandler((message) => self.postMessage(message));
self.onmessage = (event) => handle(event.data);
