// gen_pcb_v2.js - v2 48x36mm PCB: 4x M3 holes, 0 body overlaps, wide 2A power traces, per-pin J1 silkscreen, strict DRC 0
const MM = 39.37007874;
const W = 48 * MM;
const H = 36 * MM;
const R = 2.5 * MM;
const INSET = 0.5 * MM;

const schs = await eda.dmt_Schematic.getAllSchematicsInfo();
const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
const schUuid = schs[0].uuid;
const pcbUuid = pcbs[0].uuid;

const tabId = await eda.dmt_EditorControl.openDocument(pcbUuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId);

// 1. Import v2 schematic changes (force=true)
await eda.pcb_Document.importChanges(schUuid, true);
await new Promise(r => eda.sys_Timer.setTimeoutTimer('wait-imp2-' + Math.random(), 2000, r));

// 2. Replace board outline (48x36mm R2.5) on Layer 11
const oldPolys = await eda.pcb_PrimitivePolyline.getAll();
const outlineIds = (oldPolys || []).filter(p => p.getState_Layer() === 11).map(p => p.getState_PrimitiveId());
if (outlineIds.length) await eda.pcb_PrimitivePolyline.delete(outlineIds);
const poly = eda.pcb_MathPolygon.createPolygon(['R', 0, H, W, H, 0, R]);
await eda.pcb_PrimitivePolyline.create('', 11, poly, 10, false);

// 3. Remove any standalone mounting holes from previous runs and create 4x M3 NPTH holes
const oldPads = await eda.pcb_PrimitivePad.getAll();
const mhIds = (oldPads || []).filter(p => String(p.getState_PadNumber() || '').startsWith('MH')).map(p => p.getState_PrimitiveId());
if (mhIds.length) await eda.pcb_PrimitivePad.delete(mhIds);

const m3Holes = [
  { num: 'MH1', x: 4.0,  y: 4.0 },
  { num: 'MH2', x: 44.0, y: 4.0 },
  { num: 'MH3', x: 4.0,  y: 32.0 },
  { num: 'MH4', x: 44.0, y: 32.0 },
];
for (const h of m3Holes) {
  await eda.pcb_PrimitivePad.create(12, h.num, h.x * MM, h.y * MM, 0, ['ELLIPSE', 126, 126], '', ['ROUND', 126], 0, 0, 0, false, 0);
}

// 4. Spacious, collision-free placement for all 22 components (mm)
const placement = {
  // Left edge: Horizontal RK097N potentiometer + LED/R1
  RV1: { x: 8.5,  y: 18.5, rot: 270 },
  D7:  { x: 10.5, y: 7.0,  rot: 0 },
  R1:  { x: 10.5, y: 3.6,  rot: 0 },

  // Top-center: Decoupling + 100uF electrolytic + R2
  C2:  { x: 15.5, y: 31.0, rot: 0 },
  C1:  { x: 23.0, y: 29.8, rot: 0 },
  R2:  { x: 30.5, y: 31.0, rot: 0 },

  // Middle-center: Steering diodes + R6 + NE555 + timing/clamp
  D1:  { x: 17.5, y: 23.8, rot: 0 },
  D2:  { x: 23.5, y: 23.8, rot: 0 },
  R6:  { x: 29.0, y: 23.8, rot: 0 },
  U1:  { x: 22.0, y: 17.5, rot: 0 },
  C3:  { x: 16.5, y: 12.2, rot: 0 },
  C4:  { x: 21.5, y: 12.2, rot: 0 },
  R5:  { x: 26.5, y: 12.2, rot: 0 },
  ZD1: { x: 16.5, y: 9.0,  rot: 0 },

  // Bottom-center: 9926B Dual N-MOSFET + gate & pulldown resistors
  R8:  { x: 16.5, y: 5.8,  rot: 0 },
  R9:  { x: 16.5, y: 3.0,  rot: 0 },
  Q1:  { x: 24.0, y: 5.8,  rot: 0 },
  R3:  { x: 31.2, y: 7.2,  rot: 0 },
  R4:  { x: 31.2, y: 4.0,  rot: 0 },

  // Middle-right: 2A PTC fuse + SS34 3A flyback diode (well clear of J1)
  F1:  { x: 34.0, y: 22.0, rot: 90 },
  D3:  { x: 34.0, y: 13.5, rot: 90 },

  // Right edge: 4P 5.08mm terminal block (well inside 48mm right edge!)
  J1:  { x: 41.2, y: 18.0, rot: 270 },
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

// 5. Clear old pours, silkscreen strings, and routing; then run auto-router
const oldPours = await eda.pcb_PrimitivePour.getAll();
if (oldPours?.length) await eda.pcb_PrimitivePour.delete(oldPours.map(p => p.getState_PrimitiveId()));
const oldStrs = await eda.pcb_PrimitiveString.getAll();
if (oldStrs?.length) await eda.pcb_PrimitiveString.delete(oldStrs.map(s => s.getState_PrimitiveId()));

await eda.pcb_Document.clearRouting();
const routeRes = await eda.pcb_Document.autoRouting({
  cornerStyle: EPCB_AutoRoutingCornerStyle.DEGREE_45,
  optimization: EPCB_AutoRoutingOptimization.COMPLETION,
});

// 6. Widen 2A power tracks (VIN_RAW & MOTOR_N -> 40 mil, VCC -> 25 mil)
const allLines = await eda.pcb_PrimitiveLine.getAll();
let widenedCount = 0;
for (const ln of allLines || []) {
  const net = ln.getState_Net();
  let targetW = null;
  if (net === 'VIN_RAW' || net === 'MOTOR_N') targetW = 40;
  else if (net === 'VCC') targetW = 24;
  if (targetW && ln.getState_LineWidth() < targetW) {
    const al = ln.toAsync();
    al.setState_LineWidth(targetW);
    await al.done();
    widenedCount++;
  }
}

// 7. Pour Top & Bottom GND solid copper pours
const pourPoly = eda.pcb_MathPolygon.createPolygon(['R', INSET, H - INSET, W - 2 * INSET, H - 2 * INSET, 0, 2.0 * MM]);
const pourTop = await eda.pcb_PrimitivePour.create('GND', 1, pourPoly, 'solid', false, 'GND_TOP', 0, 10, false);
const pourBot = await eda.pcb_PrimitivePour.create('GND', 2, pourPoly, 'solid', false, 'GND_BOT', 0, 10, false);
if (pourTop?.rebuildCopperRegion) await pourTop.rebuildCopperRegion();
if (pourBot?.rebuildCopperRegion) await pourBot.rebuildCopperRegion();

// 8. Top Silkscreen (Layer 3): Title, SPEED, and per-pin J1 labels (IN+, IN-, M+, M-)
const labels = [
  { text: 'DC-PWM-555 v2', x: 10.0, y: 34.2, size: 42, lw: 7, align: 5 },
  { text: '5-12V 2A',      x: 34.0, y: 34.2, size: 38, lw: 6, align: 5 },
  { text: 'SPEED',         x: 8.5,  y: 10.8, size: 36, lw: 6, align: 5 },
  // J1 pins at rot=270 (top-to-bottom: 1=IN+, 2=IN-, 3=M+, 4=M- or verify via J1 pads!)
];

// Dynamically read J1 pad coordinates so IN+, IN-, M+, M- sit right next to the exact pads!
const j1Comp = (allComps || []).find(c => c.getState_Designator() === 'J1');
const j1Pads = {};
if (j1Comp) {
  const pads = await eda.pcb_PrimitivePad.getAll();
  for (const p of pads || []) {
    const net = p.getState_Net();
    const px = p.getState_X() / MM;
    const py = p.getState_Y() / MM;
    if (px > 37 && px < 46) {
      if (net === 'VIN_RAW') j1Pads['IN+'] = { x: px, y: py };
      else if (net === 'GND') j1Pads['IN-'] = { x: px, y: py };
      else if (net === 'VCC') j1Pads['M+'] = { x: px, y: py };
      else if (net === 'MOTOR_N') j1Pads['M-'] = { x: px, y: py };
    }
  }
}
for (const [lbl, pt] of Object.entries(j1Pads)) {
  labels.push({ text: lbl, x: 46.2, y: pt.y, size: 32, lw: 5, align: 5 });
}

for (const l of labels) {
  await eda.pcb_PrimitiveString.create(3, l.x * MM, l.y * MM, l.text, 'default', l.size, l.lw, l.align, 0, false, 0, false, false);
}

await new Promise(r => eda.sys_Timer.setTimeoutTimer('wait-v2-' + Math.random(), 1500, r));
await eda.pcb_Document.zoomToBoardOutline();
await eda.pcb_Document.save();

const drcStrict = await eda.pcb_Drc.check(true, false, false);
const drcDetail = await eda.pcb_Drc.check(true, false, true);
const ratlines = await eda.pcb_Document.getRatlines();

return {
  totalComps: (allComps || []).length,
  moved,
  missing,
  routeRes,
  widenedCount,
  j1Pads,
  ratlineCount: Array.isArray(ratlines) ? ratlines.length : (ratlines?.total ?? ratlines),
  drcStrict,
  drcDetailCount: Array.isArray(drcDetail) ? drcDetail.length : drcDetail,
  drcDetail: Array.isArray(drcDetail) ? drcDetail.slice(0, 5) : drcDetail,
};
