const { test } = require('node:test');
const assert = require('node:assert/strict');
const { weeklyAlertMessage,supplyMessage }=require('../api/dist/automations/supply-message');
const alert={projectName:'Obra Norte',wbsCode:'S-204',taskName:'Instalar WC',plannedStart:'2026-12-23',
  planVersionNumber:5,requiredQty:1,availableQty:0,shortageQty:1,unit:'unidad',materialName:'WC cerámico',
  erpCheck:{summary:'OC-412 pendiente de despacho'}};
test('weekly alerts separate the quantities and use singular when only one is missing',()=>{
  const text=weeklyAlertMessage(alert);
  assert.match(text,/Plan semanal v5/);
  assert.match(text,/S-204 · Instalar WC/);
  assert.match(text,/23\/12\/2026/);
  assert.match(text,/En bodega\* · 0 unidades/);
  assert.match(text,/Por cubrir\* · 1 unidad\n/);
  assert.match(text,/ERP\* · OC-412 pendiente de despacho/);
});
test('role-specific worksite messages separate the internal ERP from the external supplier',()=>{
  const format=(role,stage)=>supplyMessage({material:'WC',unit:'unidad',remaining:1,available:0},
    [{...alert,erpSummary:alert.erpCheck.summary}],'Obra Norte','Test',role,stage,'Mensaje',true);
  assert.match(format('WAREHOUSE_KEEPER','WAREHOUSE_KEEPER'),/📦.*bodega[\s\S]+físicamente/);
  assert.match(format('FIELD_WORKER','FIELD_WORKER'),/💬 ¿Cuánto falta en terreno/);
  assert.match(format('SITE_CHIEF','REPORT_REVIEW'),/🚚 \*ERP\* · OC-412/);
  const external=format('SUPPLIER','SUPPLIER_WHATSAPP');
  assert.doesNotMatch(external,/OC-412|bodega/);
  assert.match(external.split('\n')[0],/Prueba de coordinación, sin pedido real/);
});
