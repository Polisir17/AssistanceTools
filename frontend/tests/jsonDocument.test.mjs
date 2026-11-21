import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { buildJsonDocument, searchJsonEntries, visibleJsonLines, jsonSubtreeText } from '../src/jsonDocument.js';

for (const value of [null, true, false, 42, -3.5, '你好\n"JSON"', [], {}, { a: [1, { b: true }], c: {} }]) {
  const doc = buildJsonDocument(JSON.stringify(value));
  assert.deepEqual(JSON.parse(doc.text), value);
  assert.equal(visibleJsonLines(doc, new Set()).length, doc.lines.length);
  for (const node of doc.nodes) assert.doesNotThrow(() => JSON.parse(jsonSubtreeText(doc, node.id)));
}
const doc = buildJsonDocument('{"id":90071992547409931234,"2":2,"1":1,"id":1e+09,"zero":-0,"data":{"items":[{"barcode":"000123","value":"中文\\n报文"},false,null,{}]},"__proto__":{}}');
assert.ok(doc.text.includes('90071992547409931234'));
assert.ok(doc.text.includes('1e+09'));
assert.ok(doc.text.includes('-0'));
assert.ok(doc.text.indexOf('"2"') < doc.text.indexOf('"1"'));
assert.equal(doc.entries.filter((entry) => entry.kind === 'key' && entry.text === 'id').length, 2);
const data = doc.nodes.find((node) => node.key === 'data');
assert.deepEqual(JSON.parse(jsonSubtreeText(doc, data.id)), { items: [{ barcode: '000123', value: '中文\n报文' }, false, null, {}] });
assert.equal(jsonSubtreeText(doc, doc.nodes.find((node) => node.key === 'id').id), '90071992547409931234');
assert.equal(searchJsonEntries(doc.entries, doc.nodes, 'BARCODE', 'key').total, 1);
assert.equal(searchJsonEntries(doc.entries, doc.nodes, '000123', 'value').total, 1);
assert.equal(searchJsonEntries(doc.entries, doc.nodes, 'barcode', 'value').total, 0);
assert.equal(searchJsonEntries(doc.entries, doc.nodes, '中文\n报文').total, 1);
assert.equal(searchJsonEntries(doc.entries, doc.nodes, 'id', 'key', data.id).total, 0);
assert.equal(searchJsonEntries(doc.entries, doc.nodes, 'a', 'all', 0, 1).matches.length, 1);
assert.equal(visibleJsonLines(doc, new Set([0])).length, 1);
const folded = visibleJsonLines(doc, new Set([data.id]));
assert.ok(folded.includes(data.startLine));
assert.ok(!folded.includes(data.startLine + 1));
assert.ok(folded.includes(data.endLine + 1));
assert.deepEqual(visibleJsonLines(doc, new Set(), data.id), Array.from({ length: data.endLine - data.startLine + 1 }, (_, i) => data.startLine + i));
for (const invalid of ['', '{"a":}', '{"a":1,}', '[1,]', '{"a":"unterminated}', '{"a":01}', '{}{}']) assert.throws(() => buildJsonDocument(invalid), /JSON|第/);
assert.equal(buildJsonDocument('\uFEFF{"ok":true}').nodes.length, 2);
const longString = buildJsonDocument(JSON.stringify({ value: '\n'.repeat(5000) + 'find-me' }));
const longMatch = searchJsonEntries(longString.entries, longString.nodes, 'find-me').matches[0];
assert.equal(longString.lines[longMatch.line].text.slice(longMatch.previewFrom, longMatch.previewFrom + 7), 'find-me');

const largeInput = JSON.stringify({ items: Array.from({ length: 15000 }, (_, i) => ({ barcode: `000${i}`, quantity: i, status: '待入库', note: 'JSON performance test '.repeat(8) })) });
const started = performance.now();
const large = buildJsonDocument(largeInput);
const formatMs = performance.now() - started;
assert.ok(large.lines.length > 50000);
const searchStarted = performance.now();
const result = searchJsonEntries(large.entries, large.nodes, '00014999', 'value');
const searchMs = performance.now() - searchStarted;
assert.equal(result.total, 1);
assert.equal(JSON.parse(large.text).items.length, 15000);
assert.equal(visibleJsonLines(large, new Set([1])).length, 3);
console.log(`JSON checks passed. Benchmark: ${(Buffer.byteLength(largeInput) / 1048576).toFixed(2)} MiB input, ${large.lines.length.toLocaleString()} output lines; format ${formatMs.toFixed(1)} ms, search ${searchMs.toFixed(1)} ms (local Node.js, excludes browser transfer/render).`);
