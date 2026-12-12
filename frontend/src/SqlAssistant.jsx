import React, { useMemo, useRef, useState } from 'react';
import { formatSqlValues, IN_LIST_LIMIT } from './sqlFormatter';

const example = '  000123456789  \n000123456790\n000123456791\n000123456790';

export default function SqlAssistant({ Icon }) {
  const [input, setInput] = useState('');
  const [quote, setQuote] = useState('single');
  const [spaces, setSpaces] = useState('remove');
  const [deduplicate, setDeduplicate] = useState(false);
  const [multiline, setMultiline] = useState(false);
  const [parentheses, setParentheses] = useState(false);
  const [splitSpaces, setSplitSpaces] = useState(false);
  const [column, setColumn] = useState('barcode');
  const [copyStatus, setCopyStatus] = useState('');
  const outputRef = useRef(null);
  const result = useMemo(() => formatSqlValues(input, { quote, spaces, deduplicate, multiline, parentheses, splitSpaces, column }), [input, quote, spaces, deduplicate, multiline, parentheses, splitSpaces, column]);
  const split = result.chunks > 1;
  const field = column.trim() || 'barcode';
  // A copy message only belongs to the exact result that was copied.
  const copyMessage = copyStatus.output === result.output ? copyStatus.message : '';
  async function copyOutput() {
    try {
      await navigator.clipboard.writeText(result.output);
      setCopyStatus({ output: result.output, message: '已复制，可以粘贴到 SQL 中。' });
    } catch {
      outputRef.current.focus();
      outputRef.current.select();
      setCopyStatus({ output: result.output, message: '无法访问剪贴板，已选中结果，请按 Ctrl+C 复制。' });
    }
  }
  return <section className="panel sql-panel">
    <div className="panel-heading"><div><h2>条码转 SQL 列表</h2><p>粘贴即转换，右侧结果可直接放进 IN 的括号内</p></div><span className="badge">实时格式化</span></div>
    <div className="sql-settings">
      <div className="sql-setting"><span id="quote-label">引号格式</span><div className="sql-segmented" role="group" aria-labelledby="quote-label">
        {[['single', "单引号 ' '"], ['double', '双引号 " "'], ['none', '无引号']].map(([value, label]) => <button key={value} className={quote === value ? 'selected' : ''} aria-pressed={quote === value} onClick={() => setQuote(value)}>{label}</button>)}
      </div></div>
      <label className="sql-setting"><span>空格处理</span><select value={spaces} onChange={(event) => setSpaces(event.target.value)}><option value="remove">去除全部空格</option><option value="trim">仅去除首尾空格</option></select></label>
      <div className="sql-checks"><label><input type="checkbox" checked={deduplicate} onChange={(event) => setDeduplicate(event.target.checked)}/>去除重复</label><label><input type="checkbox" checked={splitSpaces} onChange={(event) => setSplitSpaces(event.target.checked)}/>空格也分隔</label><label title={split ? '超过 1000 个值时输出完整条件，自带括号' : undefined}><input type="checkbox" checked={split || parentheses} disabled={split} onChange={(event) => setParentheses(event.target.checked)}/>包含括号</label></div>
      {split && <label className="sql-setting"><span>字段名（超过 {IN_LIST_LIMIT} 个自动拆分）</span><input className="sql-column" value={column} onChange={(event) => setColumn(event.target.value)} placeholder="barcode" spellCheck={false}/></label>}
    </div>
    <div className="sql-editors">
      <div className="sql-editor">
        <div className="sql-editor-heading"><label htmlFor="sql-input"><span className="sql-step">01</span>原始条码</label><div className="sql-editor-actions"><button onClick={() => setInput(example)}>填入示例</button><button disabled={!input} onClick={() => { setInput(''); setCopyStatus(''); }}>清空</button></div></div>
        <textarea id="sql-input" value={input} onChange={(event) => setInput(event.target.value)} placeholder={'在这里粘贴 Excel 一列或多列条码\n\n000123456789\n000123456790\n000123456791'} spellCheck={false} aria-describedby="sql-input-help"/>
        <div className="sql-editor-footer" id="sql-input-help">支持换行、Excel 制表符、中英文逗号和分号</div>
      </div>
      <div className="sql-editor sql-output">
        <div className="sql-editor-heading"><label htmlFor="sql-output"><span className="sql-step">02</span>格式化结果</label><div className="sql-segmented sql-layout" role="group" aria-label="输出排版"><button aria-pressed={!multiline} className={!multiline ? 'selected' : ''} onClick={() => setMultiline(false)}>单行</button><button aria-pressed={multiline} className={multiline ? 'selected' : ''} onClick={() => setMultiline(true)}>换行</button></div></div>
        <textarea ref={outputRef} id="sql-output" value={result.output} readOnly placeholder={"'000123456789', '000123456790', '000123456791'"} spellCheck={false} aria-describedby="sql-result-status"/>
        <div className="sql-editor-footer"><span><strong>{result.count.toLocaleString()}</strong> 个值{result.duplicates > 0 && <span className="sql-duplicate-count"> · {deduplicate ? '已去除' : '发现'} {result.duplicates.toLocaleString()} 个重复值</span>}{split && <span className="sql-duplicate-count"> · 已拆成 {result.chunks} 组 IN</span>}</span><span>保留前导零</span></div>
      </div>
    </div>
    <div className="sql-bottom"><div id="sql-result-status" className={`sql-status ${result.error ? 'error-text' : ''}`} role="status" aria-live="polite">{result.error || copyMessage || '自动忽略空行，单引号中的撇号会自动转义。'}</div><button className="sql-copy" disabled={!result.output || Boolean(result.error)} onClick={copyOutput}><Icon name={copyMessage.startsWith('已复制') ? 'check' : 'copy'} size={17}/>{copyMessage.startsWith('已复制') ? '已复制结果' : '复制结果'}</button></div>
    <div className="sql-usage"><Icon name="terminal" size={17}/><span>使用方式</span><code>{split ? <>WHERE <b>粘贴右侧结果（已含 {field} IN … OR {field} IN …）</b></> : <>WHERE {field} IN {parentheses ?<b>粘贴右侧结果（已含括号）</b> : <><span>(</span><b>粘贴右侧结果</b><span>)</span></>}</>}</code></div>
    {quote !== 'single' && <p className="sql-format-hint">{quote === 'double' ? '双引号的含义因数据库而异；查询文本条码通常使用单引号。' : '无引号适合纯数字列表；文本条码和需要保留前导零的值建议使用单引号。'}</p>}
  </section>;
}
