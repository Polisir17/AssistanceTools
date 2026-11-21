// 模拟立库：按收到的任务生成回调报文、扫码填充明细、造测试数据。纯函数，便于测试。

export const CALLBACK_API = { WCS003: 'WCS004', WCS005: 'WCS006', WCS008: 'WCS009' };
export const API_NAMES = {
  WCS003: '上架任务', WCS005: '下架任务', WCS007: '检验状态', WCS008: '盘点指令',
  WCS004: '上架结果', WCS006: '下架结果', WCS009: '盘点结果'
};
export const DEFAULT_SPACE = 'A01-01-01';
export const DEFAULT_TRAY = 'TP001';

const pad = (n) => String(n).padStart(2, '0');
export function formatTime(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

export function pretty(text) {
  const value = parseJson(text);
  return value === null ? String(text ?? '') : JSON.stringify(value, null, 2);
}

/** 按任务生成回调报文；条码（INVENTORY_BATCH）留空，靠扫码或手填 */
export function callbackTemplate(task, warehouses = [], now = new Date()) {
  const api = CALLBACK_API[task.api];
  if (!api) return '';
  const body = parseJson(task.body) || {};
  const details = Array.isArray(body.DETAILS) ? body.DETAILS : [];
  const warehouse = warehouses[0] || '';
  let result;
  if (api === 'WCS009') {
    result = {
      BILL_NO: body.BILL_NO || '', REQ_DATE: formatTime(now).slice(0, 10),
      DETAILS: details.map((d) => ({
        WAREHOUSE_NO: d.WAREHOUSE_NO || warehouse, ITEM_NO: d.ITEM_NO || '', INVENTORY_BATCH: d.REQ_INVENTORY_BATCH || '',
        SHIPPING_SPACE: d.SHIPPING_SPACE || '', VEND_PC: d.VEND_PC || '', QTY: d.QTY ?? '', QTY_PD: d.QTY ?? ''
      }))
    };
  } else {
    result = {
      BILL_NO: body.BILL_NO || '', CREATE_DATE: formatTime(now),
      DETAILS: details.map((d) => ({
        ITEM_NO: d.ITEM_NO || '', REQ_INVENTORY_BATCH: d.REQ_INVENTORY_BATCH || '',
        WAREHOUSE_NO: (api === 'WCS004' && d.WAREHOUSE_NO) || warehouse,
        SHIPPING_SPACE: DEFAULT_SPACE, INVENTORY_BATCH: '',
        TRAYCODE: String(d.TRAYCODE || '').split('//')[0] || DEFAULT_TRAY,
        REQ_QTY: d.REQ_QTY ?? ''
      }))
    };
  }
  return JSON.stringify(result, null, 2);
}

/** WCS002 返回可能包在 {code,msg,data} 里，也可能直接是对象 */
export function unwrapBaseView(text) {
  const value = parseJson(text);
  if (!value || typeof value !== 'object') return null;
  const data = value.data && typeof value.data === 'object' ? value.data : value;
  return data.ITEM_NO ? data : null;
}

/**
 * 把 WCS002 查到的条码填进回调报文：优先填同物料还没填条码的那一行，
 * 同物料都填满了就照着这一行复制一行（陆续到货、一个物料多包）。
 */
export function fillScanned(draftText, view, warehouses = []) {
  const draft = parseJson(draftText);
  if (!draft || typeof draft !== 'object') throw new Error('回调报文不是有效的 JSON，请先修正。');
  if (!Array.isArray(draft.DETAILS)) draft.DETAILS = [];
  if (draft.DETAILS.some((d) => d.INVENTORY_BATCH === view.INVENTORY_BATCH)) throw new Error(`条码 ${view.INVENTORY_BATCH} 已在回调报文中。`);
  const values = {
    ITEM_NO: view.ITEM_NO, REQ_INVENTORY_BATCH: view.REQ_INVENTORY_BATCH || '',
    INVENTORY_BATCH: view.INVENTORY_BATCH, REQ_QTY: String(view.PC_QTY ?? '')
  };
  const empty = draft.DETAILS.find((d) => d.ITEM_NO === view.ITEM_NO && !d.INVENTORY_BATCH);
  if (empty) Object.assign(empty, values);
  else {
    const sample = draft.DETAILS.find((d) => d.ITEM_NO === view.ITEM_NO) || draft.DETAILS[0] || {};
    draft.DETAILS.push({
      ITEM_NO: '', REQ_INVENTORY_BATCH: '', WAREHOUSE_NO: sample.WAREHOUSE_NO || warehouses[0] || '',
      SHIPPING_SPACE: sample.SHIPPING_SPACE || DEFAULT_SPACE, INVENTORY_BATCH: '', TRAYCODE: sample.TRAYCODE || DEFAULT_TRAY, REQ_QTY: '',
      ...values
    });
  }
  return JSON.stringify(draft, null, 2);
}

/** 提交前检查必填项，返回问题列表（空数组表示可以回调） */
export function checkCallback(api, text) {
  const body = parseJson(text);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return ['回调报文不是有效的 JSON 对象。'];
  const problems = [];
  if (!body.BILL_NO) problems.push('BILL_NO 为空。');
  const details = Array.isArray(body.DETAILS) ? body.DETAILS : [];
  if (!details.length) problems.push('DETAILS 为空。');
  const required = api === 'WCS009'
    ? ['WAREHOUSE_NO', 'ITEM_NO', 'INVENTORY_BATCH', 'QTY_PD']
    : ['ITEM_NO', 'REQ_INVENTORY_BATCH', 'WAREHOUSE_NO', 'SHIPPING_SPACE', 'INVENTORY_BATCH', 'TRAYCODE', 'REQ_QTY'];
  details.forEach((d, i) => {
    const missing = required.filter((key) => d?.[key] === undefined || d?.[key] === null || String(d[key]).trim() === '');
    if (missing.length) problems.push(`第 ${i + 1} 行缺少 ${missing.join('、')}。`);
  });
  return problems;
}

/** 测试数据：格式与 WcsServiceImpl 下发的报文一致；单号是造的，回调 WMS 会报单据不存在 */
export function seedTasks(now = new Date()) {
  const t = formatTime(now);
  const lfp = { ITEM_NO: 'CCA-00028734-10922', ITEM_NAME: '磷酸铁锂', ITEM_SPECIFICATION: '磷酸铁锂', UNIT_NAME: '千克/KG' };
  const al = { ITEM_NO: 'CCF-00304448-11026', ITEM_NAME: '铝箔', ITEM_SPECIFICATION: 'CAT-0000084', UNIT_NAME: '千克/KG' };
  const inbound = (item, batch, qty, wh) => ({ ...item, REQ_INVENTORY_BATCH: batch, REQ_QTY: qty, WAREHOUSE_NO: wh, SHIPPING_SPACE: '' });
  const day = t.slice(0, 10).replace(/-/g, '');
  return [
    { appId: 'WCS_ASRS_01', api: 'WCS003', body: { BILL_NO: `CGRK${day}0001`, REF_BIZ_NO: `IQC${day}0001`, REQ_DATE: t,
      DETAILS: [inbound(lfp, 'LFP20260920A', '500', 'LK003'), inbound(al, 'AL20260918', '120', 'LK003')] } },
    { appId: 'WCS_ASRS_01', api: 'WCS005', body: { BILL_NO: `CKDB${day}0001`, REQ_DATE: t,
      DETAILS: [{ ...lfp, REQ_INVENTORY_BATCH: '', REQ_QTY: '400' }, { ...al, REQ_INVENTORY_BATCH: '', REQ_QTY: '200' }] } },
    { appId: 'WCS_ASRS_02', api: 'WCS003', body: { BILL_NO: `CKDB${day}0002`, REF_BIZ_NO: '', REQ_DATE: t,
      DETAILS: [inbound(lfp, '', '200', 'LK001')] } },
    { appId: 'WCS_ASRS_01', api: 'WCS007', body: [{ ITEM_NO: lfp.ITEM_NO, REQ_INVENTORY_BATCH: 'LFP20260920A', VEND_PC: 'V20260918-01', ITEM_STATUS: 'N',
      INVENTORY_BATCH_LIST: ['XH-00001-260920001', 'XH-00001-260920002'] }] },
    { appId: 'WCS_ASRS_02', api: 'WCS008', body: { BILL_NO: `PD${day}0001`, REQ_DATE: t.slice(0, 10),
      DETAILS: [{ ITEM_NO: lfp.ITEM_NO, WAREHOUSE_NO: 'LK001', SHIPPING_SPACE: 'LK001-01', VEND_PC: 'V20260918-01', REQ_INVENTORY_BATCH: 'LFP20260920A', QTY: 500 }] } }
  ];
}
