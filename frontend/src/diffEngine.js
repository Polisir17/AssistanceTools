// 大文本比对核心：行级 patience 锚点 + Myers 兜底，行内字符级差异。纯函数，可在 Worker 和 Node 测试中使用。

export const ROW_EQUAL = 0, ROW_DELETE = 1, ROW_INSERT = 2, ROW_MODIFY = 3, ROW_IGNORED = 4;
const MYERS_MAX_D = 2000;
const MYERS_MAX_SPAN = 60000;

/** 按 \r\n / \n / \r 分行；末尾换行不产生空行 */
export function splitLines(text) {
  if (!text) return [];
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** whitespace: none | trim | change | all */
export function normalizer({ whitespace = 'none', ignoreCase = false } = {}) {
  return (line) => {
    let s = line;
    if (whitespace === 'all') s = s.replace(/\s+/g, '');
    else if (whitespace === 'change') s = s.replace(/\s+/g, ' ').trim();
    else if (whitespace === 'trim') s = s.trim();
    if (ignoreCase) s = s.toLowerCase();
    return s;
  };
}

/**
 * Myers O(ND)。返回 [ai, bi] 匹配对（升序），超过 maxD 返回 null。
 * a、b 支持数组 / TypedArray，比较用 ===。
 */
export function myers(a, aLo, aHi, b, bLo, bHi, maxD = MYERS_MAX_D) {
  const N = aHi - aLo, M = bHi - bLo;
  const limit = Math.min(N + M, maxD);
  const offset = limit + 1;
  const v = new Int32Array(2 * limit + 3);
  const trace = [];
  for (let d = 0; d <= limit; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x = (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < N && y < M && a[aLo + x] === b[bLo + y]) { x++; y++; }
      v[offset + k] = x;
      if (x >= N && y >= M) {
        trace.push(v.slice(offset - d, offset + d + 1));
        return backtrack(trace, d, N, M, aLo, bLo);
      }
    }
    trace.push(v.slice(offset - d, offset + d + 1));
  }
  return null;
}

function backtrack(trace, D, N, M, aLo, bLo) {
  const pairs = [];
  let x = N, y = M;
  for (let d = D; d > 0; d--) {
    const prev = trace[d - 1];
    const at = (k) => prev[k + d - 1];
    const k = x - y;
    const prevK = (k === -d || (k !== d && at(k - 1) < at(k + 1))) ? k + 1 : k - 1;
    const prevX = at(prevK), prevY = prevX - prevK;
    while (x > prevX && y > prevY) { x--; y--; pairs.push(aLo + x, bLo + y); }
    x = prevX; y = prevY;
  }
  while (x > 0 && y > 0) { x--; y--; pairs.push(aLo + x, bLo + y); }
  const out = [];
  for (let i = pairs.length - 2; i >= 0; i -= 2) out.push([pairs[i], pairs[i + 1]]);
  return out;
}

/** 最长递增子序列（按 b 下标），返回所选元素在 items 中的下标 */
function lis(bs) {
  const tails = [], tailIdx = [], prev = new Int32Array(bs.length);
  for (let i = 0; i < bs.length; i++) {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] < bs[i]) lo = mid + 1; else hi = mid; }
    tails[lo] = bs[i]; tailIdx[lo] = i; prev[i] = lo > 0 ? tailIdx[lo - 1] : -1;
  }
  const out = new Array(tails.length);
  for (let i = tailIdx[tails.length - 1], j = tails.length - 1; j >= 0; i = prev[i], j--) out[j] = i;
  return tails.length ? out : [];
}

/**
 * 行 id 序列比对。返回 { matches: Int32Array [a0,b0,len,...]（升序）, approximate }。
 * 先去掉首尾相同，再用两侧都只出现一次的行做锚点（patience），锚点之间递归；没有锚点时用 Myers，太大则整块视为替换。
 */
export function diffSequences(a, b, symbolCount) {
  const countA = new Int32Array(symbolCount), countB = new Int32Array(symbolCount), posB = new Int32Array(symbolCount);
  const runs = [];
  let approximate = false;
  const pushMatch = (ai, bi) => {
    const n = runs.length;
    if (n && runs[n - 3] + runs[n - 1] === ai && runs[n - 2] + runs[n - 1] === bi) runs[n - 1]++;
    else runs.push(ai, bi, 1);
  };
  // 显式栈，避免深递归；任务按逆序压栈以保证输出有序
  const stack = [[0, a.length, 0, b.length]];
  while (stack.length) {
    const task = stack.pop();
    if (task.length === 2) { pushMatch(task[0], task[1]); continue; }
    if (task.length === 3) { for (let i = 0; i < task[2]; i++) pushMatch(task[0] + i, task[1] + i); continue; }
    let [aLo, aHi, bLo, bHi] = task;
    while (aLo < aHi && bLo < bHi && a[aLo] === b[bLo]) { pushMatch(aLo, bLo); aLo++; bLo++; }
    let suffix = 0;
    while (aHi - suffix > aLo && bHi - suffix > bLo && a[aHi - suffix - 1] === b[bHi - suffix - 1]) suffix++;
    aHi -= suffix; bHi -= suffix;
    const later = [];
    if (suffix) later.push([aHi, bHi, suffix]);
    if (aLo < aHi && bLo < bHi) {
      for (let i = aLo; i < aHi; i++) countA[a[i]]++;
      for (let j = bLo; j < bHi; j++) { countB[b[j]]++; posB[b[j]] = j; }
      const anchorsA = [], anchorsB = [];
      for (let i = aLo; i < aHi; i++) { const id = a[i]; if (countA[id] === 1 && countB[id] === 1) { anchorsA.push(i); anchorsB.push(posB[id]); } }
      for (let i = aLo; i < aHi; i++) countA[a[i]] = 0;
      for (let j = bLo; j < bHi; j++) countB[b[j]] = 0;
      const chosen = lis(anchorsB);
      if (chosen.length) {
        const sub = [];
        let ca = aLo, cb = bLo;
        for (const c of chosen) {
          const ai = anchorsA[c], bi = anchorsB[c];
          sub.push([ca, ai, cb, bi], [ai, bi]);
          ca = ai + 1; cb = bi + 1;
        }
        sub.push([ca, aHi, cb, bHi]);
        for (let i = sub.length - 1; i >= 0; i--) later.push(sub[i]);
      } else if (aHi - aLo + bHi - bLo <= MYERS_MAX_SPAN) {
        const pairs = myers(a, aLo, aHi, b, bLo, bHi);
        if (pairs) for (let i = pairs.length - 1; i >= 0; i--) later.push(pairs[i]);
        else approximate = true;
      } else approximate = true;
    }
    for (const t of later) stack.push(t);
  }
  return { matches: Int32Array.from(runs), approximate };
}

/** 完整比对：返回逐行对齐的行表（TypedArray）、差异块和统计 */
export function compareTexts(left, right, options = {}) {
  const linesA = Array.isArray(left) ? left : splitLines(left);
  const linesB = Array.isArray(right) ? right : splitLines(right);
  const norm = normalizer(options);
  const symbols = new Map();
  const intern = (s) => { let id = symbols.get(s); if (id === undefined) { id = symbols.size; symbols.set(s, id); } return id; };
  const prepare = (lines) => {
    const ids = [], map = [];
    for (let i = 0; i < lines.length; i++) {
      const n = norm(lines[i]);
      if (options.ignoreBlank && n.trim() === '') continue;
      ids.push(intern(n)); map.push(i);
    }
    return { ids: Int32Array.from(ids), map: Int32Array.from(map) };
  };
  const A = prepare(linesA), B = prepare(linesB);
  const { matches, approximate } = diffSequences(A.ids, B.ids, symbols.size);
  symbols.clear();

  let cap = Math.max(16, linesA.length + linesB.length);
  let types = new Uint8Array(cap), rowA = new Int32Array(cap), rowB = new Int32Array(cap), rows = 0;
  const push = (t, ai, bi) => {
    if (rows === cap) {
      cap *= 2;
      const nt = new Uint8Array(cap); nt.set(types); types = nt;
      const na = new Int32Array(cap); na.set(rowA); rowA = na;
      const nb = new Int32Array(cap); nb.set(rowB); rowB = nb;
    }
    types[rows] = t; rowA[rows] = ai; rowB[rows] = bi; rows++;
  };
  let pa = 0, pb = 0; // 实际行游标；被忽略的空行在这里补齐
  const flush = (aLimit, bLimit) => {
    while (pa < aLimit || pb < bLimit) push(ROW_IGNORED, pa < aLimit ? pa++ : -1, pb < bLimit ? pb++ : -1);
  };
  const emit = (t, ai, bi) => {
    flush(ai >= 0 ? ai : pa, bi >= 0 ? bi : pb);
    push(t, ai, bi);
    if (ai >= 0) pa = ai + 1;
    if (bi >= 0) pb = bi + 1;
  };
  const change = (a0, a1, b0, b1) => {
    const n = Math.max(a1 - a0, b1 - b0);
    for (let i = 0; i < n; i++) {
      const ai = a0 + i < a1 ? A.map[a0 + i] : -1, bi = b0 + i < b1 ? B.map[b0 + i] : -1;
      emit(ai >= 0 && bi >= 0 ? ROW_MODIFY : ai >= 0 ? ROW_DELETE : ROW_INSERT, ai, bi);
    }
  };
  let ca = 0, cb = 0;
  for (let m = 0; m < matches.length; m += 3) {
    const ma = matches[m], mb = matches[m + 1], len = matches[m + 2];
    change(ca, ma, cb, mb);
    for (let k = 0; k < len; k++) emit(ROW_EQUAL, A.map[ma + k], B.map[mb + k]);
    ca = ma + len; cb = mb + len;
  }
  change(ca, A.ids.length, cb, B.ids.length);
  flush(linesA.length, linesB.length);

  const hunkStarts = [], hunkEnds = [];
  const stats = { added: 0, deleted: 0, modified: 0, equal: 0, ignored: 0 };
  for (let r = 0; r < rows; r++) {
    const t = types[r];
    if (t === ROW_EQUAL) stats.equal++; else if (t === ROW_DELETE) stats.deleted++; else if (t === ROW_INSERT) stats.added++; else if (t === ROW_MODIFY) stats.modified++; else stats.ignored++;
    const diff = t === ROW_DELETE || t === ROW_INSERT || t === ROW_MODIFY;
    if (diff && (r === 0 || !isDiff(types[r - 1]))) hunkStarts.push(r);
    if (diff && (r === rows - 1 || !isDiff(types[r + 1]))) hunkEnds.push(r + 1);
  }
  return {
    types: types.slice(0, rows), rowA: rowA.slice(0, rows), rowB: rowB.slice(0, rows),
    hunkStarts: Int32Array.from(hunkStarts), hunkEnds: Int32Array.from(hunkEnds),
    stats: { ...stats, hunks: hunkStarts.length, leftLines: linesA.length, rightLines: linesB.length }, approximate
  };
}

export const isDiff = (t) => t === ROW_DELETE || t === ROW_INSERT || t === ROW_MODIFY;

/**
 * 行内字符级差异：返回 { a: [[start,end],...], b: [...] } 需要高亮的区间。
 * 长行只比较前后缀，避免卡顿；相距很近的差异合并，减少碎片。
 */
export function inlineDiff(s1, s2, maxLen = 4000) {
  let pre = 0;
  const min = Math.min(s1.length, s2.length);
  while (pre < min && s1.charCodeAt(pre) === s2.charCodeAt(pre)) pre++;
  let suf = 0;
  while (suf < min - pre && s1.charCodeAt(s1.length - 1 - suf) === s2.charCodeAt(s2.length - 1 - suf)) suf++;
  const aEnd = s1.length - suf, bEnd = s2.length - suf;
  if (pre === aEnd && pre === bEnd) return { a: [], b: [] };
  if (aEnd - pre > maxLen || bEnd - pre > maxLen) return { a: pre < aEnd ? [[pre, aEnd]] : [], b: pre < bEnd ? [[pre, bEnd]] : [] };
  const codes = (s, lo, hi) => { const out = new Uint16Array(hi - lo); for (let i = lo; i < hi; i++) out[i - lo] = s.charCodeAt(i); return out; };
  const ca = codes(s1, pre, aEnd), cb = codes(s2, pre, bEnd);
  const pairs = myers(ca, 0, ca.length, cb, 0, cb.length, 400);
  if (!pairs) return { a: pre < aEnd ? [[pre, aEnd]] : [], b: pre < bEnd ? [[pre, bEnd]] : [] };
  const ra = [], rb = [];
  let x = 0, y = 0;
  const add = (list, lo, hi) => {
    if (lo >= hi) return;
    const last = list[list.length - 1];
    if (last && lo - last[1] <= 2) last[1] = hi; else list.push([lo, hi]);
  };
  for (const [i, j] of pairs) { add(ra, pre + x, pre + i); add(rb, pre + y, pre + j); x = i + 1; y = j + 1; }
  add(ra, pre + x, aEnd); add(rb, pre + y, bEnd);
  // 差异太碎时（超过一半字符变化）整段高亮，更容易看
  const changed = (list) => list.reduce((n, [lo, hi]) => n + hi - lo, 0);
  if (ra.length + rb.length > 24 && changed(ra) + changed(rb) > (aEnd - pre + bEnd - pre) * 0.5) return { a: pre < aEnd ? [[pre, aEnd]] : [], b: pre < bEnd ? [[pre, bEnd]] : [] };
  return { a: ra, b: rb };
}

/** 只看差异：返回视图行数组，>=0 为行号，<0 为折叠块（-隐藏行数） */
export function buildView(types, onlyDiff, context = 3) {
  const n = types.length;
  if (!onlyDiff) return null;
  const keep = new Uint8Array(n);
  for (let r = 0; r < n; r++) if (isDiff(types[r])) for (let k = Math.max(0, r - context); k <= Math.min(n - 1, r + context); k++) keep[k] = 1;
  const view = [];
  let hidden = 0;
  for (let r = 0; r < n; r++) {
    if (keep[r]) { if (hidden) { view.push(-hidden); hidden = 0; } view.push(r); } else hidden++;
  }
  if (hidden) view.push(-hidden);
  return Int32Array.from(view);
}

/** 生成统一格式 diff（unified diff），便于复制或保存成 .diff */
export function toUnified(result, linesA, linesB, nameA = 'left', nameB = 'right', context = 3) {
  const { types, rowA, rowB } = result;
  const n = types.length;
  const changed = (t, r) => t === ROW_DELETE || t === ROW_INSERT || t === ROW_MODIFY || (t === ROW_IGNORED && (rowA[r] < 0 || rowB[r] < 0));
  const out = [`--- ${nameA}`, `+++ ${nameB}`];
  let r = 0;
  while (r < n) {
    if (!changed(types[r], r)) { r++; continue; }
    let start = Math.max(0, r - context), end = r;
    // 向后扩展，直到出现超过 2*context 行的相同区
    while (end < n) {
      if (changed(types[end], end)) { end++; continue; }
      let gap = end;
      while (gap < n && !changed(types[gap], gap)) gap++;
      if (gap < n && gap - end <= context * 2) { end = gap; continue; }
      end = Math.min(n, end + context);
      break;
    }
    const body = [];
    let aStart = -1, bStart = -1, aCount = 0, bCount = 0;
    let minus = [], plus = [];
    const flushChange = () => { body.push(...minus, ...plus); minus = []; plus = []; };
    for (let k = start; k < end; k++) {
      const ai = rowA[k], bi = rowB[k];
      if (ai >= 0 && aStart < 0) aStart = ai;
      if (bi >= 0 && bStart < 0) bStart = bi;
      if (!changed(types[k], k)) { flushChange(); body.push(' ' + linesA[ai]); aCount++; bCount++; continue; }
      if (ai >= 0) { minus.push('-' + linesA[ai]); aCount++; }
      if (bi >= 0) { plus.push('+' + linesB[bi]); bCount++; }
    }
    flushChange();
    const aLine = aCount ? aStart + 1 : (aStart >= 0 ? aStart : lineBefore(rowA, start));
    const bLine = bCount ? bStart + 1 : (bStart >= 0 ? bStart : lineBefore(rowB, start));
    out.push(`@@ -${aLine},${aCount} +${bLine},${bCount} @@`, ...body);
    r = end;
  }
  return out.length > 2 ? out.join('\n') + '\n' : '';
}

function lineBefore(rows, start) {
  for (let k = start - 1; k >= 0; k--) if (rows[k] >= 0) return rows[k] + 1;
  return 0;
}
