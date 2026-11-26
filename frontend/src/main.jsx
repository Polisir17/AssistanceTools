import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, operation, exportPrepared } from './api';
import SqlAssistant from './SqlAssistant';
import JsonAssistant from './JsonAssistant';
import WmsPackages from './WmsPackages';
import AsrsMock from './AsrsMock';
import ErpMock from './ErpMock';
import TextDiff from './TextDiff';
import TestData from './TestData';
import './styles.css';

function Icon({ name, size = 20 }) {
  const paths = { grid: <><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></>, file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h5"/></>, clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>, upload: <><path d="M12 16V3m-5 5 5-5 5 5M4 16v4h16v-4"/></>, copy: <><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/></>, download: <><path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/></>, check: <path d="m5 12 4 4L19 6"/>, arrow: <path d="M5 12h14m-5-5 5 5-5 5"/>, database: <><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/></>, layers: <><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5M3 17.5l9 5 9-5"/></>, terminal: <><rect x="2" y="4" width="20" height="16" rx="3"/><path d="m6 8 4 4-4 4m7 0h4"/></>, diff: <><rect x="3" y="3" width="7.5" height="18" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="18" rx="1.5"/><path d="M5.5 8h2.5M5.5 12h2.5M16 10h2.5M16 14h2.5"/></>, data: <><path d="M4 6h16M4 12h10M4 18h7"/><path d="M18 14v7m-3.5-3.5h7"/></>, erp: <><path d="M3 21V8l9-5 9 5v13"/><path d="M8 21v-7h8v7M8 11h.01M12 11h.01M16 11h.01"/></> };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name] || paths.file}</svg>;
}
const LOCAL_PAGES = ['sql', 'json', 'wms', 'asrs', 'erp', 'diff', 'data'];
const SHOW_FILES_KEY = 'ops.showFiles';
function readShowFiles() { try { return window.localStorage.getItem(SHOW_FILES_KEY) === '1'; } catch { return false; } }
function App() {
  const [showFiles, setShowFiles] = useState(readShowFiles);
  const [page, setPage] = useState(() => {
    const hash = window.location.hash.slice(1);
    if (LOCAL_PAGES.includes(hash) || hash === 'history') return hash;
    return readShowFiles() ? 'files' : 'sql';
  });
  const local = LOCAL_PAGES.includes(page);
  function toggleFiles() {
    const next = !showFiles;
    setShowFiles(next);
    try { window.localStorage.setItem(SHOW_FILES_KEY, next ? '1' : '0'); } catch { /* 隐私模式下不记住 */ }
    if (next) setPage('files');
    else if (page === 'files') setPage('sql');
  }
  const [health, setHealth] = useState(null);
  const [backendError, setBackendError] = useState('');
  const [processed, setProcessed] = useState(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('先导入文件；点击导出时才启动自建 notepad.exe 进程读取内容。');
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState('');
  const [history, setHistory] = useState([]);
  const [historyError, setHistoryError] = useState('');
  async function loadHealth() {
    try { setHealth(await api('/health')); setBackendError(''); }
    catch (e) { setHealth(null); setBackendError(e.message); }
  }
  async function loadHistory() {
    try { const result = await api('/history'); setHistory(result.records || []); setHistoryError(result.message || ''); }
    catch (e) { setHistoryError(e.message); }
  }
  useEffect(() => { if (local) return; loadHealth(); const timer = setInterval(loadHealth, 10000); return () => clearInterval(timer); }, [page]);
  useEffect(() => { if (page === 'history') loadHistory(); }, [page]);
  useEffect(() => {
    const prevent = (event) => { if (busy) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', prevent); return () => window.removeEventListener('beforeunload', prevent);
  }, [busy]);
  async function run() {
    setBusy('selecting'); setError(false); setSaved(''); setProcessed(null);
    setMessage('请在系统对话框中选择要导入的文件…');
    try {
      const result = await operation('/files/import', (job) => { setBusy(job.stage || 'selecting'); if (job.message) setMessage(job.message); });
      if (result.status === 'cancelled') setMessage(result.message || '已取消操作，可以重新选择文件。');
      else { setProcessed(result); setMessage(result.message || '文件已导入，可以点击导出。'); }
      if (result.databaseWarning) setMessage((current) => `${current} ${result.databaseWarning}`);
    } catch (e) { setError(true); setMessage(e.message); }
    finally { setBusy(''); loadHealth(); }
  }
  async function exportFile() {
    setBusy('exporting'); setError(false); setMessage('正在导出到指定目录…');
    try {
      const result = await exportPrepared(processed.sessionId, (path) => window.confirm(`同名文件已存在：\n${path}\n\n是否覆盖此文件？`), api, (job) => { if (job.message) setMessage(job.message); });
      if (result.status === 'cancelled') setMessage(result.message);
      else { setSaved(result.path); setProcessed((current) => ({ ...current, ...result })); setMessage(result.message || '文件已导出。'); }
      if (result.databaseWarning) setMessage((current) => `${current} ${result.databaseWarning}`);
    } catch (e) { setError(true); setMessage(e.message); }
    finally { setBusy(''); loadHealth(); }
  }
  const available = Boolean(health?.windows) && !busy && !health?.busy;
  const dbOnline = health?.databaseConnected;
  const exportDirectory = health?.exportDirectory || 'E:\\code\\hello_world\\tempFile';
  const pageDetails = {
    files: { title: '文件处理', eyebrow: 'FILE WORKFLOW', description: '导出时启动自建 notepad.exe 读取进程，Java 按字节写入文件。' },
    sql: { title: 'SQL 小助手', eyebrow: 'SQL ASSISTANT', description: '把零散的条码整理成 SQL 列表，少一点重复操作。' },
    json: { title: 'JSON 报文', eyebrow: 'JSON WORKSPACE', description: '格式化大报文，搜索键和值，按层级查看内容。' },
    wms: { title: 'WMS 一键打包', eyebrow: 'WMS BUILD', description: 'WMS 测试包与 APP Debug 包，一键构建并保存到本机。' },
    asrs: { title: '立库 Mock', eyebrow: 'ASRS MOCK', description: '模拟立库接收 WMS 下发的任务，以立库身份回调和查询 WMS。' },
    erp: { title: 'ERP Mock', eyebrow: 'ERP MOCK', description: '模拟金蝶 K3Cloud，接收 WMS 的登录、单据保存、下推和锁库请求，按 WMS 的解析方式应答。' },
    diff: { title: '文本比对', eyebrow: 'TEXT COMPARE', description: '左右对照比较两段大文本，逐行对齐并标出行内变化，支持忽略空白、大小写和空行。' },
    data: { title: '批量造测试数据', eyebrow: 'TEST DATA', description: '按业务链路批量调 WMS 推送接口造源头单据，附前置检查、核对和清理 SQL。' },
    history: { title: '操作记录', eyebrow: 'ACTIVITY LOG', description: '查看保存在 hello_world 数据库中的文件处理记录。' }
  }[page];
  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-icon"><Icon name="terminal" size={23}/></div><div><strong>运维小工具</strong><span>OPS WORKSPACE</span></div></div>
      <button className={`files-switch ${showFiles ? 'on' : ''}`} role="switch" aria-checked={showFiles} onClick={toggleFiles} title={showFiles ? '点击隐藏文件处理' : '点击显示文件处理'}><Icon name="file" size={15}/><span>文件处理</span><i/></button>
      <div className="nav-label">工作空间</div>
      <nav>{showFiles && <button className={page === 'files' ? 'active' : ''} onClick={() => setPage('files')}><Icon name="file"/>文件处理<span className="nav-tag">01</span></button>}<button className={page === 'sql' ? 'active' : ''} onClick={() => setPage('sql')}><Icon name="terminal"/>SQL 小助手<span className="nav-tag">02</span></button><button className={page === 'json' ? 'active' : ''} onClick={() => setPage('json')}><Icon name="grid"/>JSON 报文<span className="nav-tag">03</span></button><button className={page === 'wms' ? 'active' : ''} onClick={() => setPage('wms')}><Icon name="download"/>WMS 一键打包<span className="nav-tag">04</span></button><button className={page === 'asrs' ? 'active' : ''} onClick={() => setPage('asrs')}><Icon name="layers"/>立库 Mock<span className="nav-tag">05</span></button><button className={page === 'erp' ? 'active' : ''} onClick={() => setPage('erp')}><Icon name="erp"/>ERP Mock<span className="nav-tag">06</span></button><button className={page === 'diff' ? 'active' : ''} onClick={() => setPage('diff')}><Icon name="diff"/>文本比对<span className="nav-tag">07</span></button><button className={page === 'data' ? 'active' : ''} onClick={() => setPage('data')}><Icon name="data"/>批量造数<span className="nav-tag">08</span></button><button className={page === 'history' ? 'active' : ''} onClick={() => setPage('history')}><Icon name="clock"/>操作记录</button></nav>
      <div className="sidebar-bottom"><div className="local-tag"><i/>本机运行</div><p>React 18 · Java 1.8<br/>Windows 文件读取进程</p><span className="version">v1.0.0</span></div>
    </aside>
    <div className="workspace">
      <header><div className="breadcrumb">工作空间 <span>/</span><strong>{pageDetails.title}</strong></div><div className={`connection ${local || health ? 'online' : ''}`}><i/>{page === 'sql' || page === 'json' ? '本地格式化' : page === 'wms' ? '本机打包' : page === 'asrs' ? '立库联调' : page === 'erp' ? 'ERP 联调' : page === 'diff' ? '本地比对' : page === 'data' ? '测试库造数' : health ? '服务已连接' : '服务未连接'}</div></header>
      <main>
        <div className="page-top"><div><div className="eyebrow">{pageDetails.eyebrow}</div><h1>{pageDetails.title}</h1><p>{pageDetails.description}</p></div><span className="environment"><Icon name="terminal" size={15}/>{page === 'sql' || page === 'json' || page === 'diff' ? '本地即时转换' : '本地工作环境'}</span></div>
        {!local && <>
          {!health && <div className="alert error">{backendError || '正在连接 Java 后端…'} 请确认后端运行在 127.0.0.1:8333。<button onClick={loadHealth}>重试连接</button></div>}
          {health && !health.windows && <div className="alert error">文件读取进程需要在 Windows 本机运行。</div>}
          <div className="overview"><div><span className="overview-icon"><Icon name="file"/></span><div><span>处理方式</span><strong>导入文件 · 点击导出</strong></div></div><div><span className="overview-icon"><Icon name="check"/></span><div><span>导出方式</span><strong>固定目录 · 重名确认</strong></div></div><div><span className="overview-icon"><Icon name="database"/></span><div><span>MySQL · hello_world</span><strong className={dbOnline ? 'green-text' : 'muted'}>{dbOnline ? '已连接' : '等待配置 / 连接'}</strong></div></div></div>
        </>}
        <div hidden={page !== 'sql'}><SqlAssistant Icon={Icon}/></div>
        <div hidden={page !== 'json'}><JsonAssistant Icon={Icon}/></div>
        <div hidden={page !== 'wms'}><WmsPackages Icon={Icon} active={page === 'wms'}/></div>
        <div hidden={page !== 'asrs'}><AsrsMock Icon={Icon} active={page === 'asrs'}/></div>
        <div hidden={page !== 'erp'}><ErpMock Icon={Icon} active={page === 'erp'}/></div>
        <div hidden={page !== 'diff'}><TextDiff Icon={Icon} active={page === 'diff'}/></div>
        <div hidden={page !== 'data'}><TestData Icon={Icon} active={page === 'data'}/></div>
        {page === 'files' ? <>
          <section className="panel"><div className="panel-heading"><div><h2>文件自动处理</h2><p>导出时启动自建 notepad.exe 进程读取内容</p></div><span className="badge">本机文件处理</span></div>
            <div className="one-click-workflow"><div className="auto-icon"><Icon name="copy" size={36}/></div><h3>导入文件，点击导出</h3><p>导入只记录文件路径。点击导出后，启动项目自带的 notepad.exe 读取原文件，再由 Java 按字节写入原文件名copy.原后缀。</p><button disabled={!available} onClick={run} className="process-button">{busy && busy !== 'exporting' ? '正在处理…' : '导入文件'}<Icon name="arrow" size={18}/></button><small>单文件上限 500 MB · 后台读取，无弹窗</small></div>
            <div className="export-directory"><Icon name="download" size={16}/><span>导出目录：<strong>{exportDirectory}</strong></span></div>
            {processed && <div className="selected-file"><span className="selected-icon"><Icon name="file" size={25}/></span><div><strong>{processed.outputName}</strong><p>{Number(processed.outputSize || processed.size).toLocaleString()} 字节<span>·</span>{processed.format || '导出时由自建进程读取'}</p></div><div className="export-actions"><span className="file-badge">{saved ? '已导出' : '待导出'}</span><button className="export-button" disabled={!available || Boolean(saved)} onClick={exportFile}>{busy === 'exporting' ? '导出中…' : saved ? '已导出' : '导出'}<Icon name="download" size={15}/></button></div></div>}
            <div className={`workflow-status ${error ? 'error-text' : ''}`} role="status" aria-live="polite"><span className={busy ? 'spinner' : 'status-dot'}/>{message}</div>
            {saved && <div className="saved"><Icon name="check"/><div><strong>文件已保存</strong><p>{saved}</p></div></div>}
          </section>
          <section className="note"><span>i</span><div><strong>后台读取，按字节写入</strong><p>项目自带的读取进程名为 notepad.exe，不调用系统记事本。读取出的字节由 Java 写入同后缀文件，导出后不自动打开。重名时先确认是否覆盖。</p></div></section>
        </> : page === 'history' ? <section className="panel history-panel"><div className="panel-heading"><div><h2>最近操作</h2><p>显示最近 50 条记录，时间使用 Asia/Tokyo 时区</p></div><button className="refresh" onClick={loadHistory}>刷新记录</button></div>{historyError && <div className="alert error">{historyError}</div>}<div className="table-wrap"><table><thead><tr><th>文件名</th><th>操作</th><th>结果</th><th>时间</th><th>说明 / 输出位置</th></tr></thead><tbody>{history.map((record) => <tr key={record.id}><td>{record.fileName || '—'}</td><td>{({ process: '进程读取并生成', import: '导入', copy: '进程读取', export: '导出' })[record.action]}</td><td><span className={`result-tag ${record.status === 'success' ? 'success' : ''}`}>{({ success: '成功', error: '失败', cancelled: '已取消' })[record.status]}</span></td><td className="nowrap">{record.createdAt}</td><td className="detail-cell">{record.outputPath || record.message || '—'}</td></tr>)}</tbody></table>{!history.length && <div className="empty-state"><Icon name="clock" size={34}/><strong>暂无操作记录</strong><p>{historyError ? '连接数据库后，新的操作会记录在这里。' : '完成一次文件操作后，记录会显示在这里。'}</p></div>}</div></section> : null}
        <footer><span>运维小工具 <span className="footer-dot">·</span> {page === 'json' ? '报文在浏览器本地处理' : page === 'sql' ? '条码在浏览器本地处理' : page === 'wms' ? '编译打包 · 本机输出' : page === 'asrs' ? '立库报文 · 本机模拟' : page === 'erp' ? 'ERP 报文 · 本机模拟' : page === 'diff' ? '文本在浏览器本地比较' : page === 'data' ? '报文经本机转发到 WMS' : '文件在本机处理'}</span><span>{page === 'json' ? '格式化 · 搜索 · 层级查看' : page === 'sql' ? '粘贴 · 格式化 · 复制' : page === 'wms' ? 'WMS 测试 · APP Debug' : page === 'asrs' ? 'WCS003/005/007/008 · 回调 004/006/009' : page === 'erp' ? 'K3Cloud WebAPI · 127.0.0.1:1234' : page === 'diff' ? '逐行对齐 · 行内差异 · 只看差异' : page === 'data' ? '/uinfor-esb · /uinfor-mes' : '数据库：127.0.0.1:3306 / hello_world'}</span></footer>
      </main>
    </div>
  </div>;
}
createRoot(document.getElementById('root')).render(<App/>);
