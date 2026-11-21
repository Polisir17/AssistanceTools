import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { jsonSubtreeText, visibleJsonLines } from './jsonDocument';
import './json.css';

const example = '{"requestId":"MES-20261021-001","success":true,"data":{"warehouse":"成品仓","items":[{"barcode":"000123456789","quantity":12,"status":"待入库"},{"barcode":"000123456790","quantity":8,"status":"已入库"}],"traceId":90071992547409931234},"message":null}';
const emptySearch = { matches: [], total: 0 };
const rowHeight = 26;

function HighlightedLine({ text, matches, active }) {
  // Huge single-string values are previewed in a bounded window. Copy remains lossless.
  const offset = text.length > 4000 && active ? Math.max(0, active.previewFrom - 120) : 0;
  const end = Math.min(text.length, offset + 4000);
  const parts = [];
  let cursor = offset;
  for (const match of matches || []) {
    if (match.to <= offset || match.from >= end) continue;
    const from = Math.max(offset, match.from), to = Math.min(end, match.to);
    parts.push(text.slice(cursor, from));
    parts.push(<mark key={match.from} className={match === active ? 'json-current-match' : ''}>{text.slice(from, to)}</mark>);
    cursor = to;
  }
  parts.push(text.slice(cursor, end));
  return <>{offset > 0 ? '… ' : ''}{parts}{end < text.length ? ' …（长行预览，复制保留全文）' : ''}</>;
}

const JsonViewer = memo(function JsonViewer({ document, collapsed, rootId, search, active, onToggle, onFocus, viewerRef }) {
  const [top, setTop] = useState(0);
  const visible = useMemo(() => visibleJsonLines(document, collapsed, rootId), [document, collapsed, rootId]);
  const byLine = useMemo(() => {
    const result = new Map();
    for (const match of search.matches) {
      if (!result.has(match.line)) result.set(match.line, []);
      result.get(match.line).push(match);
    }
    return result;
  }, [search]);
  const current = search.matches[active];
  useEffect(() => {
    if (!current || !viewerRef.current) return;
    const row = visible.indexOf(current.line);
    if (row >= 0) viewerRef.current.scrollTo({ top: Math.max(0, row * rowHeight - 100), left: 0 });
  }, [current, visible, viewerRef]);
  useEffect(() => { if (viewerRef.current) viewerRef.current.scrollTop = 0; setTop(0); }, [rootId, document, viewerRef]);
  const start = Math.max(0, Math.floor(top / rowHeight) - 6);
  const end = Math.min(visible.length, start + 34);
  return <div ref={viewerRef} className="json-viewer" role="region" aria-label="JSON 格式化结果" tabIndex={0} onScroll={(event) => setTop(event.currentTarget.scrollTop)}>
    <div className="json-virtual-space" style={{ height: visible.length * rowHeight }}>
      <div className="json-virtual-rows" style={{ top: start * rowHeight }}>
        {visible.slice(start, end).map((lineIndex) => {
          const line = document.lines[lineIndex], node = document.nodes[line.nodeId];
          const foldable = !line.closing && node.endLine > node.startLine;
          return <div className={`json-code-row ${current?.line === lineIndex ? 'json-active-row' : ''}`} key={lineIndex}>
            <span className="json-line-number" aria-hidden="true">{lineIndex + 1}</span>
            <span className="json-fold-slot">{foldable && <button onClick={() => onToggle(node.id)} aria-label={`${collapsed.has(node.id) ? '展开' : '折叠'}第 ${lineIndex + 1} 行`} aria-expanded={!collapsed.has(node.id)}>{collapsed.has(node.id) ? '▸' : '▾'}</button>}</span>
            <code><HighlightedLine text={line.text} matches={byLine.get(lineIndex)} active={current?.line === lineIndex ? current : null}/>{foldable && collapsed.has(node.id) && <span className="json-fold-summary"> … {node.children.length} 项 {document.lines[node.endLine].text.trim()}</span>}</code>
            {!line.closing && node.container && node.id !== rootId && <button className="json-focus-node" aria-label={`聚焦第 ${lineIndex + 1} 行`} onClick={() => onFocus(node.id)}>聚焦</button>}
          </div>;
        })}
      </div>
    </div>
  </div>;
});

export default function JsonAssistant({ Icon }) {
  const [input, setInput] = useState('');
  const [revision, setRevision] = useState(0);
  const [document, setDocument] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [collapsed, setCollapsed] = useState(new Set());
  const [rootId, setRootId] = useState(0);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('all');
  const [search, setSearch] = useState(emptySearch);
  const [searching, setSearching] = useState(false);
  const [active, setActive] = useState(0);
  const [copyStatus, setCopyStatus] = useState('');
  const [fontSize, setFontSize] = useState(13);
  const workerRef = useRef(null), requestRef = useRef(0), viewerRef = useRef(null), manualRef = useRef(false), copyRef = useRef(null);

  useEffect(() => {
    setDocument(null); setError(''); setCopyStatus(''); setSearch(emptySearch); setSearching(false);
    if (copyRef.current) { copyRef.current.hidden = true; copyRef.current.value = ''; }
    requestRef.current++;
    if (!input.trim()) { setBusy(false); return; }
    setBusy(true);
    const delay = manualRef.current ? 0 : 250;
    manualRef.current = false;
    let worker;
    const timer = setTimeout(() => {
      try {
        worker = new Worker(new URL('./json.worker.js', import.meta.url), { type: 'module' });
        workerRef.current = worker;
        worker.onmessage = ({ data }) => {
          if (workerRef.current !== worker) return;
          if (data.type === 'formatted') {
            setDocument(data.document); setElapsed(data.elapsed); setCollapsed(new Set()); setRootId(0); setBusy(false);
          } else if (data.type === 'searched' && data.requestId === requestRef.current) {
            setSearch({ matches: data.matches, total: data.total }); setSearching(false); setActive(0);
          } else if (data.type === 'error') { setError(data.message); setBusy(false); setSearching(false); }
        };
        worker.onerror = () => { if (workerRef.current === worker) { setError('JSON 处理线程异常，请点击格式化重试。'); setBusy(false); setSearching(false); } };
        worker.postMessage({ type: 'format', input });
      } catch { setError('无法启动 JSON 处理线程，请使用支持 Web Worker 的浏览器。'); setBusy(false); }
    }, delay);
    return () => { clearTimeout(timer); worker?.terminate(); if (workerRef.current === worker) workerRef.current = null; };
  }, [input, revision]);

  useEffect(() => {
    const requestId = ++requestRef.current;
    setSearch(emptySearch); setActive(0);
    if (!document || !query) { setSearching(false); return; }
    setSearching(true);
    const timer = setTimeout(() => workerRef.current?.postMessage({ type: 'search', requestId, query, scope, rootId }), 150);
    return () => clearTimeout(timer);
  }, [document, query, scope, rootId]);

  // Searching a folded branch opens only the ancestors of the current match.
  useEffect(() => {
    const match = search.matches[active];
    if (!match || !document) return;
    setCollapsed((previous) => {
      const next = new Set(previous);
      let id = document.nodes[match.nodeId].parent;
      while (id >= 0) { next.delete(id); id = document.nodes[id].parent; }
      return next.size === previous.size ? previous : next;
    });
  }, [active, search, document]);

  function toggle(id) { setCollapsed((previous) => { const next = new Set(previous); next.has(id) ? next.delete(id) : next.add(id); return next; }); }
  function focus(id) { setRootId(id); setCollapsed((previous) => { const next = new Set(previous); next.delete(id); return next; }); setCopyStatus(''); if (copyRef.current) copyRef.current.hidden = true; }
  function expandTo(level) {
    const next = new Set();
    for (const node of document.nodes) if (node.container && node.depth >= document.nodes[rootId].depth + level) next.add(node.id);
    setCollapsed(next);
  }
  function moveMatch(direction) { setActive((current) => (current + direction + search.matches.length) % search.matches.length); }
  const breadcrumbs = useMemo(() => {
    if (!document) return [];
    const path = [];
    let node = document.nodes[rootId];
    while (node) { path.push(node); node = document.nodes[node.parent]; }
    return path.reverse();
  }, [document, rootId]);
  async function copyResult() {
    const text = jsonSubtreeText(document, rootId);
    try { await navigator.clipboard.writeText(text); setCopyStatus('已复制当前层级的完整 JSON。'); }
    catch {
      setCopyStatus('剪贴板不可用，已选中完整结果，请按 Ctrl+C。');
      copyRef.current.value = text; copyRef.current.hidden = false; copyRef.current.focus(); copyRef.current.select();
    }
  }
  return <section className="panel json-panel">
    <div className="panel-heading"><div><h2>JSON 报文格式化</h2><p>粘贴即格式化 · 搜索键和值 · 按层级展开与聚焦</p></div><span className="badge">本地处理</span></div>
    <div className="json-workbench">
    <div className="json-source-pane">
    <div className="json-input-heading"><label htmlFor="json-input">原始报文</label><div className="sql-editor-actions"><button onClick={() => setInput(example)}>填入示例</button><button disabled={!input} onClick={() => setInput('')}>清空</button></div></div>
    <textarea className="json-input" id="json-input" value={input} onChange={(event) => setInput(event.target.value)} spellCheck={false} placeholder={'粘贴 JSON 报文，支持超过 50,000 行的大报文\n{"data":{"items":[{"barcode":"000123456789"}]}}'}/>
    <div className="json-format-bar"><span role="status">{busy ? '正在格式化…' : document ? `${document.lines.length.toLocaleString()} 行 · 格式化 ${Math.round(elapsed)} ms` : '保留长整数、键顺序和原始数值精度'}</span><button className="refresh" disabled={!input.trim()} onClick={() => { manualRef.current = true; setRevision((value) => value + 1); }}>格式化</button></div>
    {error && <div className="alert error" role="alert">{error}</div>}
    </div>
    <div className="json-result-pane">
    <div className="json-result-heading"><h3>格式化结果</h3><button className="sql-copy" disabled={!document || busy} onClick={copyResult}><Icon name="copy" size={15}/>{rootId ? '复制当前层级' : '复制完整结果'}</button></div>
    <div className="json-search-bar"><input type="search" aria-label="搜索 JSON 键或值" placeholder="搜索键名或值…" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && search.matches.length) { event.preventDefault(); moveMatch(event.shiftKey ? -1 : 1); } }}/><select aria-label="JSON 搜索范围" value={scope} onChange={(event) => setScope(event.target.value)}><option value="all">键和值</option><option value="key">仅键名</option><option value="value">仅值</option></select><span className="json-match-count" role="status">{searching ? '搜索中…' : query && document ? search.total ? `${active + 1} / ${search.total.toLocaleString()} 处` : '无匹配' : '支持模糊搜索'}</span><button className="refresh" disabled={!search.matches.length || searching} aria-label="上一个匹配" onClick={() => moveMatch(-1)}>↑</button><button className="refresh" disabled={!search.matches.length || searching} aria-label="下一个匹配" onClick={() => moveMatch(1)}>↓</button></div>
    {search.total > search.matches.length && <p className="json-help">匹配较多，当前可定位前 {search.matches.length.toLocaleString()} 处；输入更具体的关键词可缩小范围。</p>}
    <div className="json-view-toolbar"><div className="json-breadcrumbs" aria-label="当前 JSON 层级">{breadcrumbs.length ? breadcrumbs.map((node, index) => <React.Fragment key={node.id}>{index > 0 && <span>/</span>}<button onClick={() => focus(node.id)} title={node.key ?? String(node.index)}>{node.id === 0 ? '$ 根节点' : node.key === null ? `[${node.index}]` : node.key}</button></React.Fragment>) : <span>格式化结果</span>}</div><div className="json-view-actions"><label>层级<select aria-label="展开 JSON 层级" disabled={!document} value="" onChange={(event) => expandTo(event.target.value === 'all' ? Infinity : Number(event.target.value))}><option value="" disabled>选择展开范围</option><option value="all">全部展开</option><option value="0">仅当前层</option><option value="1">展开 1 层</option><option value="2">展开 2 层</option><option value="3">展开 3 层</option></select></label><button aria-label="缩小 JSON 字体" disabled={fontSize <= 11} onClick={() => setFontSize((value) => value - 1)}>A−</button><button aria-label="放大 JSON 字体" disabled={fontSize >= 20} onClick={() => setFontSize((value) => value + 1)}>A+</button></div></div>
    <div className="json-result-body" style={{ '--json-font-size': `${fontSize}px` }}>{document ? <JsonViewer document={document} collapsed={collapsed} rootId={rootId} search={search} active={active} onToggle={toggle} onFocus={focus} viewerRef={viewerRef}/> : <div className="json-placeholder">{busy ? '正在处理报文，页面可继续操作…' : error ? '修正报文后会自动重新格式化' : '格式化结果将显示在这里'}</div>}</div>
    </div>
    </div>
    <div className="json-result-status sql-status" role="status">{copyStatus || '点击行首箭头折叠节点；点击“聚焦”只看该对象或数组。Enter / Shift+Enter 切换匹配。'}</div>
    <textarea ref={copyRef} hidden className="json-copy-fallback" aria-label="手动复制 JSON 结果" readOnly/>
  </section>;
}
