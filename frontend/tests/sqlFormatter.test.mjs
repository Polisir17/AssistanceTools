import assert from 'node:assert/strict';
import { formatSqlValues } from '../src/sqlFormatter.js';

const format = (input, options) => formatSqlValues(input, options).output;
assert.equal(format(' 000123 \r\n000456\t000789\n\n'), "'000123', '000456', '000789'");
assert.equal(format('001,002，003;004；005'), "'001', '002', '003', '004', '005'");
assert.equal(format('AB C\nA\u00a0B\u3000C\u200b'), "'ABC', 'ABC'");
assert.equal(format(' AB C \n D E ', { spaces: 'trim' }), "'AB C', 'D E'");
assert.equal(format('001 002\u3000003', { splitSpaces: true }), "'001', '002', '003'");
assert.equal(format('0001\n0001\n0002'), "'0001', '0001', '0002'");
assert.deepEqual(formatSqlValues('0001\n0001\n0002', { deduplicate: true }), {
  output: "'0001', '0002'", count: 2, total: 3, duplicates: 1, chunks: 1, error: ''
});
assert.equal(format("O'Brien\n'); DROP TABLE test; --'"), "'O''Brien', ');DROPTABLEtest;--'"); // quoted punctuation stays inside a string literal
assert.equal(format("O'Brien"), "'O''Brien'");
assert.equal(format('"A,B", "C""D"'), "'A,B', 'C\"D'");
assert.equal(format("'A''B', '0002'"), "'A''B', '0002'");
assert.equal(format('"A\"\"B"\n002', { quote: 'double' }), '"A""B", "002"');
assert.equal(format('001\n002', { quote: 'none' }), '001, 002');
assert.equal(format('001\n002', { multiline: true, parentheses: true }), "(\n'001',\n'002'\n)");
assert.equal(format('001\n002', { parentheses: true }), "('001', '002')");
assert.equal(format('\n\t,， ;； \n', { parentheses: true }), '');
assert.ok(formatSqlValues('001\n"002').error.includes('未闭合'));
assert.ok(formatSqlValues('"001"extra,002').error.includes('额外内容'));
assert.equal(format('900719925474099312345678901'), "'900719925474099312345678901'");
const many = formatSqlValues(Array.from({ length: 10000 }, (_, i) => `00${i}`).join('\r\n'));
assert.equal(many.count, 10000);
assert.equal(many.chunks, 10);
assert.ok(many.output.startsWith("(\nbarcode IN ('000', "));
assert.equal(many.output.split('\nOR barcode IN (').length, 10);
assert.ok(many.output.endsWith("'009999')\n)"));
const ids = (n) => Array.from({ length: n }, (_, i) => String(i)).join('\n');
assert.ok(formatSqlValues(ids(1000), { parentheses: true }).output.startsWith("('0', ")); // exactly 1000 stays one list
assert.equal(formatSqlValues(ids(1000)).chunks, 1);
const split = formatSqlValues(ids(1001), { column: ' t.sn ', quote: 'none' });
assert.equal(split.chunks, 2);
assert.ok(split.output.endsWith(')\nOR t.sn IN (1000)\n)'));
assert.ok(formatSqlValues(ids(1001), { multiline: true, quote: 'none' }).output.endsWith('998,\n999\n)\nOR barcode IN (\n1000\n)\n)'));
console.log('SQL formatter checks passed (Excel, separators, spaces, quotes, leading zeros, duplicates, malformed input and 10,000 values).');
