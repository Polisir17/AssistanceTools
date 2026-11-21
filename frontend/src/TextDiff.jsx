import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { splitLines, inlineDiff, buildView, toUnified, ROW_EQUAL, ROW_DELETE, ROW_INSERT, ROW_MODIFY, ROW_IGNORED } from './diffEngine.js';
import './diff.css';

const ROW_H = 20;
const RENDER_MAX = 3000;           // 单行最多渲染字符数
const EDITOR_MAX = 2_000_000;      // 超过则不放进编辑框，避免输入卡顿
const AUTO_MAX = 1_000_000;        // 两侧合计小于此字符数时自动比较
const FILE_MAX = 300 * 1024 * 1024;
const SPACER_MAX = 15_000_000;     // 浏览器元素高度上限以内
const ENCODINGS = [['utf-8', 'UTF-8'], ['gbk', 'GBK / GB2312'], ['gb18030', 'GB18030'], ['utf-16le', 'UTF-16 LE'], ['utf-16be', 'UTF-16 BE'], ['big5', 'Big5'], ['shift_jis', 'Shift_JIS']];
const WHITESPACE = [['none', '比较空白'], ['trim', '忽略首尾空白'], ['change', '忽略空白数量'], ['all', '忽略全部空白']];
const MARK = { [ROW_DELETE]: '−', [ROW_INSERT]: '+', [ROW_MODIFY]: '≠' };
const emptySide = { text: '', name: '', size: 0, encoding: 'utf-8', fromFile: false };

const formatSize = (n) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`;
function countLines(text) {
  if (!text) return 0;
  let n = 1;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) n++;
  return text.endsWith('\n') ? n - 1 : n;
}
/** 估算显示宽度（全角字符按 2 个字符宽） */
function maxVisual(lines) {
  let max = 0;
  for (const line of lines) {
    const len = Math.min(line.length, RENDER_MAX);
    if (len * 2 <= max) continue;
    let w = len;
    for (let i = 0; i < len; i++) if (line.charCodeAt(i) >= 0x1100) w++;
    if (w > max) max = w;
  }
  return max;
}

export default function TextDiff({ Icon, active }) {
  const [left, setLeft] = useState(emptySide);
  const [right, setRight] = useState(emptySide);
  const [options, setOptions] = useState({ whitespace: 'none', ignoreCase: false, ignoreBlank: false });
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [compared, setCompared] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [stale, setStale] = useState(false);
  const [inputOpen, setInputOpen] = useState(true);
  const [current, setCurrent] = useState(-1);
  const workerRef = useRef(null);
  const requestRef = useRef(0);
  const viewerRef = useRef(null);
  const buffers = useRef({ left: null, right: null });

  const compare = useCallback((l = left, r = right, opts = options) => {
    if (!l.text && !r.text) { setCompared(null); setStale(false); return; }
    const requestId = ++requestRef.current;
    if (workerRef.current && busy) { workerRef.current.terminate(); workerRef.current = null; }
    try { if (!workerRef.current) workerRef.current = new Worker(new URL('./diff.worker.js', import.meta.url), { type: 'module' }); }
    catch { setError('无法启动比对线程，请使用支持 Web Worker 的浏览器。'); return; }
    setBusy(true); setError(''); setNotice('');
    const worker = workerRef.current;
    worker.onmessage = ({ data }) => {
      if (data.requestId !== requestRef.current) return;
      setBusy(false);
      if (data.type === 'error') { setError(`比较失败：${data.message}`); return; }
      const linesA = splitLines(l.text), linesB = splitLines(r.text);
      setCompared({ ...data.result, elapsed: data.elapsed, linesA, linesB, width: Math.max(maxVisual(linesA), maxVisual(linesB)), nameA: l.name || '左侧文本', nameB: r.name || '右侧文本' });
      setStale(false);
      setCurrent(data.result.hunkStarts.length ? 0 : -1);
      if (l.text.length + r.text.length > AUTO_MAX) setInputOpen(false);
    };
    worker.onerror = (event) => { if (requestId === requestRef.current) { setBusy(false); setError(`比较失败：${event.message || '比对线程异常'}`); } };
    worker.postMessage({ requestId, left: l.text, right: r.text, options: opts });
  }, [left, right, options, busy]);

  useEffect(() => () => workerRef.current?.terminate(), []);
  // 小文本自动比较；大文本修改后提示重新比较
  useEffect(() => {
    if (!left.text && !right.text) { setCompared(null); setStale(false); return; }
    if (left.text.length + right.text.length > AUTO_MAX) { if (compared) setStale(true); return; }
    const timer = setTimeout(() => compare(), 350);
    return () => clearTimeout(timer);
  }, [left.text, right.text]);
  useEffect(() => { if (compared || (left.text && right.text && left.text.length + right.text.length <= AUTO_MAX)) compare(); }, [options]);

  const view = useMemo(() => compared ? buildView(compared.types, onlyDiff) : null, [compared, onlyDiff]);
  const hunkCount = compared?.hunkStarts.length || 0;
  const go = useCallback((index) => {
    if (!compared || !hunkCount) return;
    const next = (index + hunkCount) % hunkCount;
    setCurrent(next);
    viewerRef.current?.scrollToRow(compared.hunkStarts[next]);
  }, [compared, hunkCount]);
  useEffect(() => { if (compared && current >= 0) requestAnimationFrame(() => viewerRef.current?.scrollToRow(compared.hunkStarts[current])); }, [compared, view]);
  useEffect(() => {
    if (!active) return;
    const onKey = (e) => {
      if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
      if (e.key === 'F7' || (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp'))) {
        e.preventDefault();
        go(current + (e.shiftKey || e.key === 'ArrowUp' ? -1 : 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, go, current]);

  function setSide(side, value) { (side === 'left' ? setLeft : setRight)(value); }
  async function loadFile(side, file) {
    if (!file) return;
    if (file.size > FILE_MAX) { setError(`文件超过 ${formatSize(FILE_MAX)}，浏览器内存可能不足：${file.name}`); return; }
    setError('');
    try {
      const buffer = await file.arrayBuffer();
      buffers.current[side] = buffer;
      const encoding = guessEncoding(buffer);
      setSide(side, { text: decode(buffer, encoding), name: file.name, size: file.size, encoding, fromFile: true });
    } catch (e) { setError(`读取文件失败：${e.message}`); }
  }
  function changeEncoding(side, encoding) {
    const buffer = buffers.current[side];
    const current = side === 'left' ? left : right;
    if (!buffer) return;
    try { setSide(side, { ...current, encoding, text: decode(buffer, encoding) }); } catch (e) { setError(`无法按 ${encoding} 解码：${e.message}`); }
  }
  function swap() {
    const b = buffers.current; buffers.current = { left: b.right, right: b.left };
    setLeft(right); setRight(left);
  }
  function clearAll() { buffers.current = { left: null, right: null }; setLeft(emptySide); setRight(emptySide); setCompared(null); setInputOpen(true); setError(''); setNotice(''); }
  function sample() {
    buffers.current = { left: null, right: null };
    setLeft({ ...emptySide, name: '示例-原始.txt', text: 'WMS 立库任务配置\napp-id: WCS_ASRS_01\nbase-url: http://localhost:59693\nwarehouses: [LK003]\nsuccess-code: "00000"\n\n# 入库推送\ndays: 30\nlimit: 20\nexpire-seconds: 7200\n' });
    setRight({ ...emptySide, name: '示例-修改.txt', text: 'WMS 立库任务配置\napp-id: WCS_ASRS_01\nbase-url: http://10.101.52.41:48080\nwarehouses: [LK003, LK005]\nsuccess-code: "00000"\n\n# 入库推送\ndays: 15\nlimit: 20\nretry: 3\n' });
  }
  const nameA = left.name.trim() || '左侧文本', nameB = right.name.trim() || '右侧文本';
  const unified = () => compared ? toUnified(compared, compared.linesA, compared.linesB, nameA, nameB) : '';
  async function copyUnified() {
    const text = unified();
    if (!text) { setNotice('两侧内容相同，没有差异可复制。'); return; }
    try { await navigator.clipboard.writeText(text); setNotice(`已复制统一格式差异（${formatSize(new Blob([text]).size)}）。`); }
    catch { setError('剪贴板不可用，请改用“下载 .diff”。'); }
  }
  function downloadUnified() {
    const text = unified();
    if (!text) { setNotice('两侧内容相同，没有差异可下载。'); return; }
    const url = URL.createObjectURL(new Blob([text], { type: 'text/x-diff;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'compare.diff'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const stats = compared?.stats;
  const identical = compared && !hunkCount;
  return <>
    <section className="panel diff-panel">
      <div className="panel-heading"><div><h2>输入文本</h2><p>粘贴或拖入文件，支持 GBK / UTF-16 等编码。文本只在浏览器本地处理，不上传。</p></div>
        <div className="diff-actions"><button className="refresh" onClick={sample}>示例</button><button className="refresh" onClick={swap} disabled={!left.text && !right.text}>⇄ 交换左右</button><button className="refresh" onClick={clearAll}>清空</button><button className="refresh" onClick={() => setInputOpen(!inputOpen)}>{inputOpen ? '收起输入' : '展开输入'}</button></div></div>
      {inputOpen && <div className="diff-inputs">
        <InputPane label="左侧 · 原始" side={left} onName={(name) => setLeft((v) => ({ ...v, name }))} onText={(text) => { buffers.current.left = null; setLeft((v) => ({ ...emptySide, name: v.name, text })); }} onFile={(f) => loadFile('left', f)} onEncoding={(e) => changeEncoding('left', e)} onClear={() => { buffers.current.left = null; setLeft(emptySide); }}/>
        <InputPane label="右侧 · 对比" side={right} onName={(name) => setRight((v) => ({ ...v, name }))} onText={(text) => { buffers.current.right = null; setRight((v) => ({ ...emptySide, name: v.name, text })); }} onFile={(f) => loadFile('right', f)} onEncoding={(e) => changeEncoding('right', e)} onClear={() => { buffers.current.right = null; setRight(emptySide); }}/>
      </div>}
      {!inputOpen && <div className="diff-collapsed"><span><b>{left.name || '左侧文本'}</b>{formatSize(new Blob([left.text]).size)}</span><span className="diff-arrow">⇄</span><span><b>{right.name || '右侧文本'}</b>{formatSize(new Blob([right.text]).size)}</span></div>}
      <div className="diff-toolbar">
        <div className="sql-segmented">{WHITESPACE.map(([v, n]) => <button key={v} className={options.whitespace === v ? 'selected' : ''} onClick={() => setOptions({ ...options, whitespace: v })}>{n}</button>)}</div>
        <div className="sql-checks">
          <label><input type="checkbox" checked={options.ignoreCase} onChange={(e) => setOptions({ ...options, ignoreCase: e.target.checked })}/>忽略大小写</label>
          <label><input type="checkbox" checked={options.ignoreBlank} onChange={(e) => setOptions({ ...options, ignoreBlank: e.target.checked })}/>忽略空行</label>
          <label><input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)}/>只看差异</label>
        </div>
        <button className={`sql-copy diff-compare ${stale ? 'pulse' : ''}`} disabled={busy || (!left.text && !right.text)} onClick={() => compare()}>{busy ? '比较中…' : stale ? '重新比较' : '比较'}</button>
      </div>
      {error && <div className="alert error diff-alert" role="alert">{error}</div>}
      {notice && <div className="asrs-notice" role="status">{notice}</div>}
      {stale && !busy && <div className="diff-stale">内容已修改，当前结果是修改前的。大文本不会自动比较，请点击“重新比较”。</div>}
    </section>

    <section className="panel diff-panel diff-result-panel">
      <div className="diff-result-head">
        <div className="diff-stats">
          {!compared && <span className="muted">{busy ? '正在比较…' : '输入两侧文本后显示比较结果'}</span>}
          {compared && <>
            {identical ? <span className="diff-chip same">✓ 内容相同{stats.ignored ? `（已忽略 ${stats.ignored} 行空行）` : ''}</span> : <span className="diff-chip">{hunkCount} 处差异</span>}
            <span className="diff-chip add">+{stats.added.toLocaleString()} 新增</span>
            <span className="diff-chip del">−{stats.deleted.toLocaleString()} 删除</span>
            <span className="diff-chip mod">≠{stats.modified.toLocaleString()} 修改</span>
            <span className="diff-meta">左 {stats.leftLines.toLocaleString()} 行 · 右 {stats.rightLines.toLocaleString()} 行 · {compared.elapsed.toFixed(0)} ms</span>
            {compared.approximate && <span className="diff-meta warn" title="重复行过多、没有可对齐的唯一行时，该区域按整体替换显示">部分区域按整块替换显示</span>}
          </>}
        </div>
        <div className="diff-nav">
          <button className="refresh" disabled={!hunkCount} onClick={() => go(current - 1)} title="上一处（Shift+F7 / Alt+↑）">↑ 上一处</button>
          <span className="diff-counter">{hunkCount ? `${current + 1} / ${hunkCount}` : '— / —'}</span>
          <button className="refresh" disabled={!hunkCount} onClick={() => go(current + 1)} title="下一处（F7 / Alt+↓）">↓ 下一处</button>
          <button className="refresh" disabled={!hunkCount} onClick={copyUnified}>复制 diff</button>
          <button className="refresh" disabled={!hunkCount} onClick={downloadUnified}>下载 .diff</button>
        </div>
      </div>
      {compared ? <DiffViewer ref={viewerRef} compared={compared} nameA={nameA} nameB={nameB} view={view} current={current} onPick={setCurrent}/>
        : <div className="diff-placeholder"><Icon name="layers" size={34}/><strong>文本比对</strong><p>逐行对齐两侧文本，行内标出变化的字符。百万行级文本在后台线程比较，只渲染可见区域。</p><small>F7 / Shift+F7 或 Alt+↓ / Alt+↑ 跳转差异</small></div>}
    </section>
  </>;
}

function guessEncoding(buffer) {
  const b = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 4));
  if (b[0] === 0xff && b[1] === 0xfe) return 'utf-16le';
  if (b[0] === 0xfe && b[1] === 0xff) return 'utf-16be';
  try { new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 1 << 20)).subarray(0, lastSafeCut(buffer))); return 'utf-8'; }
  catch { return 'gb18030'; }
}
/** 只取前 1MB 做 UTF-8 校验时，避免把多字节字符截断在末尾 */
function lastSafeCut(buffer) {
  const n = Math.min(buffer.byteLength, 1 << 20);
  if (n === buffer.byteLength) return n;
  const b = new Uint8Array(buffer, 0, n);
  let i = n;
  while (i > 0 && i > n - 4 && (b[i - 1] & 0xc0) === 0x80) i--;
  return i > 0 && b[i - 1] >= 0xc0 ? i - 1 : n;
}
function decode(buffer, encoding) {
  const text = new TextDecoder(encoding).decode(buffer);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function InputPane({ label, side, onName, onText, onFile, onEncoding, onClear }) {
  const [drag, setDrag] = useState(false);
  const fileRef = useRef(null);
  const large = side.text.length > EDITOR_MAX;
  const lines = useMemo(() => countLines(side.text), [side.text]);
  return <div className={`sql-editor diff-input ${drag ? 'drag' : ''}`}
    onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
    onDrop={(e) => { e.preventDefault(); setDrag(false); onFile(e.dataTransfer.files?.[0]); }}>
    <div className="sql-editor-heading">
      <label>{label}</label>
      <div className="sql-editor-actions">
        {side.fromFile && <select className="diff-encoding" value={side.encoding} onChange={(e) => onEncoding(e.target.value)} title="文件编码">{ENCODINGS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>}
        <button onClick={() => fileRef.current?.click()}>打开文件</button>
        <button disabled={!side.text} onClick={onClear}>清空</button>
        <input ref={fileRef} type="file" hidden onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }}/>
      </div>
    </div>
    <div className="diff-name-row"><span>文件名</span><input value={side.name} onChange={(e) => onName(e.target.value)} placeholder={side.fromFile ? '' : '可输入文件名，如 application-cs.yml'} spellCheck={false} maxLength={200}/></div>
    {large
      ? <div className="diff-large"><strong>{side.name || '粘贴的大文本'}</strong><p>{formatSize(side.size || new Blob([side.text]).size)} · {lines.toLocaleString()} 行</p><small>内容较大，为保证页面流畅不在编辑框中显示，可直接比较。</small></div>
      : <textarea value={side.text} onChange={(e) => onText(e.target.value)} spellCheck={false} wrap="off" placeholder="粘贴文本，或把文件拖到这里"/>}
    <div className="sql-editor-footer"><span>{lines.toLocaleString()} 行 · {side.text.length.toLocaleString()} 字符</span>{side.fromFile && <span>{formatSize(side.size)}</span>}</div>
  </div>;
}

const DiffViewer = React.forwardRef(function DiffViewer({ compared, nameA, nameB, view, current, onPick }, ref) {
  const { types, rowA, rowB, linesA, linesB, hunkStarts, hunkEnds } = compared;
  const scroller = useRef(null);
  const hbar = useRef(null);
  const canvas = useRef(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(600);
  const [hx, setHx] = useState(0);
  const [charW, setCharW] = useState(7.2);
  const inline = useRef(new Map());
  const count = view ? view.length : types.length;
  const totalPx = count * ROW_H;
  const spacerPx = Math.min(totalPx, SPACER_MAX);
  const scaled = totalPx > spacerPx;
  const offsetPx = scaled ? scrollTop / Math.max(1, spacerPx - height) * Math.max(0, totalPx - height) : scrollTop;
  const first = Math.max(0, Math.floor(offsetPx / ROW_H));
  const shift = offsetPx - first * ROW_H;
  const visible = Math.ceil(height / ROW_H) + 2;
  const rowToView = useMemo(() => {
    if (!view) return null;
    const map = new Int32Array(types.length).fill(-1);
    for (let i = 0; i < view.length; i++) if (view[i] >= 0) map[view[i]] = i;
    return map;
  }, [view, types]);
  // 当前差异块覆盖的行
  const curStart = current >= 0 ? hunkStarts[current] : -1, curEnd = current >= 0 ? hunkEnds[current] : -1;

  useEffect(() => { inline.current = new Map(); }, [compared]);
  useLayoutEffect(() => {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = '12px Consolas, "Courier New", monospace';
    setCharW(ctx.measureText('0123456789').width / 10 || 7.2);
    const ro = new ResizeObserver(() => { if (scroller.current) setHeight(scroller.current.clientHeight); });
    ro.observe(scroller.current);
    return () => ro.disconnect();
  }, []);
  React.useImperativeHandle(ref, () => ({
    scrollToRow(row) {
      const el = scroller.current;
      if (!el) return;
      const vIndex = rowToView ? rowToView[row] : row;
      if (vIndex < 0) return;
      const target = Math.max(0, vIndex * ROW_H - height / 3);
      el.scrollTop = scaled ? target / Math.max(1, totalPx - height) * (spacerPx - height) : target;
    }
  }), [rowToView, height, scaled, totalPx, spacerPx]);

  const frame = useRef(0);
  const onScroll = () => { cancelAnimationFrame(frame.current); frame.current = requestAnimationFrame(() => setScrollTop(scroller.current.scrollTop)); };
  const onWheel = (e) => { if (e.shiftKey && hbar.current) { hbar.current.scrollLeft += e.deltaY || e.deltaX; e.preventDefault(); } else if (e.deltaX && hbar.current) hbar.current.scrollLeft += e.deltaX; };
  useEffect(() => { const el = scroller.current; el.addEventListener('wheel', onWheel, { passive: false }); return () => el.removeEventListener('wheel', onWheel); }, []);

  // 概览条：标出所有差异的位置
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const h = c.clientHeight, dpr = window.devicePixelRatio || 1;
    c.width = 14 * dpr; c.height = h * dpr;
    const ctx = c.getContext('2d');
    ctx.scale(dpr, dpr); ctx.clearRect(0, 0, 14, h);
    const rows = types.length;
    if (!rows) return;
    const colors = { [ROW_DELETE]: '#e0705a', [ROW_INSERT]: '#3fae7f', [ROW_MODIFY]: '#e2a33b' };
    for (let k = 0; k < hunkStarts.length; k++) {
      const s = hunkStarts[k], e = hunkEnds[k];
      const vs = rowToView ? rowToView[s] : s, ve = rowToView ? rowToView[e - 1] + 1 : e;
      const y = vs / count * h, hh = Math.max(2, (ve - vs) / count * h);
      let t = types[s];
      for (let r = s; r < e && r < s + 50; r++) if (types[r] !== t) { t = ROW_MODIFY; break; }
      ctx.fillStyle = colors[t]; ctx.fillRect(1, y, 12, hh);
    }
  }, [compared, rowToView, count, height]);

  function pickOverview(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientY - rect.top) / rect.height;
    const el = scroller.current;
    el.scrollTop = ratio * (el.scrollHeight - el.clientHeight);
  }
  function segmentsFor(row, side) {
    let cached = inline.current.get(row);
    if (!cached) {
      cached = inlineDiff(linesA[rowA[row]], linesB[rowB[row]]);
      if (inline.current.size > 5000) inline.current.clear();
      inline.current.set(row, cached);
    }
    return side === 'a' ? cached.a : cached.b;
  }

  const width = Math.ceil(compared.width * charW) + 24;
  const rowsOut = [];
  for (let i = first; i < Math.min(count, first + visible); i++) {
    const top = (i - first) * ROW_H - shift;
    const r = view ? view[i] : i;
    if (r < 0) { rowsOut.push(<div key={`c${i}`} className="dr fold" style={{ top }}>⋯ 已折叠 {(-r).toLocaleString()} 行相同内容</div>); continue; }
    const t = types[r], a = rowA[r], b = rowB[r];
    const inCurrent = r >= curStart && r < curEnd;
    rowsOut.push(<div key={r} className={`dr t${t}${inCurrent ? ' cur' : ''}`} style={{ top }} onClick={() => { if (t !== ROW_EQUAL && t !== ROW_IGNORED) { let k = 0, hi = hunkStarts.length - 1; while (k < hi) { const m = (k + hi + 1) >> 1; if (hunkStarts[m] <= r) k = m; else hi = m - 1; } onPick(k); } }}>
      <Side line={a} text={a >= 0 ? linesA[a] : null} type={t} side="a" hx={hx} segments={t === ROW_MODIFY ? segmentsFor(r, 'a') : null}/>
      <Side line={b} text={b >= 0 ? linesB[b] : null} type={t} side="b" hx={hx} segments={t === ROW_MODIFY ? segmentsFor(r, 'b') : null}/>
    </div>);
  }
  const viewportTop = count ? first / count : 0, viewportH = count ? Math.min(1, visible / count) : 1;
  return <div className="diff-viewer-wrap">
    <div className="diff-names"><span title={nameA}>{nameA}</span><span title={nameB}>{nameB}</span></div>
    <div className="diff-body">
      <div className="diff-scroller" ref={scroller} onScroll={onScroll} tabIndex={0}>
        <div style={{ height: spacerPx || 1 }}>
          <div className="diff-window" style={{ height }}>
            {rowsOut}
            {!count && <div className="diff-empty">两侧都没有内容</div>}
          </div>
        </div>
      </div>
      <div className="diff-overview" onMouseDown={pickOverview} title="点击跳转">
        <canvas ref={canvas}/>
        <i style={{ top: `${viewportTop * 100}%`, height: `${Math.max(viewportH * 100, 1.5)}%` }}/>
      </div>
    </div>
    <div className="diff-hbar" ref={hbar} onScroll={(e) => setHx(e.currentTarget.scrollLeft)}><div style={{ width: `calc(50% + 69px + ${width}px)` }}/></div>
  </div>;
});

function Side({ line, text, type, side, hx, segments }) {
  const empty = line < 0;
  const mark = empty ? '' : type === ROW_MODIFY ? MARK[ROW_MODIFY] : (type === ROW_DELETE && side === 'a') || (type === ROW_INSERT && side === 'b') ? MARK[type] : '';
  let content = null;
  if (!empty) {
    const shown = text.length > RENDER_MAX ? text.slice(0, RENDER_MAX) : text;
    if (segments && segments.length) {
      content = [];
      let pos = 0;
      for (const [lo, hi] of segments) {
        if (lo >= shown.length) break;
        if (lo > pos) content.push(shown.slice(pos, lo));
        content.push(<mark key={lo}>{shown.slice(lo, Math.min(hi, shown.length)) || ' '}</mark>);
        pos = Math.min(hi, shown.length);
      }
      if (pos < shown.length) content.push(shown.slice(pos));
    } else content = shown;
    if (text.length > RENDER_MAX) content = <>{content}<em> …（本行 {text.length.toLocaleString()} 字符，仅显示前 {RENDER_MAX}）</em></>;
  }
  return <div className={`ds ${side} ${empty ? 'blank' : ''}`}>
    <span className="dn">{empty ? '' : line + 1}</span><span className="dm">{mark}</span>
    <span className="dtw"><span className="dt" style={hx ? { transform: `translateX(${-hx}px)` } : undefined}>{content}</span></span>
  </div>;
}
