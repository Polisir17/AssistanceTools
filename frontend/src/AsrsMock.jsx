import React, { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { API_NAMES, CALLBACK_API, callbackTemplate, checkCallback, fillScanned, pretty, seedTasks, unwrapBaseView } from './asrsTemplates';
import './asrs.css';

const MODES = [['success', '正常应答'], ['fail', '返回失败码'], ['http500', 'HTTP 500'], ['timeout', '超时 20 秒']];
const FILTERS = ['全部', 'WCS003', 'WCS005', 'WCS007', 'WCS008'];
const post = (path, body) => api(path, { method: 'POST', ...(body === undefined ? {} : { body, headers: { 'Content-Type': 'application/json;charset=UTF-8' } }) });
const q = (params) => new URLSearchParams(params).toString();

export default function AsrsMock({ Icon, active }) {
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [wmsBase, setWmsBase] = useState('');
  const [filter, setFilter] = useState('全部');
  const [logins, setLogins] = useState({});
  const [drafts, setDrafts] = useState({});
  const sequence = useRef(0);
  const edited = useRef(false);

  async function refresh() {
    const current = ++sequence.current;
    try {
      const result = await api('/asrs');
      if (current === sequence.current) { setState(result); setError(''); if (!edited.current) setWmsBase(result.wmsBase); }
    } catch (e) { if (current === sequence.current) setError(e.message); }
  }
  useEffect(() => {
    if (!active) return;
    let disposed = false, timer;
    const loop = async () => { await refresh(); if (!disposed) timer = setTimeout(loop, 2000); };
    loop();
    return () => { disposed = true; clearTimeout(timer); };
  }, [active]);

  async function act(path, body, message) {
    setError(''); setNotice('');
    try { ++sequence.current; const result = await post(path, body); if (result.clients) setState(result); if (message) setNotice(message); return result; }
    catch (e) { setError(e.message); return null; }
  }
  async function saveBase() {
    const result = await act(`/asrs/config?${q({ wmsBase })}`, undefined, 'WMS 地址已保存，下次回调或查询使用新地址。');
    if (result) { edited.current = false; setWmsBase(result.wmsBase); }
  }
  async function login(appId) {
    setLogins((v) => ({ ...v, [appId]: { busy: true } }));
    try { const r = await post(`/asrs/login?${q({ appId })}`); setLogins((v) => ({ ...v, [appId]: r })); refresh(); }
    catch (e) { setLogins((v) => ({ ...v, [appId]: { ok: false, response: e.message } })); }
  }
  async function seed() {
    for (const s of seedTasks()) await act(`/asrs/inject?${q({ appId: s.appId, api: s.api })}`, JSON.stringify(s.body));
    setNotice('已造 5 条测试任务。测试单号在 WMS 里不存在，回调会被拒绝；要真回调，把 BILL_NO 换成 WMS 里的真实单号。');
    refresh();
  }

  const clients = state?.clients || [];
  const warehousesOf = (appId) => clients.find((c) => c.appId === appId)?.warehouses || [];
  const tasks = (state?.tasks || []).filter((t) => filter === '全部' || t.api === filter);
  const draftOf = (task) => drafts[task.id] ?? callbackTemplate(task, warehousesOf(task.appId));
  const setDraft = (id, text) => setDrafts((v) => ({ ...v, [id]: text }));

  return <>
    <section className="panel asrs-panel">
      <div className="panel-heading"><div><h2>模拟立库服务</h2><p>WMS 的 wcs.asrs.clients[].base-url 指到这里（cs 配置默认 http://localhost:59693），XXL-JOB 推送的任务会出现在下方。</p></div><span className="badge">仅本地联调</span></div>
      <div className="asrs-server">
        <div className={`asrs-state ${state?.running ? 'on' : ''}`}><i/><div><strong>{state ? (state.running ? '运行中' : '已停止') : '连接中…'}</strong><span>{state?.address || 'http://127.0.0.1:59693'}</span></div>
          {state && (state.running
            ? <button className="refresh" onClick={() => act('/asrs/stop', undefined, '模拟立库已停止，WMS 推送会连接失败。')}>停止</button>
            : <button className="refresh primary" onClick={() => act('/asrs/start', undefined, '模拟立库已启动。')}>启动</button>)}</div>
        <label className="asrs-base"><span>WMS 地址（回调、查询、登录）</span><div><input value={wmsBase} onChange={(e) => { edited.current = true; setWmsBase(e.target.value); }} onKeyDown={(e) => e.key === 'Enter' && saveBase()} spellCheck={false}/><button className="refresh" onClick={saveBase}>保存</button></div></label>
      </div>
      {state?.error && <div className="alert error" role="alert">{state.error}</div>}
      {error && <div className="alert error" role="alert">{error}</div>}
      {notice && <div className="asrs-notice" role="status">{notice}</div>}
      <div className="asrs-clients">
        {clients.map((c) => {
          const l = logins[c.appId];
          return <article key={c.appId}>
            <div className="asrs-client-head"><h3>{c.appId}</h3>{c.loggedIn && <span className="asrs-pill ok">已登录</span>}</div>
            <dl><dt>仓库</dt><dd>{c.warehouses.join('、')}</dd><dt>成功码</dt><dd>{c.successCode}</dd><dt>接收路径</dt><dd className="asrs-paths">{c.paths.map((p) => <span key={p.path}><b>{p.api}</b>{p.path}</span>)}</dd></dl>
            <label className="asrs-mode"><span>收到任务时</span><select value={c.mode} onChange={(e) => act(`/asrs/mode?${q({ appId: c.appId, mode: e.target.value })}`)}>{MODES.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
            <button className="refresh" disabled={l?.busy} onClick={() => login(c.appId)}>{l?.busy ? '登录中…' : '鉴权测试（/wcs/auth/login）'}</button>
            {l && !l.busy && <pre className={`asrs-mini ${l.ok ? 'ok' : 'bad'}`}>{l.ok ? '登录成功\n' : '登录失败\n'}{pretty(l.response)}</pre>}
          </article>;
        })}
      </div>
    </section>

    <QueryPanel clients={clients} Icon={Icon}/>

    <section className="panel asrs-panel">
      <div className="panel-heading"><div><h2>收到的任务</h2><p>按接收路径识别立库和接口；同一立库、接口、单号重复下发会标出来，用来核对幂等。最多保留 200 条，重启服务后清空。</p></div>
        <div className="asrs-actions"><button className="refresh" onClick={seed}>造测试数据</button><button className="refresh" onClick={() => { setDrafts({}); act('/asrs/clear', undefined, '任务已清空。'); }}>清空</button></div></div>
      <div className="sql-segmented asrs-filter">{FILTERS.map((f) => <button key={f} className={filter === f ? 'selected' : ''} onClick={() => setFilter(f)}>{f === '全部' ? f : `${f} ${API_NAMES[f]}`}</button>)}</div>
      {!tasks.length && <div className="asrs-empty">还没有任务。在 WMS 触发 XXL-JOB（wcsInboundTaskPush / wcsTransferTaskPush / wcsItemStatusPush）或盘点下发，或点“造测试数据”。</div>}
      {tasks.map((t) => <TaskCard key={t.id} task={t} draft={draftOf(t)} setDraft={(text) => setDraft(t.id, text)} reset={() => setDrafts((v) => { const n = { ...v }; delete n[t.id]; return n; })}
        clients={clients} warehouses={warehousesOf(t.appId)} onDone={refresh}/>)}
    </section>
  </>;
}

function TaskCard({ task, draft, setDraft, reset, clients, warehouses, onDone }) {
  const callbackApi = CALLBACK_API[task.api];
  const [appId, setAppId] = useState(task.appId || clients[0]?.appId || '');
  const [barcode, setBarcode] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null);
  async function scan() {
    if (!barcode.trim()) return;
    setBusy('scan'); setMessage(null);
    try {
      const r = await post(`/asrs/query?${q({ appId, api: 'WCS002', value: barcode.trim() })}`);
      const view = unwrapBaseView(r.response);
      if (!view) throw new Error(`WCS002 未查到条码：${r.response}`);
      setDraft(fillScanned(draft, view, warehouses)); setBarcode('');
      setMessage({ ok: true, text: `已填入 ${view.INVENTORY_BATCH}（${view.ITEM_NO}，数量 ${view.PC_QTY ?? '—'}，状态 ${view.ITEM_STATUS ?? '—'}）` });
    } catch (e) { setMessage({ ok: false, text: e.message }); }
    finally { setBusy(''); }
  }
  async function send() {
    const problems = checkCallback(callbackApi, draft);
    if (problems.length && !window.confirm(`回调报文有以下问题，仍要发送吗？\n\n${problems.join('\n')}`)) return;
    setBusy('send'); setMessage(null);
    try {
      const r = await post(`/asrs/callback?${q({ task: task.id, api: callbackApi, appId })}`, draft);
      setMessage({ ok: r.ok, text: r.ok ? `${callbackApi} 回调成功。` : `${callbackApi} 回调未成功，见下方 WMS 返回。` });
      onDone();
    } catch (e) { setMessage({ ok: false, text: e.message }); }
    finally { setBusy(''); }
  }
  return <div className="asrs-task">
    <div className="asrs-task-head">
      <span className={`asrs-tag t${task.api}`}>{task.api} {API_NAMES[task.api] || ''}</span>
      <strong>{task.billNo || '（无单号）'}</strong>
      <span className="asrs-meta">{task.appId || '未识别立库'} · {task.time} · {task.source}</span>
      {task.repeat > 0 && <span className="asrs-pill warn">重复下发 第 {task.repeat + 1} 次</span>}
      <span className="asrs-meta right">{task.result}</span>
    </div>
    <div className={`asrs-cols ${callbackApi ? '' : 'single'}`}>
      <div><div className="asrs-label">收到的报文 <small>{task.path}</small></div><pre className="asrs-pre">{pretty(task.body)}</pre></div>
      {callbackApi && <div>
        <div className="asrs-label">回调 {callbackApi} {API_NAMES[callbackApi]} <small>可多次回调（陆续到货 / 部分下架）</small><button className="asrs-link" onClick={reset}>重置模板</button></div>
        <textarea className="asrs-editor" value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false}/>
        <div className="asrs-row">
          {callbackApi !== 'WCS009' && <><input placeholder="扫包装条码（WCS002 查询后填入）" value={barcode} onChange={(e) => setBarcode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && scan()}/><button className="refresh" disabled={busy !== ''} onClick={scan}>{busy === 'scan' ? '查询中…' : '扫码填入'}</button></>}
          <select value={appId} onChange={(e) => setAppId(e.target.value)} title="用哪个立库身份回调">{clients.map((c) => <option key={c.appId} value={c.appId}>{c.appId}</option>)}</select>
          <button className="refresh primary" disabled={busy !== ''} onClick={send}>{busy === 'send' ? '回调中…' : '回调 WMS'}</button>
        </div>
        {message && <div className={`asrs-msg ${message.ok ? 'ok' : 'bad'}`}>{message.text}</div>}
      </div>}
    </div>
    {task.callbacks.map((c, i) => <details key={i} className="asrs-callback" open={i === task.callbacks.length - 1}>
      <summary><span className={`asrs-pill ${c.ok ? 'ok' : 'bad'}`}>{c.ok ? '成功' : '失败'}</span>{c.time} · {c.api} · {c.appId} · HTTP {c.status || '—'}</summary>
      <div className="asrs-cols"><div><div className="asrs-label">请求 <small>{c.url}</small></div><pre className="asrs-pre">{pretty(c.request)}</pre></div><div><div className="asrs-label">WMS 返回</div><pre className="asrs-pre">{pretty(c.response)}</pre></div></div>
    </details>)}
  </div>;
}

function QueryPanel({ clients }) {
  const [appId, setAppId] = useState('');
  const [apiName, setApiName] = useState('WCS002');
  const [value, setValue] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const chosen = appId || clients[0]?.appId || '';
  async function run() {
    if (!value.trim()) return;
    setBusy(true);
    try { setResult(await post(`/asrs/query?${q({ appId: chosen, api: apiName, value })}`)); }
    catch (e) { setResult({ ok: false, response: e.message }); }
    finally { setBusy(false); }
  }
  return <section className="panel asrs-panel">
    <div className="panel-heading"><div><h2>立库查询 WMS</h2><p>以立库身份调用 WCS002 条码基本视图 / WCS001 物料信息，核对条码状态、批次和数量。</p></div></div>
    <div className="asrs-row asrs-query">
      <select value={chosen} onChange={(e) => setAppId(e.target.value)}>{clients.map((c) => <option key={c.appId} value={c.appId}>{c.appId}</option>)}</select>
      <select value={apiName} onChange={(e) => setApiName(e.target.value)}><option value="WCS002">WCS002 包装条码</option><option value="WCS001">WCS001 物料编码</option></select>
      <input placeholder={apiName === 'WCS002' ? '包装条码' : '物料编码'} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && run()}/>
      <button className="refresh primary" disabled={busy || !chosen} onClick={run}>{busy ? '查询中…' : '查询'}</button>
    </div>
    {result && <pre className={`asrs-pre asrs-result ${result.ok ? 'ok' : 'bad'}`}>{result.url ? `${result.url}  →  HTTP ${result.status}\n\n` : ''}{pretty(result.response)}</pre>}
  </section>;
}
