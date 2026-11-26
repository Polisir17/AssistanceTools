import assert from 'node:assert/strict';
import { batchStamp, buildRequests, cleanupSql, judge, parseLines, splitLabels, validate, verifySql } from '../src/testDataTemplates.js';

const now = new Date(2026, 10, 26, 15, 30, 7);
const stamp = batchStamp(now);
assert.equal(stamp, '2611261530');

// 物料行：空格 / Tab / 逗号，第三列可选；数量不合法报行号
const parsed = parseLines('A-1 10\nB-2\t5.5\tLOT1\n\nC-3,0\nD-4');
assert.deepEqual(parsed.rows, [{ code: 'A-1', qty: '10', extra: '' }, { code: 'B-2', qty: '5.5', extra: 'LOT1' }]);
assert.equal(parsed.problems.length, 2);
assert.ok(parsed.problems[0].startsWith('第 4 行'));

// 校验：必填、数量范围
assert.ok(validate('picking', { count: '0', lines: '', createBy: '' }).includes('单据数量要在 1~200 之间'));
assert.ok(validate('picking', { count: '1', lines: 'A 1', createBy: 'T', warehouse: 'X', workshop: 'W', workProcedure: 'P' }).includes('工单号不能为空'));
assert.deepEqual(validate('shipping', { count: '2', lines: 'A 1', createBy: 'T', customerCode: 'C', customerName: 'N', warehouse: 'W' }), []);

// 生产领料：MES 报文，apiMethod 在顶层，C01 才会带出直接调拨
const pick = buildRequests('picking', { lines: 'A 10\nB 2', createBy: 'T', planOrder: 'PO1', warehouse: 'XB01', workshop: 'W', workProcedure: 'P' }, stamp, 3, now);
assert.equal(pick.billNo, 'TLL2611261530-003');
assert.equal(pick.steps[0].target, 'mes');
const pd = pick.steps[0].body.params.DATA[0];
assert.equal(pick.steps[0].body.apiMethod, 'PRODUCTION_PICKUP_REPLENISHMENT');
assert.equal(pd.orderType, 'C01');
assert.equal(pd.mainOrder, 'PO1');
assert.equal(pd.sourceNumber, 'TLL2611261530-003');
for (const f of ['factoryCode', 'mesSystemType', 'sourceNumber', 'orderType', 'createBy', 'operation']) assert.ok(pd[f] != null, f);
for (const f of ['sourceRowNumber', 'mesItemId', 'ownerCode', 'workshop', 'workProcedure', 'materialCode', 'orderedQty']) assert.ok(pd.items[1][f] != null, f);
assert.equal(pd.items[1].sourceRowNumber, '2');

// 生产退料：params.data 是对象，snLists 必须给空数组
const ret = buildRequests('returning', { lines: 'A 3 LOT9', createBy: 'T', planOrder: 'PO1', warehouse: 'W1', classProcess: 'C' }, stamp, 1, now);
const rd = ret.steps[0].body.params.data;
assert.equal(rd.orderNumber, 'TTL2611261530-001');
assert.equal(rd.isLineSide, 'N');
assert.deepEqual(rd.itemLists[0].snLists, []);
assert.equal(rd.itemLists[0].batchNo, 'LOT9');

// 生产入库汇报：data 在顶层；PB 只有箱码，SFC 多一层栈板码
assert.ok(validate('production', { count: '1', lines: 'A 2.5', createBy: 'T', planOrder: 'MO1' }).some((p) => p.includes('整数')));
const pb = buildRequests('production', { lines: 'A 120 50', createBy: 'T', planOrder: 'MO1', signboard: 'PB', unit: 'PCS' }, stamp, 1, now);
const pbd = pb.steps[0].body.data;
assert.equal(pb.steps[0].body.apiMethod, 'PRODUCTIONREPORTFORM');
assert.equal(pb.steps[0].target, 'mes');
assert.equal(pbd.listItems[0].productionReportForm, 'TRK2611261530-001');
assert.deepEqual(pbd.labelsList.map((l) => [l.sn, l.snType, l.qty]), [['CTRK2611261530-001-01-001', '2', 50], ['CTRK2611261530-001-01-002', '2', 50], ['CTRK2611261530-001-01-003', '2', 20]]);
for (const f of ['sn', 'batchNo', 'planOrder', 'productionDate', 'failureDate']) assert.ok(pbd.labelsList[0][f], f);
const sfc = buildRequests('production', { lines: 'A 100 50', createBy: 'T', planOrder: 'MO1', signboard: 'SFC' }, stamp, 1, now).steps[0].body.data;
assert.equal(sfc.signboard, 'SFC');
assert.deepEqual(sfc.labelsList.map((l) => [l.snType, l.pSn, l.qty]), [['3', '', 100], ['2', 'PTRK2611261530-001-01', 50], ['2', 'PTRK2611261530-001-01', 50]]);
assert.ok(cleanupSql('production', 'TRK26%').includes("DELETE FROM WMS_ITEMS WHERE PRODUCTION_REPORT_FORM LIKE 'TRK26%';"));

// 发货通知：分录 ID 负数且同批内唯一
const ship = buildRequests('shipping', { lines: 'A 800\nB 200', createBy: 'T', customerCode: 'C', customerName: 'N', warehouse: 'W', billType: 'FHTZD06' }, stamp, 2, now);
const sd = ship.steps[0].body.params.DATA[0];
assert.equal(ship.steps[0].body.params.apiMethod, 'SHIPPING_NOTICE');
assert.equal(sd.FBILL_TYPE_ID, 'FHTZD06');
assert.equal(sd.ITEMS[0].FENTRY_ID, '-261126153000201');
assert.equal(sd.ITEMS[0].DELIVERY_TIME, '2026-12-03');
assert.notEqual(sd.ITEMS[0].FENTRY_ID, sd.ITEMS[1].FENTRY_ID);

// 采购：两步，送货单行对上采购订单号和行号
const pur = buildRequests('purchase', { lines: 'A 25', createBy: 'T', supplierCode: 'V1', warehouse: 'W', orderType: 'CGDD01_SYS', packQty: '10' }, stamp, 1, now);
assert.equal(pur.steps.length, 2);
const po = pur.steps[0].body.params.DATA[0];
const dl = pur.steps[1].body.params.DATA[0];
assert.equal(po.sourceOrderNumber, 'TCG2611261530-001');
assert.equal(po.purchaseDate, '2026-11-26 15:30:07');
assert.equal(po.items[0].sourceRowNumber, 1);
assert.equal(po.items[0].supplier, 'V1');
assert.ok(po.items[0].fentryId < 0);
assert.equal(dl.sourceOrderNumber, 'TSH2611261530-001');
assert.equal(dl.items[0].supplierOrderNumber, 'TCG2611261530-001');
assert.equal(dl.items[0].supplierRowNumber, '1');
assert.deepEqual(dl.items[0].labels.map((l) => [l.sn, l.qty]), [['TSH2611261530-001-01-001', '10'], ['TSH2611261530-001-01-002', '10'], ['TSH2611261530-001-01-003', '5']]);
assert.equal(dl.items[0].labels[0].effectDate, '2029-11-25');

// 不拆包：整行一个条码；小数不丢精度
assert.deepEqual(splitLabels('S', 1, 7.5, 0, 'L', now).map((l) => l.qty), ['7.5']);
assert.deepEqual(splitLabels('S', 1, 0.3, 0.1, 'L', now).map((l) => l.qty), ['0.1', '0.1', '0.1']);

// 返回判断
assert.deepEqual(judge(200, '{"success":true,"msg":"ok"}'), { ok: true, msg: 'ok' });
assert.equal(judge(200, '{"success":false,"msg":"物料不存在"}').ok, false);
assert.equal(judge(0, '连接 WMS 失败').ok, false);
assert.equal(judge(200, '<html>').ok, false);

// SQL：采购的送货单前缀跟着换；清理只按测试前缀
assert.ok(verifySql('purchase', 'TCG2611261530-%').includes("SOURCE_ORDER_NUMBER LIKE 'TSH2611261530-%'"));
assert.ok(cleanupSql('shipping', 'TFH%').includes("DELETE FROM Z_INV_SALE_OUT WHERE BILL_NO LIKE 'TFH%';"));
assert.ok(cleanupSql('picking', "T'X%").includes("LIKE 'T''X%'"));

console.log('testDataTemplates tests passed');
