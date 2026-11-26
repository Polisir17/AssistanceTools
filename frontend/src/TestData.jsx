import React, { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { pretty } from './asrsTemplates';
import { CHAINS, DELIVERY_PREFIX, batchStamp, billNo, buildRequests, cleanupSql, judge, parseLines, precheckSql, validate, verifySql } from './testDataTemplates';
import './asrs.css';
import './testdata.css';

const STORE_KEY = 'ops.testData';
const DEFAULTS = {
  picking: { count: '3', createBy: 'TEST', planOrder: '', mainOrder: '', warehouse: '', workshop: 'BM000052', workProcedure: 'TEST', factoryCode: '100', lines: '' },
  returning: { count: '3', createBy: 'TEST', planOrder: '', warehouse: '', classProcess: 'TEST', reportType: '1', isLineSide: 'N', lines: '' },
  production: { count: '3', createBy: 'TEST', signboard: 'PB', planOrder: '', workshop: '', warehouse: '', unit: '', qualityGrade: 'A', factoryCode: '100', lines: '' },
  shipping: { count: '3', createBy: 'TEST', customerCode: 'TEST01', customerName: '测试客户01', billType: 'FHTZD01', warehouse: '', lines: '' },
  purchase: { count: '3', createBy: 'TEST', supplierCode: '', warehouse: '', orderType: 'CGDD01_SYS', packQty: '', factoryCode: '100', lines: '' }
};
const FIELDS = {
  picking: [['planOrder', '工单号 planOrder', '测试库 M_SHOP_ORDER 已有的工单'], ['mainOrder', '主工单 mainOrder', '留空同工单号'], ['warehouse', '领料仓库 ofSubWarehouse', '线边仓，调拨的目标仓'], ['workshop', '车间 workshop'], ['workProcedure', '工序 workProcedure']],
  returning: [['planOrder', '工单号 planOrder', '测试库 M_SHOP_ORDER 已有的工单'], ['warehouse', '退料仓库 subWarehouseCode'], ['classProcess', '班组工序 classProcess'],
    ['reportType', '退料类型', '', [['1', '1 良品退料'], ['2', '2 来料不良退料'], ['3', '3 作业不良退料']]],
    ['isLineSide', '退线边仓', '选「是」会自动上架进库存，清理 SQL 删不干净', [['N', '否'], ['Y', '是（自动上架）']]]],
  production: [['signboard', '汇报类型 signboard', '', [['PB', 'PB 箱码（snType 2）'], ['SFC', 'SFC 栈板→箱（snType 3/2）']]], ['planOrder', '工单号 planOrder', '测试库 M_SHOP_ORDER 已有且有 ITEM_ID'], ['workshop', '车间 workshop', 'M_WORK_CENTER 编码，可留空'],
    ['warehouse', '子仓 subWarehouseCode', '只存 WMS_ITEMS，可留空'], ['unit', '单位 unit', '标签单位'], ['qualityGrade', '品级 qualityGrade']],
  shipping: [['customerCode', '客户编码'], ['customerName', '客户名称'], ['billType', '通知单类型', '', [['FHTZD01', 'FHTZD01 标准'], ['FHTZD06', 'FHTZD06 废料销售']]], ['warehouse', '发货仓库 SUB_WAREHOUSE_CODE', '选有库存的仓库']],
  purchase: [['supplierCode', '供应商编码', '测试库 M_VENDOR 已有的'], ['warehouse', '收货仓库 toWarehouseCode'], ['orderType', '采购订单类型', 'CGDD01_SYS 为推断的标准采购'], ['packQty', '每包数量', '按此拆条码，留空一行一个条码']]
};
const LINE_HINT = {
  picking: '每行：物料编码 数量\n例：CCB-00000048-30109 100',
  returning: '每行：物料编码 数量 [批次]\n例：CCB-00000048-30109 10 LOT001',
  production: '每行：物料编码 数量 [每箱数量]，数量要整数\n例：CCC-00000001-10001 200 50（拆 4 箱）',
  shipping: '每行：物料编码 数量\n例：CCB-00000048-30109 800',
  purchase: '每行：物料编码 数量\n例：CCA-00028734-10922 500'
};
const post = (path, body) => api(path, { method: 'POST', body, headers: { 'Content-Type': 'text/plain;charset=UTF-8' } });
const DEFAULT_URLS = { esb: 'http://localhost:82/uinfor-esb/graph/execute', mes: 'http://localhost:82/uinfor-mes/graph/execute' };

function loadStore() {
  try { return JSON.parse(window.localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
}

export default function TestData({ Icon, active }) {
  const stored = useRef(loadStore()).current;
  const [chain, setChain] = useState(stored.chain || 'picking');
  const [configs, setConfigs] = useState(() => {
    const c = {};
    for (const k of Object.keys(DEFAULTS)) c[k] = { ...DEFAULTS[k], ...(stored.configs?.[k] || {}) };
    return c;
  });
  const [urls, setUrls] = useState({ ...DEFAULT_URLS, ...(stored.urls || {}) });
  const [run, setRun] = useState(null);
  const [sqlTab, setSqlTab] = useState('precheck');
  const [notice, setNotice] = useState('');
  const stop = useRef(false);
  const cfg = configs[chain];
  const busy = run?.running;

  useEffect(() => {
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify({ chain, configs, urls })); } catch { /* 隐私模式 */ }
  }, [chain, configs, urls]);

  const set = (key, value) => setConfigs((all) => ({ ...all, [chain]: { ...all[chain], [key]: value } }));
  const problems = validate(chain, cfg);
  const lineCount = parseLines(cfg.lines).rows.length;
  const preview = problems.length ? null : buildRequests(chain, cfg, batchStamp(new Date()), 1, new Date());
  // SQL 用最近一次造数的批次；还没造过就用前缀全量
  const like = run?.chain === chain ? `${CHAINS[chain].prefix}${run.stamp}-%` : `${CHAINS[chain].prefix}%`;
  const sql = sqlTab === 'precheck' ? precheckSql(chain, cfg) : sqlTab === 'verify' ? verifySql(chain, like) : cleanupSql(chain, like);

  async function start() {
    if (problems.length) return;
    const now = new Date();
    const stamp = batchStamp(now);
    if (run && run.stamp === stamp && run.chain === chain && !window.confirm('同一分钟内已经造过一批，单号会重复（发货通知会被覆盖、多出销售发货单）。仍要继续吗？')) return;
    const count = Number(cfg.count);
    const snapshot = { ...cfg };
    const docs = [];
    for (let seq = 1; seq <= count; seq++) docs.push({ ...buildRequests(chain, snapshot, stamp, seq, now), results: [], state: 'wait' });
    stop.current = false;
    setNotice('');
    setRun({ chain, stamp, docs, running: true });
    for (let i = 0; i < docs.length; i++) {
      if (stop.current) break;
      const doc = docs[i];
      doc.state = 'running';
      setRun((r) => ({ ...r, docs: [...docs] }));
      let ok = true;
      for (const step of doc.steps) {
        const body = JSON.stringify(step.body);
        let result;
        try {
          const r = await post(`/testdata/push?${new URLSearchParams({ url: urls[step.target].trim() })}`, body);
          result = { ...judge(r.status, r.response), name: step.name, url: r.url, status: r.status, ms: r.ms, request: body, response: r.response };
        } catch (e) { result = { ok: false, msg: e.message, name: step.name, request: body, response: '' }; }
        doc.results.push(result);
        if (!result.ok) { ok = false; break; }
      }
      doc.state = ok ? 'ok' : 'fail';
      setRun((r) => ({ ...r, docs: [...docs] }));
    }
    const done = docs.filter((d) => d.state === 'ok').length;
    const failed = docs.filter((d) => d.state === 'fail').length;
    setRun((r) => ({ ...r, docs: [...docs], running: false }));
    setNotice(`${stop.current ? '已停止。' : '完成。'}成功 ${done} 张，失败 ${failed} 张${stop.current ? `，未推 ${docs.length - done - failed} 张` : ''}。下方 SQL 已切到本批 ${CHAINS[chain].prefix}${stamp}-%。`);
    setSqlTab('verify');
  }
  async function copy(text, what) {
    try { await navigator.clipboard.writeText(text); setNotice(`已复制${what}。`); }
    catch { setNotice('剪贴板不可用，请手动选中复制。'); }
  }
  const okNos = run?.chain === chain ? run.docs.filter((d) => d.state === 'ok').map((d) => d.billNo) : [];

  return <>
    <section className="panel asrs-panel td-panel">
      <div className="panel-heading"><div><h2>批量造单据</h2><p>按链路拼报文，逐张调 WMS 的 ERP / MES 推送接口（/uinfor-esb、/uinfor-mes，免登录），WMS 自己带出下游单据。只造到源头单据，后面的拣货、收货、过账在 WMS / PDA 上手工做。工具不连数据库，主数据先用「前置检查」SQL 在测试库查好再填。</p></div><span className="badge">仅测试库</span></div>
      <div className="td-top">
        {[['esb', 'ERP 推送接口（发货通知、采购订单、送货单）'], ['mes', 'MES 推送接口（生产领料、生产退料、生产入库汇报）']].map(([k, label]) => <label key={k} className="asrs-base"><span>{label}</span><input value={urls[k]} placeholder={DEFAULT_URLS[k]} onChange={(e) => setUrls((u) => ({ ...u, [k]: e.target.value }))} spellCheck={false} disabled={busy}/></label>)}
      </div>
      <div className="sql-segmented td-chains">{Object.entries(CHAINS).map(([k, c]) => <button key={k} className={chain === k ? 'selected' : ''} disabled={busy} onClick={() => setChain(k)}>{c.name}</button>)}</div>
      <div className="td-flow">{chain === 'picking' ? 'MES PRODUCTION_PICKUP_REPLENISHMENT（orderType=C01）→ SCLL 生产领料单 + CKDB 直接调拨单'
        : chain === 'returning' ? 'MES PRODUCTION_RETURN → SCTL 生产退料单（状态 1）'
        : chain === 'production' ? 'MES PRODUCTIONREPORTFORM → WMS_ITEMS / WMS_LABELS + Z_INV_PRINT 标签 + S1 生产入库单（状态 N），拿标签去 PDA 入库上架'
        : chain === 'shipping' ? 'ERP SHIPPING_NOTICE → 发货通知单 Z_INV_SALE_OUT + 自动生成 S2 销售发货单'
        : `ERP PURCHASE_ORDER 采购订单（${CHAINS.purchase.prefix}…）→ ERP DELIVERY_ORDER 送货单（${DELIVERY_PREFIX}…）生成条码，拿条码去 PDA 收货`}</div>
      <div className="td-form">
        <div className="td-fields">
          <label><span>单据数量</span><input type="number" min="1" max="200" value={cfg.count} onChange={(e) => set('count', e.target.value)} disabled={busy}/></label>
          <label><span>创建人 createBy</span><input value={cfg.createBy} onChange={(e) => set('createBy', e.target.value)} disabled={busy}/></label>
          {FIELDS[chain].map(([key, label, hint, options]) => <label key={key}><span>{label}</span>
            {options ? <select value={cfg[key]} onChange={(e) => set(key, e.target.value)} disabled={busy}>{options.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>
              : <input value={cfg[key]} onChange={(e) => set(key, e.target.value)} disabled={busy} spellCheck={false}/>}
            {hint && <small>{hint}</small>}</label>)}
        </div>
        <label className="td-lines"><span>物料明细（每张单据都用这些行，{lineCount} 行）</span><textarea className="asrs-editor" value={cfg.lines} placeholder={LINE_HINT[chain]} onChange={(e) => set('lines', e.target.value)} disabled={busy} spellCheck={false}/></label>
      </div>
      <div className="td-numbering">单号规则：<code>{billNo(CHAINS[chain].prefix, 'yyMMddHHmm', 1)}</code>{chain === 'purchase' && <>，送货单 <code>{billNo(DELIVERY_PREFIX, 'yyMMddHHmm', 1)}</code>，条码 <code>送货单号-行号-序号</code></>}；ERP 分录 ID 用负数。</div>
      {problems.length > 0 && <ul className="td-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      <div className="asrs-row td-actions">
        {busy ? <button className="refresh" onClick={() => { stop.current = true; }}>停止（推完当前这张）</button>
          : <button className="refresh primary" disabled={problems.length > 0 || !urls.esb.trim() || !urls.mes.trim()} onClick={start}>开始造数（{Number(cfg.count) || 0} 张）<Icon name="arrow" size={15}/></button>}
        {preview && <details className="td-preview"><summary>预览第 1 张报文</summary>{preview.steps.map((s) => <div key={s.name}><div className="asrs-label">{s.name} <small>{s.target === 'esb' ? '/uinfor-esb/graph/execute' : '/uinfor-mes/graph/execute'}</small></div><pre className="asrs-pre">{JSON.stringify(s.body, null, 2)}</pre></div>)}</details>}
      </div>
      {notice && <div className="asrs-notice" role="status">{notice}</div>}
    </section>

    {run && <section className="panel asrs-panel td-panel">
      <div className="panel-heading"><div><h2>推送结果 · {CHAINS[run.chain].name}</h2><p>批次 {run.stamp} · {urls[CHAINS[run.chain].target]} · 每张单据单独推送，失败的不影响后面的。</p></div>
        {okNos.length > 0 && <button className="refresh" onClick={() => copy(okNos.join('\n'), `成功的 ${okNos.length} 个单号`)}>复制成功单号</button>}</div>
      <div className="td-results">{run.docs.map((d) => <details key={d.billNo} className={`td-doc ${d.state}`}>
        <summary><span className={`asrs-pill ${d.state === 'ok' ? 'ok' : d.state === 'fail' ? 'bad' : 'warn'}`}>{({ wait: '等待', running: '推送中', ok: '成功', fail: '失败' })[d.state]}</span><strong>{d.billNo}</strong>
          <span className="td-msg">{d.results.map((r) => `${r.name}：${r.msg}`).join('；')}</span></summary>
        {d.results.map((r, i) => <div key={i} className="asrs-cols td-io"><div><div className="asrs-label">{r.name} 请求 <small>{r.url}</small></div><pre className="asrs-pre">{pretty(r.request)}</pre></div><div><div className="asrs-label">WMS 返回 <small>HTTP {r.status ?? '—'}{r.ms != null ? ` · ${r.ms} ms` : ''}</small></div><pre className="asrs-pre">{pretty(r.response)}</pre></div></div>)}
      </details>)}</div>
    </section>}

    <section className="panel asrs-panel td-panel">
      <div className="panel-heading"><div><h2>配套 SQL</h2><p>在测试库自己执行。核对 / 清理默认针对最近一批（{like}）；还没造过时是该链路的全部测试单据。</p></div><button className="refresh" onClick={() => copy(sql, ' SQL')}>复制</button></div>
      <div className="sql-segmented td-chains">{[['precheck', '前置检查'], ['verify', '核对'], ['cleanup', '清理']].map(([k, n]) => <button key={k} className={sqlTab === k ? 'selected' : ''} onClick={() => setSqlTab(k)}>{n}</button>)}</div>
      <pre className="asrs-pre td-sql">{sql}</pre>
    </section>
  </>;
}
