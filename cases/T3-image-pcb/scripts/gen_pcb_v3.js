// gen_pcb_v3.js - v3 54x40mm PCB: 33 components, 4x M3 holes, 45mil power/ISENSE trunks, SCR latch, SMBJ15A, strict DRC 0
const MM = 39.37007874;
const W = 54 * MM;
const H = 40 * MM;
const R = 2.5 * MM;
const INSET = 0.5 * MM;

let step = 'init';
try {
const schs = await eda.dmt_Schematic.getAllSchematicsInfo();
const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
const schUuid = schs[0].uuid;
const pcbUuid = pcbs[0].uuid;

step = 'open';
const tabId = await eda.dmt_EditorControl.openDocument(pcbUuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId);

step = 'import';
await eda.pcb_Document.importChanges(schUuid, true);
await new Promise(r => eda.sys_Timer.setTimeoutTimer('wait-imp3-' + Math.random(), 2000, r));

step = 'outline';
const oldPolys = await eda.pcb_PrimitivePolyline.getAll();
const outlineIds = (oldPolys || []).filter(p => p.getState_Layer() === 11).map(p => p.getState_PrimitiveId());
if (outlineIds.length) await eda.pcb_PrimitivePolyline.delete(outlineIds);
const poly = eda.pcb_MathPolygon.createPolygon(['R', 0, H, W, H, 0, R]);
await eda.pcb_PrimitivePolyline.create('', 11, poly, 10, false);

step = 'mh';
const oldPads = await eda.pcb_PrimitivePad.getAll();
const mhTargets = [
  { num: 'MH1', x: 4.0,  y: 4.0 },
  { num: 'MH2', x: 50.0, y: 4.0 },
  { num: 'MH3', x: 4.0,  y: 36.0 },
  { num: 'MH4', x: 50.0, y: 36.0 },
];
const existingMh = {};
for (const p of oldPads || []) {
  const num = String(p.getState_PadNumber() || '');
  if (num.startsWith('MH')) existingMh[num] = p;
}
for (const h of mhTargets) {
  if (existingMh[h.num]) {
    const ap = existingMh[h.num].toAsync();
    ap.setState_X(h.x * MM);
    ap.setState_Y(h.y * MM);
    await ap.done();
  } else {
    await eda.pcb_PrimitivePad.create(12, h.num, h.x * MM, h.y * MM, 0, ['ELLIPSE', 126, 126], '', ['ROUND', 126], 0, 0, 0, false, 0);
  }
}
step = 'place';

// 4. Clean, zero-collision placement for all 33 components (mm)
const placement = {
  // Left edge: Horizontal RK097N pot + PWR(Green) & FAULT(Red) LEDs
  RV1:  { x: 8.5,  y: 22.0, rot: 270 },
  D7:   { x: 10.5, y: 9.5,  rot: 0 },
  R1:   { x: 15.0, y: 9.5,  rot: 0 },
  D8:   { x: 10.5, y: 5.5,  rot: 0 },
  R14:  { x: 15.0, y: 5.5,  rot: 0 },

  // Top-center: Power filtering + SMBJ15A 24V misplug TVS + R2
  C2:   { x: 15.0, y: 35.0, rot: 0 },
  C1:   { x: 22.0, y: 34.0, rot: 0 },
  TVS1: { x: 31.0, y: 34.5, rot: 0 },
  R2:   { x: 38.5, y: 35.0, rot: 0 },

  // Upper-middle: NE555 + steering diodes + timing & clamp
  D1:   { x: 17.5, y: 27.8, rot: 0 },
  D2:   { x: 23.5, y: 27.8, rot: 0 },
  R6:   { x: 29.5, y: 27.8, rot: 0 },
  U1:   { x: 22.5, y: 21.8, rot: 0 },
  C3:   { x: 15.0, y: 16.0, rot: 0 },
  C4:   { x: 19.5, y: 16.0, rot: 0 },
  R5:   { x: 24.0, y: 16.0, rot: 0 },
  ZD1:  { x: 29.0, y: 16.0, rot: 0 },
  R8:   { x: 34.5, y: 16.0, rot: 0 },

  // Lower-left-center: 2-transistor SCR Stall Latch (Q2, Q3, C5, R7, R11, R12, R13)
  R11:  { x: 15.0, y: 13.0, rot: 0 },
  Q3:   { x: 20.5, y: 11.5, rot: 0 },
  R13:  { x: 20.5, y: 7.5,  rot: 0 },
  R12:  { x: 20.5, y: 4.0,  rot: 0 },
  Q2:   { x: 26.0, y: 11.5, rot: 0 },
  C5:   { x: 26.0, y: 7.5,  rot: 0 },
  R7:   { x: 26.0, y: 4.0,  rot: 0 },

  // Lower-right-center: 9926B Dual N-MOSFET + 0.22R 2512 Shunt + Gate resistors
  R9:   { x: 31.0, y: 11.0, rot: 0 },
  Q1:   { x: 35.8, y: 10.5, rot: 0 },
  R10:  { x: 35.5, y: 4.0,  rot: 0 },
  R3:   { x: 42.0, y: 8.5,  rot: 0 },
  R4:   { x: 42.0, y: 5.0,  rot: 0 },

  // Right power column: F1 (2A PTC) + D3 (SS34 3A) aligned top-to-bottom + J1 4P terminal
  F1:   { x: 39.5, y: 26.5, rot: 270 },
  D3:   { x: 39.5, y: 17.5, rot: 270 },
  J1:   { x: 47.2, y: 20.0, rot: 270 },
};

const allComps = await eda.pcb_PrimitiveComponent.getAll();
let moved = 0;
const missing = [];
for (const c of allComps || []) {
  const des = c.getState_Designator();
  const pos = placement[des];
  if (!pos) { missing.push(des); continue; }
  const ac = c.toAsync();
  ac.setState_X(pos.x * MM);
  ac.setState_Y(pos.y * MM);
  ac.setState_Rotation(pos.rot);
  await ac.done();
  moved++;
}

step = 'clear';
// 5. Clear all old pours, lines, vias, strings
const oldPours = await eda.pcb_PrimitivePour.getAll();
if (oldPours?.length) await eda.pcb_PrimitivePour.delete(oldPours.map(p => p.getState_PrimitiveId()));
const oldLines = await eda.pcb_PrimitiveLine.getAll();
if (oldLines?.length) await eda.pcb_PrimitiveLine.delete(oldLines.map(l => l.getState_PrimitiveId()));
const oldVias = await eda.pcb_PrimitiveVia.getAll();
if (oldVias?.length) await eda.pcb_PrimitiveVia.delete(oldVias.map(v => v.getState_PrimitiveId()));
const oldStrs = await eda.pcb_PrimitiveString.getAll();
if (oldStrs?.length) await eda.pcb_PrimitiveString.delete(oldStrs.map(s => s.getState_PrimitiveId()));

step = 'power';
// 6. Pre-route 40-45 mil 2A power trunks (VIN_RAW, VCC, MOTOR_N, ISENSE)
const pads = await eda.pcb_PrimitivePad.getAll();
const byNet = {};
for (const p of pads || []) {
  const net = p.getState_Net();
  if (!net) continue;
  byNet[net] = byNet[net] || [];
  byNet[net].push({
    x: p.getState_X(),
    y: p.getState_Y(),
    xmm: +(p.getState_X() / MM).toFixed(2),
    ymm: +(p.getState_Y() / MM).toFixed(2),
  });
}

async function powerTrack(net, x1, y1, x2, y2, w = 45) {
  if (Math.hypot(x2 - x1, y2 - y1) < 1) return;
  await eda.pcb_PrimitiveLine.create(net, 1, x1, y1, x2, y2, w, false);
}

// VIN_RAW: J1.1 -> F1.1 (45 mil)
const j1Vin = (byNet['VIN_RAW'] || []).find(p => p.xmm > 44);
const f1Vin = (byNet['VIN_RAW'] || []).find(p => p.xmm < 44);
if (j1Vin && f1Vin) {
  await powerTrack('VIN_RAW', j1Vin.x, j1Vin.y, f1Vin.x, j1Vin.y, 45);
  await powerTrack('VIN_RAW', f1Vin.x, j1Vin.y, f1Vin.x, f1Vin.y, 45);
}

// VCC power trunk: F1.2 -> D3.1 -> J1.3 (40 mil)
const j1Vcc = (byNet['VCC'] || []).find(p => p.xmm > 44);
const f1Vcc = (byNet['VCC'] || []).find(p => p.xmm > 37 && p.xmm < 42 && p.ymm > 22);
const d3Vcc = (byNet['VCC'] || []).find(p => p.xmm > 37 && p.xmm < 42 && p.ymm < 22);
if (f1Vcc && d3Vcc && j1Vcc) {
  await powerTrack('VCC', f1Vcc.x, f1Vcc.y, d3Vcc.x, d3Vcc.y, 40);
  await powerTrack('VCC', d3Vcc.x, d3Vcc.y, j1Vcc.x, j1Vcc.y, 40);
}

// MOTOR_N: J1.4 -> D3.2 -> Q1 Drains (45 mil trunk + 24 mil Q1 drain bus)
const j1Mot = (byNet['MOTOR_N'] || []).find(p => p.xmm > 44);
const d3Mot = (byNet['MOTOR_N'] || []).find(p => p.xmm > 37 && p.xmm < 42);
const q1Drains = (byNet['MOTOR_N'] || []).filter(p => p.xmm < 39 && p.ymm < 15).sort((a, b) => a.x - b.x);
if (j1Mot && d3Mot && q1Drains.length >= 4) {
  await powerTrack('MOTOR_N', q1Drains[0].x, q1Drains[0].y, q1Drains[q1Drains.length - 1].x, q1Drains[q1Drains.length - 1].y, 24);
  const qRight = q1Drains[q1Drains.length - 1];
  await powerTrack('MOTOR_N', qRight.x, qRight.y, d3Mot.x, d3Mot.y, 35);
  await powerTrack('MOTOR_N', d3Mot.x, d3Mot.y, j1Mot.x, j1Mot.y, 45);
}

step = 'route';
// 7. Auto-route all remaining signal nets while KEEPING our 40-45 mil power trunks
const routeRes = await eda.pcb_Document.autoRouting({
  cornerStyle: EPCB_AutoRoutingCornerStyle.DEGREE_45,
  existingPrimitiveMode: EPCB_AutoRoutingExistingPrimitiveMode.KEEP,
  optimization: EPCB_AutoRoutingOptimization.COMPLETION,
});

step = 'pour';
// 8. Pour Top & Bottom GND solid copper pours
const pourPoly = eda.pcb_MathPolygon.createPolygon(['R', INSET, H - INSET, W - 2 * INSET, H - 2 * INSET, 0, 2.0 * MM]);
const pourTop = await eda.pcb_PrimitivePour.create('GND', 1, pourPoly, 'solid', false, 'GND_TOP', 0, 10, false);
const pourBot = await eda.pcb_PrimitivePour.create('GND', 2, pourPoly, 'solid', false, 'GND_BOT', 0, 10, false);
if (pourTop?.rebuildCopperRegion) await pourTop.rebuildCopperRegion();
if (pourBot?.rebuildCopperRegion) await pourBot.rebuildCopperRegion();

step = 'silk';
// 9. Top Silkscreen labels (Title, 5-12V 2A, PWR, FAULT, SPEED, and per-pin J1 labels)
const labels = [
  { text: 'DC-PWM-555 v3', x: 12.0, y: 38.2, size: 42, lw: 7, align: 5 },
  { text: '5-12V 2A STALL-PROT', x: 35.0, y: 38.2, size: 36, lw: 6, align: 5 },
  { text: 'SPEED', x: 8.5, y: 14.0, size: 36, lw: 6, align: 5 },
  { text: 'PWR',   x: 6.2, y: 9.5,  size: 30, lw: 5, align: 5 },
  { text: 'FAULT', x: 5.8, y: 5.5,  size: 28, lw: 5, align: 5 },
];
const j1Labels = {};
for (const p of pads || []) {
  const net = p.getState_Net();
  const px = p.getState_X() / MM, py = p.getState_Y() / MM;
  if (px > 44) {
    if (net === 'VIN_RAW') j1Labels['IN+'] = py;
    else if (net === 'GND') j1Labels['IN-'] = py;
    else if (net === 'VCC') j1Labels['M+'] = py;
    else if (net === 'MOTOR_N') j1Labels['M-'] = py;
  }
}
for (const [lbl, py] of Object.entries(j1Labels)) {
  labels.push({ text: lbl, x: 52.3, y: py, size: 32, lw: 5, align: 5 });
}
for (const l of labels) {
  await eda.pcb_PrimitiveString.create(3, l.x * MM, l.y * MM, l.text, 'default', l.size, l.lw, l.align, 0, false, 0, false, false);
}

await new Promise(r => eda.sys_Timer.setTimeoutTimer('wait-v3-' + Math.random(), 1500, r));
await eda.pcb_Document.zoomToBoardOutline();
await eda.pcb_Document.save();

const ratlines = await eda.pcb_Document.getRatlines();
const drcStrict = await eda.pcb_Drc.check(true, false, false);
const drcDetail = await eda.pcb_Drc.check(true, false, true);

return {
  totalComps: (allComps || []).length,
  moved,
  missing,
  routeRes,
  ratlineCount: Array.isArray(ratlines) ? ratlines.length : (ratlines?.total ?? ratlines),
  drcStrict,
  drcDetailCount: Array.isArray(drcDetail) ? drcDetail.length : drcDetail,
  drcDetail: Array.isArray(drcDetail) ? drcDetail.slice(0, 5) : drcDetail,
};
} catch (err) {
  throw new Error(`Failed at step=${step}: ${err?.message || err}`);
}
