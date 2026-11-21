import assert from 'node:assert/strict';
import { callbackTemplate, checkCallback, fillScanned, seedTasks, unwrapBaseView } from '../src/asrsTemplates.js';

const now = new Date(2026, 10, 16, 9, 5, 7);
const seeds = seedTasks(now);
const task = (s) => ({ api: s.api, appId: s.appId, body: JSON.stringify(s.body) });

// WCS003 -> WCS004：带入物料、批次、仓库、数量，条码留空
const inbound = JSON.parse(callbackTemplate(task(seeds[0]), ['LK003'], now));
assert.equal(inbound.CREATE_DATE, '2026-11-16 09:05:07');
assert.equal(inbound.DETAILS.length, 2);
assert.deepEqual(inbound.DETAILS[0], { ITEM_NO: 'CCA-00028734-10922', REQ_INVENTORY_BATCH: 'LFP20260920A', WAREHOUSE_NO: 'LK003', SHIPPING_SPACE: 'A01-01-01', INVENTORY_BATCH: '', TRAYCODE: 'TP001', REQ_QTY: '500' });
assert.ok(checkCallback('WCS004', JSON.stringify(inbound)).some((p) => p.includes('INVENTORY_BATCH')));

// WCS005 -> WCS006：仓库取立库配置，托盘取指定托盘的第一个
const out = { api: 'WCS005', body: JSON.stringify({ BILL_NO: 'D1', DETAILS: [{ ITEM_NO: 'A', REQ_INVENTORY_BATCH: '', REQ_QTY: '10', TRAYCODE: 'T9//T8' }] }) };
const outDraft = JSON.parse(callbackTemplate(out, ['LK001'], now));
assert.equal(outDraft.DETAILS[0].WAREHOUSE_NO, 'LK001');
assert.equal(outDraft.DETAILS[0].TRAYCODE, 'T9');

// 扫码：先填同物料空行，再扫第二包时复制一行
const view = (barcode, qty) => ({ INVENTORY_BATCH: barcode, ITEM_NO: 'A', REQ_INVENTORY_BATCH: 'B1', PC_QTY: qty });
let text = fillScanned(JSON.stringify(outDraft), view('XH-1', 6), ['LK001']);
let parsed = JSON.parse(text);
assert.equal(parsed.DETAILS.length, 1);
assert.equal(parsed.DETAILS[0].INVENTORY_BATCH, 'XH-1');
assert.equal(parsed.DETAILS[0].REQ_QTY, '6');
text = fillScanned(text, view('XH-2', 4), ['LK001']);
parsed = JSON.parse(text);
assert.equal(parsed.DETAILS.length, 2);
assert.equal(parsed.DETAILS[1].TRAYCODE, 'T9');
assert.deepEqual(checkCallback('WCS006', text), []);
assert.throws(() => fillScanned(text, view('XH-2', 4)), /已在回调报文中/);
assert.throws(() => fillScanned('{bad', view('X', 1)), /不是有效的 JSON/);

// WCS002 返回包装 / 不包装都能取到
assert.equal(unwrapBaseView('{"code":"00000","data":{"ITEM_NO":"A","INVENTORY_BATCH":"X"}}').INVENTORY_BATCH, 'X');
assert.equal(unwrapBaseView('{"ITEM_NO":"A","INVENTORY_BATCH":"Y"}').INVENTORY_BATCH, 'Y');
assert.equal(unwrapBaseView('{"code":"S0002","msg":"条码不存在"}'), null);

// WCS008 -> WCS009：盘点数量默认等于账面
const check = JSON.parse(callbackTemplate(task(seeds[4]), ['LK001'], now));
assert.equal(check.REQ_DATE, '2026-11-16');
assert.equal(check.DETAILS[0].INVENTORY_BATCH, 'LFP20260920A');
assert.equal(check.DETAILS[0].QTY_PD, 500);
assert.deepEqual(checkCallback('WCS009', JSON.stringify(check)), []);

// WCS007 无回调
assert.equal(callbackTemplate(task(seeds[3]), [], now), '');
console.log('ASRS template checks passed.');
