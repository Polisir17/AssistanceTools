import assert from 'node:assert/strict';
import { compareTexts, splitLines, inlineDiff, buildView, toUnified, myers, ROW_EQUAL, ROW_DELETE, ROW_INSERT, ROW_MODIFY, ROW_IGNORED } from '../src/diffEngine.js';

// 每一侧的行都按顺序、恰好出现一次
function checkCoverage(result, nA, nB) {
  const seenA = [], seenB = [];
  for (let r = 0; r < result.types.length; r++) {
    if (result.rowA[r] >= 0) seenA.push(result.rowA[r]);
    if (result.rowB[r] >= 0) seenB.push(result.rowB[r]);
  }
  assert.deepEqual(seenA, [...Array(nA).keys()]);
  assert.deepEqual(seenB, [...Array(nB).keys()]);
}
function lcsLength(a, b) {
  const dp = Array.from({ length: a.length + 1 }, () => new Int32Array(b.length + 1));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return dp[a.length][b.length];
}

assert.deepEqual(splitLines(''), []);
assert.deepEqual(splitLines('a\r\nb\nc\rd\n'), ['a', 'b', 'c', 'd']);
assert.deepEqual(splitLines('a\n\n'), ['a', '']);

{
  const r = compareTexts('a\nb\nc\nd', 'a\nB\nc\nd\ne');
  assert.deepEqual([...r.types], [ROW_EQUAL, ROW_MODIFY, ROW_EQUAL, ROW_EQUAL, ROW_INSERT]);
  assert.equal(r.stats.hunks, 2); assert.equal(r.stats.modified, 1); assert.equal(r.stats.added, 1);
  checkCoverage(r, 4, 5);
}
{
  const r = compareTexts('x\ny', '');
  assert.deepEqual([...r.types], [ROW_DELETE, ROW_DELETE]);
  assert.equal(compareTexts('', '').types.length, 0);
}
{ // 忽略选项
  assert.equal(compareTexts('  Foo  bar', 'foo bar', { whitespace: 'change', ignoreCase: true }).stats.hunks, 0);
  assert.equal(compareTexts('a b', 'ab', { whitespace: 'all' }).stats.hunks, 0);
  assert.equal(compareTexts('a b', 'ab', { whitespace: 'trim' }).stats.hunks, 1);
  const r = compareTexts('a\n\n\nb', 'a\nb\n', { ignoreBlank: true });
  assert.equal(r.stats.hunks, 0); assert.equal(r.stats.ignored, 2);
  checkCoverage(r, 4, 2);
  assert.ok([...r.types].includes(ROW_IGNORED));
}
{ // 随机对比：对齐覆盖完整，匹配行数等于 LCS（小规模时走 Myers，结果最优）
  let seed = 7;
  const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let t = 0; t < 300; t++) {
    const a = Array.from({ length: rand(30) }, () => 'L' + rand(6));
    const b = a.filter(() => rand(4) !== 0).map((x) => rand(5) === 0 ? 'L' + rand(6) : x);
    if (rand(2)) b.splice(rand(b.length + 1), 0, 'L' + rand(6));
    const r = compareTexts(a, b);
    checkCoverage(r, a.length, b.length);
    let equal = 0;
    for (let k = 0; k < r.types.length; k++) if (r.types[k] === ROW_EQUAL) { equal++; assert.equal(a[r.rowA[k]], b[r.rowB[k]]); }
    assert.ok(equal <= lcsLength(a, b));
    assert.ok(equal >= lcsLength(a, b) - 2, `match ${equal} vs lcs ${lcsLength(a, b)}`);
  }
}
{ // Myers 正确性
  const a = [...'ABCABBA'], b = [...'CBABAC'];
  assert.equal(myers(a, 0, a.length, b, 0, b.length).length, 4);
}
{ // 行内差异
  const d = inlineDiff('select * from t where id = 1', 'select * from t where id = 2');
  assert.deepEqual(d.a, [[27, 28]]); assert.deepEqual(d.b, [[27, 28]]);
  assert.deepEqual(inlineDiff('same', 'same'), { a: [], b: [] });
  const long = 'x'.repeat(10000);
  assert.deepEqual(inlineDiff(long + 'a' + long, long + 'b' + long).a, [[10000, 10001]]);
}
{ // 只看差异视图
  const r = compareTexts(Array.from({ length: 20 }, (_, i) => 'l' + i), Array.from({ length: 20 }, (_, i) => i === 10 ? 'changed' : 'l' + i));
  const view = buildView(r.types, true, 2);
  assert.deepEqual([...view], [-8, 8, 9, 10, 11, 12, -7]);
}
{ // unified diff
  const a = ['a', 'b', 'c'], b = ['a', 'B', 'c', 'd'];
  const r = compareTexts(a, b);
  assert.equal(toUnified(r, a, b, 'l', 'r', 1), '--- l\n+++ r\n@@ -1,3 +1,4 @@\n a\n-b\n+B\n c\n+d\n');
  assert.equal(toUnified(compareTexts(a, a), a, a), '');
}
{ // 大文本基准：20 万行日志，约 1% 改动
  const n = 200000;
  const a = Array.from({ length: n }, (_, i) => `2026-11-21 08:${String(i % 60).padStart(2, '0')} INFO [worker-${i % 16}] barcode=${100000 + i} qty=${i % 97} status=OK`);
  const b = a.slice();
  for (let i = 0; i < n; i += 97) b[i] = b[i].replace('OK', 'NG');
  for (let i = 500; i < n; i += 5003) b.splice(i, 0, `inserted ${i}`);
  for (let i = 1000; i < n; i += 7001) b.splice(i, 1);
  const t0 = performance.now();
  const r = compareTexts(a.join('\n'), b.join('\n'));
  const elapsed = performance.now() - t0;
  checkCoverage(r, a.length, b.length);
  assert.ok(r.stats.modified >= 2000 && r.stats.modified <= 2100, `modified ${r.stats.modified}`);
  assert.ok(!r.approximate);
  // 无唯一行的重复块：退化到 Myers
  const rep = Array.from({ length: 30000 }, (_, i) => 'row ' + (i % 3));
  const rep2 = rep.slice(); rep2.splice(15000, 1, 'other');
  const t1 = performance.now();
  const r2 = compareTexts(rep, rep2);
  checkCoverage(r2, rep.length, rep2.length);
  console.log(`Text diff checks passed. 200k lines: ${elapsed.toFixed(0)} ms, ${r.stats.hunks} hunks; 30k repetitive lines: ${(performance.now() - t1).toFixed(0)} ms.`);
}
