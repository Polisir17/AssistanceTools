import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { pretty } from './asrsTemplates';
import './asrs.css';
import './erp.css';

const MODES = [['success', '正常应答'], ['fail', '返回业务失败'], ['http500', 'HTTP 500'], ['timeout', '超时 20 秒'], ['custom', '自定义报文']];
const MODE_NAMES = Object.fromEntries(MODES);
const STYLE_HINTS = {
  LOGIN: '返回 Context.SessionId 与 KDSVCSessionId，WMS 拼成 Cookie。',
  STATUS_TRUE: 'ResponseStatus.IsSuccess = true，SuccessEntitys[0].Number 为生成的 ERP 单号。',
  STATUS_ONE: 'ResponseStatus.IsSuccess = 1（WMS 判断 "1"），SuccessMessages[0] 带 BillNo 与分录 Id。',
  RESULT: 'Result.ResponseStatus.IsSuccess = true，NeedReturnData[0].FEntity 原样回显请求分录并补 FEntryID。',
  MATERIAL: 'Data[0].BaseUnit = Pcs。',
  QUERY: '默认返回 []（查不到）。需要数据时切到“自定义报文”，填二维数组或对象数组。',
  MES: 'findItem 返回 {}，其余返回 []。'
};
const post = (path, body) => api(path, { method: 'POST', ...(body === undefined ? {} : { body, headers: { 'Content-Type': 'text/plain;charset=UTF-8' } }) });
const q = (params) => new URLSearchParams(params).toString();

/** 把 cs 配置里 kerp.* 的主机换成模拟 ERP 地址，方便直接粘贴到 application-cs.yml */
export function ymlSnippet(endpoints, address) {
  const lines = ['erp:', `  url: ${address}`, 'kerp:', '  type: cs'];
  const seen = new Set();
  for (const e of endpoints) for (const k of e.keys) {
    if (k.key === 'erp.url' || seen.has(k.key)) continue;
    seen.add(k.key);
    lines.push(`  ${k.key}: ${address}${k.path} #${k.note}`);
  }
  return lines.join('\n');
}

export default function ErpMock({ Icon, active }) {
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState(null);
  const sequence = useRef(0);

  async function refresh() {
    const current = ++sequence.current;
    try { const result = await api('/erp'); if (current === sequence.current) { setState(result); setError(''); } }
    catch (e) { if (current === sequence.current) setError(e.message); }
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
    try { ++sequence.current; const result = await post(path, body); if (result.endpoints) setState(result); if (message) setNotice(message); return result; }
    catch (e) { setError(e.message); return null; }
  }

  const endpoints = state?.endpoints || [];
  const address = state?.address || 'http://127.0.0.1:1234';
  const snippet = useMemo(() => ymlSnippet(endpoints, address), [endpoints, address]);
  const requests = (state?.requests || []).filter((r) => (!filter || r.endpointId === filter) && (!search.trim() || `${r.billNo} ${r.formId} ${r.path}`.toLowerCase().includes(search.trim().toLowerCase())));
  async function copySnippet() {
    try { await navigator.clipboard.writeText(snippet); setNotice('已复制，粘贴到 application-cs.yml 替换 erp.url 和 kerp 段后重启 WMS。'); }
    catch { setError('剪贴板不可用，请手动选中复制。'); }
  }

  return <>
    <section className="panel asrs-panel">
      <div className="panel-heading"><div><h2>模拟 ERP 服务</h2><p>模拟金蝶 K3Cloud WebAPI。WMS 的 kerp.* 指到这里即可在本地走通登录、单据保存、下推、锁库等流程，ERP 单号由模拟服务生成。</p></div><span className="badge">仅本地联调</span></div>
      <div className="asrs-server">
        <div className={`asrs-state ${state?.running ? 'on' : ''}`}><i/><div><strong>{state ? (state.running ? '运行中' : '已停止') : '连接中…'}</strong><span>{address}</span></div>
          {state && (state.running
            ? <button className="refresh" onClick={() => act('/erp/stop', undefined, '模拟 ERP 已停止，WMS 调用会连接失败。')}>停止</button>
            : <button className="refresh primary" onClick={() => act('/erp/start', undefined, '模拟 ERP 已启动。')}>启动</button>)}</div>
        <div className="erp-all"><span>全部接口切换为</span><div>{MODES.filter(([v]) => v !== 'custom').map(([v, n]) => <button key={v} className="refresh" onClick={() => act(`/erp/all?${q({ mode: v })}`, undefined, `全部接口已切换为：${n}`)}>{n}</button>)}</div></div>
      </div>
      {state?.error && <div className="alert error" role="alert">{state.error}</div>}
      {error && <div className="alert error" role="alert">{error}</div>}
      {notice && <div className="asrs-notice" role="status">{notice}</div>}
      <details className="erp-yml">
        <summary><Icon name="file" size={15}/>WMS 配置（application-cs.yml）<span>cs 配置里 erp.url 已是 http://127.0.0.1:1234；kerp.* 需要把内网 ERP 地址换成模拟地址</span></summary>
        <div className="erp-yml-body"><pre className="asrs-pre">{snippet}</pre><button className="refresh primary" onClick={copySnippet}>复制配置</button></div>
      </details>
    </section>

    <section className="panel asrs-panel">
      <div className="panel-heading"><div><h2>接口与应答</h2><p>按请求路径识别接口（不区分大小写）。同一路径被多个配置项共用时，应答方式一起生效。</p></div></div>
      <div className="erp-endpoints">{endpoints.map((e) => <EndpointCard key={e.id} endpoint={e} act={act}/>)}</div>
    </section>

    <section className="panel asrs-panel">
      <div className="panel-heading"><div><h2>收到的请求</h2><p>最多保留 300 条，重启服务后清空。同一接口、同一单号已成功推送过的会标出“重复推送”，用来核对幂等。</p></div>
        <div className="asrs-actions"><button className="refresh" onClick={() => { setOpenId(null); act('/erp/clear', undefined, '请求记录已清空。'); }}>清空</button></div></div>
      <div className="asrs-row erp-filter">
        <select value={filter} onChange={(e) => setFilter(e.target.value)}><option value="">全部接口</option>{endpoints.map((e) => <option key={e.id} value={e.id}>{e.label}（{e.count}）</option>)}</select>
        <input placeholder="按单号 / FormId / 路径筛选" value={search} onChange={(e) => setSearch(e.target.value)}/>
      </div>
      {!requests.length && <div className="asrs-empty">还没有请求。在 WMS 里做一次过账 / 推送 ERP 的操作，请求会出现在这里。</div>}
      {requests.map((r) => <RequestRow key={r.id} request={r} open={openId === r.id} toggle={() => setOpenId(openId === r.id ? null : r.id)}/>)}
    </section>
  </>;
}

function EndpointCard({ endpoint: e, act }) {
  const [fail, setFail] = useState(e.failMessage);
  const [custom, setCustom] = useState(e.customBody);
  const [preview, setPreview] = useState(null);
  const dirtyFail = fail !== e.failMessage;
  const dirtyCustom = custom !== e.customBody;
  useEffect(() => { if (!dirtyFail) setFail(e.failMessage); }, [e.failMessage]);
  useEffect(() => { if (!dirtyCustom) setCustom(e.customBody); }, [e.customBody]);
  async function showPreview() {
    if (preview) { setPreview(null); return; }
    try { const r = await post(`/erp/preview?${q({ id: e.id })}`, ''); setPreview(r.response); } catch (err) { setPreview(err.message); }
  }
  return <article className={`erp-endpoint mode-${e.mode}`}>
    <div className="asrs-client-head"><h3>{e.label}</h3>{e.count > 0 && <span className="asrs-pill ok">{e.count} 次</span>}{e.mode !== 'success' && <span className="asrs-pill warn">{MODE_NAMES[e.mode]}</span>}</div>
    <code className="erp-service">{e.service}</code>
    <div className="erp-keys">{e.keys.map((k) => <span key={k.key} title={k.path}><b>{k.key}</b>{k.note}</span>)}</div>
    <p className="erp-hint">{STYLE_HINTS[e.style]}</p>
    <label className="asrs-mode"><span>收到请求时</span><select value={e.mode} onChange={(ev) => { setPreview(null); act(`/erp/config?${q({ id: e.id, mode: ev.target.value })}`); }}>{MODES.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
    {e.mode === 'fail' && <div className="asrs-row erp-inline"><input value={fail} onChange={(ev) => setFail(ev.target.value)} placeholder="Errors[0].Message"/><button className="refresh" disabled={!dirtyFail} onClick={() => act(`/erp/config?${q({ id: e.id, failMessage: fail })}`, undefined, `${e.label}：失败原因已保存。`)}>保存</button></div>}
    {e.mode === 'custom' && <div className="erp-custom"><textarea className="asrs-editor" value={custom} onChange={(ev) => setCustom(ev.target.value)} spellCheck={false} placeholder="原样返回的报文（HTTP 200）"/><button className="refresh primary" disabled={!dirtyCustom} onClick={() => act(`/erp/config?${q({ id: e.id, custom: '1' })}`, custom, `${e.label}：自定义报文已保存。`)}>保存报文</button></div>}
    <button className="asrs-link erp-preview-toggle" onClick={showPreview}>{preview ? '收起应答示例' : '查看应答示例'}</button>
    {preview !== null && <pre className="asrs-pre erp-preview">{pretty(preview)}</pre>}
  </article>;
}

function RequestRow({ request: r, open, toggle }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open || detail) return;
    api(`/erp/request?${q({ id: r.id })}`).then(setDetail).catch((e) => setError(e.message));
  }, [open]);
  const failed = !r.ok;
  return <div className={`asrs-task erp-request ${open ? 'open' : ''}`}>
    <button className="erp-request-head" onClick={toggle} aria-expanded={open}>
      <span className={`asrs-pill ${failed ? 'bad' : 'ok'}`}>{r.status === 200 ? (failed ? MODE_NAMES[r.mode] || '失败' : '成功') : `HTTP ${r.status}`}</span>
      <span className="erp-label">{r.label}</span>
      <strong>{r.billNo || '（无单号）'}</strong>
      {r.formId && <span className="asrs-meta">{r.formId}</span>}
      {r.repeat > 0 && <span className="asrs-pill warn">重复推送 第 {r.repeat + 1} 次</span>}
      <span className="asrs-meta right">{r.time} · {r.method} · {(r.requestSize / 1024).toFixed(1)} KB · {r.cookie}</span>
    </button>
    {open && <div className="erp-request-body">
      <div className="asrs-label"><small>{r.path}{r.query ? `?${r.query}` : ''}</small></div>
      {error && <div className="asrs-msg bad">{error}</div>}
      {!detail && !error && <div className="asrs-msg">加载中…</div>}
      {detail && <div className="asrs-cols"><div><div className="asrs-label">WMS 请求</div><pre className="asrs-pre">{pretty(detail.request) || '（空）'}</pre></div><div><div className="asrs-label">模拟 ERP 应答</div><pre className="asrs-pre">{pretty(detail.response) || '（空）'}</pre></div></div>}
    </div>}
  </div>;
}
