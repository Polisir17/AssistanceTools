import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
const workerPath = new URL('../src/json.worker.js', import.meta.url).href;
// Exercise the same worker protocol in Node without adding browser dependencies.
const worker = new Worker(`const { parentPort } = require('node:worker_threads');
global.self = { postMessage: (value) => parentPort.postMessage(value) };
import(${JSON.stringify(workerPath)}).then(() => parentPort.on('message', (data) => self.onmessage({ data })));`, { eval: true });
async function send(message) { const response = once(worker, 'message'); worker.postMessage(message); return (await response)[0]; }
try {
  const formatted = await send({ type: 'format', input: '{"data":[{"barcode":"0001"}]}' });
  assert.equal(formatted.type, 'formatted');
  assert.equal(formatted.document.entries, undefined);
  const searched = await send({ type: 'search', requestId: 9, query: 'barcode', scope: 'key', rootId: 0 });
  assert.equal(searched.requestId, 9);
  assert.equal(searched.total, 1);
  assert.equal(searched.matches[0].line, 3);
  const error = await send({ type: 'format', input: '{invalid}' });
  assert.equal(error.type, 'error');
  assert.ok(error.message);
  const recovered = await send({ type: 'format', input: '{"ok":true}' });
  assert.equal(recovered.type, 'formatted');
  console.log('JSON worker protocol, search, error and recovery checks passed.');
} finally { await worker.terminate(); }
