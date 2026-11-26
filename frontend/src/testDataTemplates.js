// 批量造测试数据：按 WMS 推送接口的字段拼报文。只造源头单据，下游单据由 WMS 自己带出。
// 字段来源：E:\wms_yini 的 ProductionReportFormFromMesHandle / ...ReturnMaterial / ProductionReportFormHandle / ShippingNoticeHandle / PurchaseOrderHandle / DeliveryOrderHandle

const pad = (n, len = 2) => String(n).padStart(len, '0');
export const fmtDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fmtTime = (d) => `${fmtDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const addDays = (d, days) => { const x = new Date(d.getTime()); x.setDate(x.getDate() + days); return x; };

/** 批次戳 yyMMddHHmm：同一分钟内重复造数会撞号，页面上按钮会提示 */
export function batchStamp(d) {
  return `${String(d.getFullYear()).slice(2)}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}`;
}

export const CHAINS = {
  picking: { name: '生产领料 → 直接调拨', prefix: 'TLL', target: 'mes', api: 'PRODUCTION_PICKUP_REPLENISHMENT' },
  returning: { name: '生产退料', prefix: 'TTL', target: 'mes', api: 'PRODUCTION_RETURN' },
  production: { name: '生产入库汇报', prefix: 'TRK', target: 'mes', api: 'PRODUCTIONREPORTFORM' },
  shipping: { name: '发货通知 → 销售出库', prefix: 'TFH', target: 'esb', api: 'SHIPPING_NOTICE' },
  purchase: { name: '原材料接收 → 采购入库', prefix: 'TCG', target: 'esb', api: 'PURCHASE_ORDER + DELIVERY_ORDER' }
};
export const DELIVERY_PREFIX = 'TSH';

export function billNo(prefix, stamp, seq) { return `${prefix}${stamp}-${pad(seq, 3)}`; }

/** 物料行：每行「物料编码 数量 [第三列]」，空格、Tab、逗号分隔；第三列退料用作批次 */
export function parseLines(text) {
  const rows = [], problems = [];
  String(text || '').split(/\r?\n/).forEach((line, i) => {
    const cells = line.trim().split(/[\s,，;；]+/).filter(Boolean);
    if (!cells.length) return;
    const qty = Number(cells[1]);
    if (cells.length < 2 || !(qty > 0)) { problems.push(`第 ${i + 1} 行「${line.trim()}」：要写成「物料编码 数量」，数量大于 0`); return; }
    rows.push({ code: cells[0], qty: cells[1], extra: cells[2] || '' });
  });
  return { rows, problems };
}

/** 填写检查：返回问题列表，空表示可以推 */
export function validate(chain, cfg) {
  const problems = [];
  const need = (key, label) => { if (!String(cfg[key] || '').trim()) problems.push(`${label}不能为空`); };
  const count = Number(cfg.count);
  if (!Number.isInteger(count) || count < 1 || count > 200) problems.push('单据数量要在 1~200 之间');
  const { rows, problems: lineProblems } = parseLines(cfg.lines);
  problems.push(...lineProblems);
  if (!rows.length && !lineProblems.length) problems.push('至少填一行物料');
  need('createBy', '创建人');
  if (chain === 'picking') { need('planOrder', '工单号'); need('warehouse', '领料仓库（线边仓）'); need('workshop', '车间'); need('workProcedure', '工序'); }
  if (chain === 'returning') { need('planOrder', '工单号'); need('warehouse', '退料仓库'); need('classProcess', '班组工序'); }
  if (chain === 'production') {
    need('planOrder', '工单号');
    for (const r of rows) {
      // WMS_ITEMS.IN_QTY、WMS_LABELS.QTY 是整数
      if (!Number.isInteger(Number(r.qty))) problems.push(`物料 ${r.code} 的数量要是整数`);
      if (r.extra && !(Number.isInteger(Number(r.extra)) && Number(r.extra) > 0)) problems.push(`物料 ${r.code} 的每箱数量要是正整数`);
      else if (Math.ceil(Number(r.qty) / (Number(r.extra) || Number(r.qty))) > 500) problems.push(`物料 ${r.code} 拆出的箱超过 500 个，请调大每箱数量`);
    }
  }
  if (chain === 'shipping') { need('customerCode', '客户编码'); need('customerName', '客户名称'); need('warehouse', '发货仓库'); }
  if (chain === 'purchase') {
    need('supplierCode', '供应商编码'); need('warehouse', '收货仓库'); need('orderType', '采购订单类型');
    const pack = Number(cfg.packQty);
    if (String(cfg.packQty || '').trim() && !(pack > 0)) problems.push('每包数量要大于 0，留空表示一行一个条码');
    for (const r of rows) if (pack > 0 && Math.ceil(Number(r.qty) / pack) > 500) problems.push(`物料 ${r.code} 拆出的条码超过 500 个，请调大每包数量`);
  }
  return problems;
}

/**
 * 生成第 seq 张单据要推的请求（采购链路是两个：先采购订单，后送货单）。
 * 返回 { billNo, steps: [{ name, target, body }] }，body 是对象。
 */
export function buildRequests(chain, cfg, stamp, seq, now) {
  const { rows } = parseLines(cfg.lines);
  const no = billNo(CHAINS[chain].prefix, stamp, seq);
  // ERP 分录 ID 用负数，避免撞真实行
  const entryId = (row) => `-${stamp}${pad(seq, 3)}${pad(row, 2)}`;
  if (chain === 'picking') {
    const body = { apiMethod: 'PRODUCTION_PICKUP_REPLENISHMENT', params: { DATA: [{
      factoryCode: cfg.factoryCode || '100', mesSystemType: 'MES', sourceNumber: no, orderType: 'C01',
      createBy: cfg.createBy, operation: 'ADD', ofSubWarehouse: cfg.warehouse,
      planOrder: cfg.planOrder, mainOrder: cfg.mainOrder || cfg.planOrder,
      items: rows.map((r, i) => ({
        sourceRowNumber: String(i + 1), mesItemId: `T${stamp}${pad(seq, 3)}${pad(i + 1, 2)}`, ownerCode: cfg.factoryCode || '100',
        workshop: cfg.workshop, workProcedure: cfg.workProcedure, materialCode: r.code, orderedQty: r.qty, notes: '测试数据'
      }))
    }] } };
    return { billNo: no, steps: [{ name: '生产领料', target: 'mes', body }] };
  }
  if (chain === 'returning') {
    const body = { apiMethod: 'PRODUCTION_RETURN', params: { data: {
      classProcess: cfg.classProcess, orderNumber: no, createBy: cfg.createBy, reportType: cfg.reportType || '1',
      physicalReturn: 'Y', isLineSide: cfg.isLineSide === 'Y' ? 'Y' : 'N',
      itemLists: rows.map((r, i) => ({
        rowNumber: String(i + 1), planOrder: cfg.planOrder, subWarehouseCode: cfg.warehouse,
        materialCode: r.code, materialName: r.code, qty: r.qty, batchNo: r.extra, snLists: []
      }))
    } } };
    return { billNo: no, steps: [{ name: '生产退料', target: 'mes', body }] };
  }
  if (chain === 'production') {
    // 一行物料一个箱码组；SFC 每行再套一个栈板码（snType 3），PB 只有箱码（snType 2）
    const sfc = cfg.signboard === 'SFC';
    const lot = `B${stamp}${pad(seq, 3)}`;
    const labels = [];
    rows.forEach((r, i) => {
      const pallet = `P${no}-${pad(i + 1, 2)}`;
      const qty = Number(r.qty), size = Number(r.extra) || qty;
      if (sfc) labels.push(reportLabel(cfg, no, pallet, '3', '', qty, lot, now, '0'));
      for (let n = 1, left = qty; left > 0; n++, left -= size) labels.push(reportLabel(cfg, no, `C${no}-${pad(i + 1, 2)}-${pad(n, 3)}`, '2', sfc ? pallet : '', Math.min(size, left), lot, now, '1'));
    });
    const body = { apiMethod: 'PRODUCTIONREPORTFORM', data: {
      signboard: cfg.signboard || 'PB',
      listItems: rows.map((r, i) => ({
        productionReportForm: no, rowNumber: String(i + 1), workshop: cfg.workshop, subWarehouseCode: cfg.warehouse, ownerCode: cfg.factoryCode || '100',
        materialCode: r.code, inQty: Number(r.qty), unit: cfg.unit, reportType: '1', failQtySum: 0, scrapQtySum: 0, planOrder: cfg.planOrder, remark: '测试数据'
      })),
      labelsList: labels
    } };
    return { billNo: no, steps: [{ name: '生产入库汇报', target: 'mes', body }] };
  }
  if (chain === 'shipping') {
    const scrap = cfg.billType === 'FHTZD06';
    const body = { params: { apiMethod: 'SHIPPING_NOTICE', DATA: [{
      ORDER_NUMBER: no, CUSTOMER_CODE: cfg.customerCode, CUSTOMER_NAME: cfg.customerName, CUSTOMER_ABBREVIATION: cfg.customerName,
      CONSIGNEE_NAME: '测试收货人', CUSTOMER_TELEPHONE: '13800000000', CONSIGNEE_ADDRESS: '测试地址',
      LANJUN_CONTRACT_NUMBER: `LJ-${no}`, CUSTOMER_CONTRACT_NUMBER: `KH-${no}`,
      FBILL_TYPE_ID: scrap ? 'FHTZD06' : 'FHTZD01', FBILL_TYPE_NAME: scrap ? '废料销售发货通知单' : '标准发货通知单',
      FOWNER_TYPE_ID: 'BD_OwnerOrg', FENTITY_LINK_FSBILLID: `-${stamp}${pad(seq, 3)}`,
      ITEMS: rows.map((r, i) => ({
        FENTRY_ID: entryId(i + 1), ROW_NUMBER: i + 1, FSOOR_DER_NO: `SO-${no}`, FSO_ENTRY_ID: i + 1,
        MATERIAL_CODE: r.code, ORDER_QTY: Number(r.qty), SUB_WAREHOUSE_CODE: cfg.warehouse, BATCH_NO: '',
        DELIVERY_TIME: fmtDate(addDays(now, 7)), IS_FREE: '否', FSO_ENTRY_ITEM: '测试数据'
      }))
    }] } };
    return { billNo: no, steps: [{ name: '发货通知单', target: 'esb', body }] };
  }
  // 采购：先推采购订单（M_PURCHASE_ITEM），再推送货单（Z_INV_PRINT 条码），条码按 PO 号 + 行号对上采购订单
  const deliveryNo = billNo(DELIVERY_PREFIX, stamp, seq);
  const lot = `L${stamp}${pad(seq, 3)}`;
  const po = { params: { apiMethod: 'PURCHASE_ORDER', DATA: [{
    factoryCode: cfg.factoryCode || '100', sourceOrderNumber: no, orderType: cfg.orderType, purchaseDate: fmtTime(now),
    supplierCode: cfg.supplierCode, purchaser: '测试采购员', createBy: cfg.createBy, createDate: fmtTime(now),
    operation: 'ADD', remark: '测试数据', purchaseCategory: '0',
    items: rows.map((r, i) => ({
      sourceRowNumber: i + 1, ownerCode: cfg.factoryCode || '100', materialCode: r.code, fentryId: Number(entryId(i + 1)),
      orderQty: Number(r.qty), remark: '测试数据', supplier: cfg.supplierCode
    }))
  }] } };
  const pack = Number(cfg.packQty) > 0 ? Number(cfg.packQty) : 0;
  const delivery = { params: { apiMethod: 'DELIVERY_ORDER', DATA: [{
    factoryCode: cfg.factoryCode || '100', sourceOrderNumber: deliveryNo, orderType: 'A-B1', supplierCode: cfg.supplierCode,
    carrier: '测试司机', carrierPhone: '13800000000', deliveryDate: fmtDate(now), toWarehouseCode: cfg.warehouse,
    createBy: cfg.createBy, operation: 'ADD', remarks: '测试数据',
    items: rows.map((r, i) => ({
      sourceRowNumber: String(i + 1), supplierOrderNumber: no, supplierRowNumber: String(i + 1), sourceOrderNumber: deliveryNo,
      toOwnerCode: cfg.factoryCode || '100', materialCode: r.code, supplierLot: lot, batchValProp5: lot,
      orderQty: r.qty, remark: '测试数据', labels: splitLabels(deliveryNo, i + 1, Number(r.qty), pack, lot, now)
    }))
  }] } };
  return { billNo: no, steps: [{ name: '采购订单', target: 'esb', body: po }, { name: `送货单 ${deliveryNo}`, target: 'esb', body: delivery }] };
}

function reportLabel(cfg, no, sn, snType, pSn, qty, lot, now, isEndLevel) {
  return { productionReportForm: no, planOrder: cfg.planOrder, sn, snType, pSn, qty, batchNo: lot, sourceBatchNo: lot, qualityGrade: cfg.qualityGrade || 'A',
    productionDate: fmtDate(now), failureDate: fmtDate(addDays(now, 365 * 3)), isEndLevel, remark: '测试数据' };
}

/** 按每包数量拆条码；最后一包放余数。pack 为 0 时整行一个条码 */
export function splitLabels(deliveryNo, row, qty, pack, lot, now) {
  const labels = [];
  const size = pack > 0 ? pack : qty;
  let left = qty, n = 1;
  while (left > 0) {
    const q = Math.min(size, left);
    labels.push({ sn: `${deliveryNo}-${pad(row, 2)}-${pad(n, 3)}`, qty: String(Number(q.toFixed(6))), snType: '2', isEndLevel: 'yes',
      productionDate: fmtDate(now), effectDate: fmtDate(addDays(now, 365 * 3)), sourceBatchNo: lot, remark: '测试数据' });
    left = Number((left - q).toFixed(6)); n++;
  }
  return labels;
}

/** WMS 返回 WmsReturnVo：{ success, msg, data } */
export function judge(status, text) {
  if (String(status) !== '200') return { ok: false, msg: `HTTP ${status || '—'} ${String(text || '').slice(0, 300)}` };
  try {
    const r = JSON.parse(text);
    return { ok: r.success === true, msg: r.msg || (r.success ? '成功' : '失败（未返回 msg）') };
  } catch { return { ok: false, msg: `返回不是 JSON：${String(text || '').slice(0, 300)}` }; }
}

const quote = (v) => `'${String(v).replace(/'/g, "''")}'`;
const codesOf = (cfg) => [...new Set(parseLines(cfg.lines).rows.map((r) => r.code))].map(quote).join(', ') || "'【物料编码】'";

/** 前置检查：主数据要在测试库里存在 */
export function precheckSql(chain, cfg) {
  const codes = codesOf(cfg);
  const wh = quote(cfg.warehouse || '【仓库编码】');
  const items = `-- 物料存在，且有单位
SELECT m.ITEM_NO, m.ITEM_NAME, u.UNIT_NO, u.UNIT_NAME
  FROM M_ITEM m LEFT JOIN M_ITEM_UNIT u ON u.PID = m.ITEM_UNIT
 WHERE m.ITEM_NO IN (${codes});`;
  const warehouse = `-- 仓库存在
SELECT PID, VAREHOUSE_NO, VAREHOUSE_NAME FROM W_WAREHOUSE WHERE VAREHOUSE_NO = ${wh};`;
  const stock = `-- 物料在各仓库的在库数量（不够会推送失败）
SELECT m.ITEM_NO, w.VAREHOUSE_NO, w.VAREHOUSE_NAME, SUM(ws.QTY) QTY
  FROM W_WAREHOUSE_DETAILS_STATUS ws
  JOIN W_WAREHOUSE_DETAILS wd ON wd.PID = ws.SPACE_ID
  JOIN W_WAREHOUSE w ON w.PID = wd.WAREHOUSE_ID
  JOIN M_ITEM m ON m.PID = ws.ITEM_ID
 WHERE m.ITEM_NO IN (${codes})
 GROUP BY m.ITEM_NO, w.VAREHOUSE_NO, w.VAREHOUSE_NAME
 ORDER BY m.ITEM_NO, w.VAREHOUSE_NO;`;
  const shopOrder = `-- 工单存在（不存在会报 NullPointerException）
SELECT SHOP_ORDER, ITEM_ID, WORK_CENTER_ID, STATUS_ID FROM M_SHOP_ORDER WHERE SHOP_ORDER = ${quote(cfg.planOrder || '【工单号】')};`;
  if (chain === 'picking') return [shopOrder, warehouse, items, stock].join('\n\n');
  if (chain === 'returning') return [shopOrder, warehouse, items].join('\n\n');
  if (chain === 'production') return [`-- 工单存在且维护了成品物料（条码物料取工单的 ITEM_ID）
SELECT o.SHOP_ORDER, m.ITEM_NO, m.ITEM_NAME, o.WORK_CENTER_ID, o.STATUS_ID
  FROM M_SHOP_ORDER o LEFT JOIN M_ITEM m ON m.PID = o.ITEM_ID
 WHERE o.SHOP_ORDER = ${quote(cfg.planOrder || '【工单号】')};`, items, `-- SFC 要求工单成品物料维护了有效期（FAILURE_DATE，如「36 月」），PB 用标签上的 failureDate
SELECT m.ITEM_NO, i.VALUE
  FROM M_SHOP_ORDER o
  JOIN M_ITEM m ON m.PID = o.ITEM_ID
  LEFT JOIN M_CUSTOM_DATA t ON t.CUSTOM_DATA_TYPE = 'CUSTOM_DATA:ITEM' AND t.CD_FIELD = 'FAILURE_DATE'
  LEFT JOIN M_CUSTOM_DATA_INS i ON i.CUSTOM_DATA_ID = t.PID AND i.CONTEXT_ID = m.PID
 WHERE o.SHOP_ORDER = ${quote(cfg.planOrder || '【工单号】')};`, `-- 车间编码对应工作中心（S1 单的工作中心，可不填）
SELECT PID, WORK_CENTER_NO FROM M_WORK_CENTER WHERE WORK_CENTER_NO = ${quote(cfg.workshop || '【车间】')};`].join('\n\n');
  if (chain === 'shipping') return [items, stock, `-- 「销售发货」单据类型必须存在，否则推送报「自动生成销售发货单失败」
SELECT BILL_TYPE, BILL_TYPE_NAME, WORK_NAME, WORK_NO_ERP FROM Z_INV_BILL_TYPE WHERE BILL_TYPE_NAME = '销售发货';`].join('\n\n');
  return [`-- 供应商存在（采购订单、送货单都会校验）
SELECT PID, VEND_NO, VEND_NAME FROM M_VENDOR WHERE VEND_NO = ${quote(cfg.supplierCode || '【供应商编码】')};`, warehouse, items].join('\n\n');
}

/** 核对：like 是带批次戳的前缀，只看这一批 */
export function verifySql(chain, like) {
  const l = quote(like);
  if (chain === 'picking' || chain === 'returning') return `-- ${chain === 'picking' ? '每张领料应有 SCLL 领料单 + CKDB 直接调拨单各一张' : '每张退料一张 SCTL 退料单'}（BARCODE = 推送时的单号）
SELECT h.BARCODE, h.BILL_NO, h.BILL_TYPE, h.BILL_TYPE_NAME, h.STATUS, h.WAREHOUSE_NO, h.REF_BIZ_NO,
       d.ROW_NO, m.ITEM_NO, d.REQ_QTY, d.WAREHOUSE_NO DTL_WAREHOUSE, d.DEST_WAREHOUSE_NO
  FROM Z_INV_BILL_REQ h
  JOIN Z_INV_BILL_REQ_DTL d ON d.REQ_ID = h.PID
  JOIN M_ITEM m ON m.PID = d.ITEM_ID
 WHERE h.BARCODE LIKE ${l}
 ORDER BY h.BARCODE, h.BILL_TYPE, d.ROW_NO;`;
  if (chain === 'production') return `-- 每张汇报一张 S1 生产入库单（REF_BIZ_NO = 汇报单号），明细按工单+容器汇总
SELECT h.REF_BIZ_NO, h.BILL_NO, h.BILL_TYPE, h.STATUS, d.ROW_NO, d.BARCODE, d.REQ_QTY, d.SAP_NO
  FROM Z_INV_BILL_REQ h
  JOIN Z_INV_BILL_REQ_DTL d ON d.REQ_ID = h.PID
 WHERE h.REF_BIZ_NO LIKE ${l}
 ORDER BY h.REF_BIZ_NO, d.ROW_NO;

-- 生成的标签（PB 是箱码 C…，SFC 是栈板码 P…），拿去 PDA 入库
SELECT z.PO_CODE, z.INVENTORY_BATCH, z.PC_QTY, z.SOURCE_BATCH_NO, z.FAILURE_DATE, z.PACK_NUM_GROUP
  FROM Z_INV_PRINT z
 WHERE z.INVENTORY_BATCH LIKE ${quote('C' + like)} OR z.INVENTORY_BATCH LIKE ${quote('P' + like)}
 ORDER BY z.INVENTORY_BATCH;`;
  if (chain === 'shipping') return `-- 发货通知单 + 明细
SELECT h.BILL_NO, h.CUST_NO, h.FBILL_TYPE_ID, d.BILL_ROW, m.ITEM_NO, d.SALE_QTY, d.WAREHOUSE_NO
  FROM Z_INV_SALE_OUT h
  JOIN Z_INV_SALE_OUT_ITEM d ON d.BILL_ID = h.PID
  JOIN M_ITEM m ON m.PID = d.ITEM_ID
 WHERE h.BILL_NO LIKE ${l}
 ORDER BY h.BILL_NO, d.BILL_ROW;

-- 自动生成的销售发货单（每张通知单一张）
SELECT BILL_NO, BILL_TYPE, BILL_TYPE_NAME, STATUS, REF_BIZ_NO FROM Z_INV_BILL_REQ WHERE REF_BIZ_NO LIKE ${l} ORDER BY REF_BIZ_NO;`;
  const sh = quote(like.replace(CHAINS.purchase.prefix, DELIVERY_PREFIX));
  return `-- 采购订单行
SELECT p.PO_CODE, p.ROW_DESC, p.ROW_NO, m.ITEM_NO, p.ROW_QTY, p.RCVD_QTY, p.ORDER_TYPE
  FROM M_PURCHASE_ITEM p JOIN M_ITEM m ON m.PID = p.ITEM_ID
 WHERE p.PO_CODE LIKE ${l}
 ORDER BY p.PO_CODE, p.ROW_DESC;

-- 送货单条码（拿去 PDA 收货）
SELECT z.SOURCE_ORDER_NUMBER, z.PO_CODE, z.ROW_DESC, m.ITEM_NO, z.INVENTORY_BATCH, z.PC_QTY, z.VEND_PC
  FROM Z_INV_PRINT z JOIN M_ITEM m ON m.PID = z.ITEM_ID
 WHERE z.SOURCE_ORDER_NUMBER LIKE ${sh}
 ORDER BY z.SOURCE_ORDER_NUMBER, z.ROW_DESC, z.INVENTORY_BATCH;`;
}

/** 清理：只删推送接口直接写的表；单据已经在 WMS 上作业过（收货、上下架、过账）的不要用这个删 */
export function cleanupSql(chain, like) {
  const l = quote(like);
  if (chain === 'picking' || chain === 'returning') return `-- 先跑核对确认范围；已作业（拣货/上架/过账）的单据不要直接删
DELETE FROM Z_INV_BILL_REQ_DTL WHERE REQ_ID IN (SELECT PID FROM Z_INV_BILL_REQ WHERE BARCODE LIKE ${l});
DELETE FROM Z_INV_BILL_REQ WHERE BARCODE LIKE ${l};`;
  if (chain === 'production') return `-- 先跑核对确认范围；已上架入库的条码会进库存，不要直接删
DELETE FROM Z_INV_BILL_REQ_DTL WHERE REQ_ID IN (SELECT PID FROM Z_INV_BILL_REQ WHERE REF_BIZ_NO LIKE ${l});
DELETE FROM Z_INV_BILL_REQ WHERE REF_BIZ_NO LIKE ${l};
DELETE FROM Z_INV_PRINT WHERE INVENTORY_BATCH LIKE ${quote('C' + like)} OR INVENTORY_BATCH LIKE ${quote('P' + like)};
DELETE FROM WMS_LABELS WHERE PRODUCTION_REPORT_FORM LIKE ${l};
DELETE FROM WMS_ITEMS WHERE PRODUCTION_REPORT_FORM LIKE ${l};`;
  if (chain === 'shipping') return `-- 先跑核对确认范围；已拣货出库的不要直接删
DELETE FROM Z_INV_BILL_REQ_DTL WHERE REQ_ID IN (SELECT PID FROM Z_INV_BILL_REQ WHERE REF_BIZ_NO LIKE ${l});
DELETE FROM Z_INV_BILL_REQ WHERE REF_BIZ_NO LIKE ${l};
DELETE FROM Z_INV_SALE_OUT_ITEM WHERE BILL_ID IN (SELECT PID FROM Z_INV_SALE_OUT WHERE BILL_NO LIKE ${l});
DELETE FROM Z_INV_SALE_OUT WHERE BILL_NO LIKE ${l};`;
  const sh = quote(like.replace(CHAINS.purchase.prefix, DELIVERY_PREFIX));
  return `-- 先跑核对确认范围；已收货的条码会进库存，不要直接删
DELETE FROM Z_INV_PRINT WHERE SOURCE_ORDER_NUMBER LIKE ${sh};
DELETE FROM M_PURCHASE_ITEM WHERE PO_CODE LIKE ${l};`;
}
