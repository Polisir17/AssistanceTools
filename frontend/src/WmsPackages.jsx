import React, { useEffect, useRef, useState } from 'react';
import { api } from './api';
import './wms.css';

export default function WmsPackages({ Icon, active }) {
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const logsRef = useRef(null);
  const requestSequence = useRef(0);
  const busy = starting || job?.status === 'running';
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let timer;
    async function refresh() {
      const sequence = ++requestSequence.current;
      try {
        const result = await api('/packages');
        if (!disposed && sequence === requestSequence.current) { setJob(result); setError(''); }
      } catch (e) { if (!disposed && sequence === requestSequence.current) setError(e.message); }
      if (!disposed) timer = setTimeout(refresh, 1500);
    }
    refresh();
    return () => { disposed = true; clearTimeout(timer); };
  }, [active]);
  useEffect(() => {
    if (logsRef.current) logsRef.current.scrollTop = logsRef.current.scrollHeight;
  }, [job?.logs]);
  async function start(target) {
    setStarting(true); setError('');
    ++requestSequence.current;
    try {
      const result = await api(`/packages/${target}`, { method: 'POST' });
      ++requestSequence.current;
      setJob(result);
    } catch (e) { setError(e.message); }
    finally { setStarting(false); }
  }
  return <section className="panel wms-panel">
    <div className="panel-heading"><div><h2>选择打包项目</h2><p>构建完成后自动覆盖同名包，失败时保留上一次成功的包。</p></div><span className="badge">测试环境</span></div>
    <div className="wms-cards">
      <article><span className="card-icon"><Icon name="database" size={23}/></span><h3>WMS 测试包</h3><p>使用 cs 测试配置，生成可运行的 ROOT.jar。</p><dl><dt>项目路径</dt><dd>E:\wms_yini</dd><dt>输出文件</dt><dd>ROOT.jar</dd></dl><button className="primary" disabled={busy || !job} onClick={() => start('wms')}>{busy && job?.target === 'wms' ? 'WMS 打包中…' : '一键打 WMS 测试包'}<Icon name="arrow" size={17}/></button></article>
      <article><span className="card-icon"><Icon name="terminal" size={23}/></span><h3>WMS APP</h3><p>构建 Android Debug APK，可直接安装到测试设备。</p><dl><dt>项目路径</dt><dd>E:\wmsApp\ForMES_APP\app</dd><dt>输出文件</dt><dd>wms-app-debug.apk</dd></dl><button className="primary" disabled={busy || !job} onClick={() => start('app')}>{busy && job?.target === 'app' ? 'APP 打包中…' : '一键打 APP Debug 包'}<Icon name="arrow" size={17}/></button></article>
    </div>
    <div className="export-directory"><Icon name="download" size={16}/><span>输出目录：<strong>{job?.outputDirectory || 'E:\\code\\hello_world\\testPackageWms'}</strong></span></div>
    {error && <div className="alert error" role="alert">{error}</div>}
    <div className={`workflow-status ${job?.status === 'error' ? 'error-text' : ''}`} role="status"><span className={busy ? 'spinner' : 'status-dot'}/>{job?.message || '正在连接打包服务…'}</div>
    {job?.status === 'success' && <div className="saved"><Icon name="check"/><div><strong>打包成功 · {(job.size / 1024 / 1024).toFixed(1)} MB</strong><p>{job.path}</p></div></div>}
    <div className="wms-log-heading"><h3>构建日志</h3><span>{job?.status === 'running' ? '实时更新 · 最近 400 行' : '最近一次打包'}</span></div>
    <pre className="wms-logs" ref={logsRef} tabIndex={0} aria-label="构建日志">{job?.logs?.length ? job.logs.join('\n') : '开始打包后，构建日志将显示在这里。'}</pre>
  </section>;
}
