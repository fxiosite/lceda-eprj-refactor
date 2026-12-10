// gen_pcb.js - Import schematic into PCB, draw 40x32mm R2 board outline, place all 19 components, run layout DRC
const MM = 39.37007874;
const W = 40 * MM;
const H = 32 * MM;
const R = 2 * MM;

const schs = await eda.dmt_Schematic.getAllSchematicsInfo();
const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
if (!schs?.length || !pcbs?.length) throw new Error('Missing schematic or PCB');
const schUuid = schs[0].uuid;
const pcbUuid = pcbs[0].uuid;

// Ensure board link matches current schUuid & pcbUuid
let boards = await eda.dmt_Board.getAllBoardsInfo();
const linked = (boards || []).find(b => b.schematic?.uuid === schUuid && b.pcb?.uuid === pcbUuid);
if (!linked) {
  for (const b of boards || []) {
    await eda.dmt_Board.deleteBoard(b.name);
  }
  await eda.dmt_Project.waitForReady();
  await eda.dmt_Board.createBoard(schUuid, pcbUuid);
  await eda.dmt_Project.waitForReady();
  await new Promise(r => eda.sys_Timer.setTimeoutTimer('wait-link-' + Math.random(), 1000, r));
}

const tabId = await eda.dmt_EditorControl.openDocument(pcbUuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId);

// 1. Import changes from schematic (force=true skips GUI popup)
const importRes = await eda.pcb_Document.importChanges(schUuid, true);
await new Promise(r => eda.sys_Timer.setTimeoutTimer('wait-imp-' + Math.random(), 2000, r));

// 2. Replace board outline on Layer 11
const oldPolys = await eda.pcb_PrimitivePolyline.getAll();
const outlineIds = (oldPolys || []).filter(p => p.getState_Layer() === 11).map(p => p.getState_PrimitiveId());
if (outlineIds.length) await eda.pcb_PrimitivePolyline.delete(outlineIds);

let poly = eda.pcb_MathPolygon.createPolygon(['R', 0, H, W, H, 0, R]);
let center = poly.getCenter();
if (Math.abs(center.y - H / 2) > 50) {
  poly = eda.pcb_MathPolygon.createPolygon(['R', 0, 0, W, H, 0, R]);
  center = poly.getCenter();
}
await eda.pcb_PrimitivePolyline.create('', 11, poly, 10, false);

// 3. Component placement (mm, rotation in deg) mirroring 参考电路.jpeg
const placement = {
  // Left: Rotary potentiometer + Power LED
  RV1: { x: 7.5,  y: 18.0, rot: 270 },
  D7:  { x: 6.0,  y: 5.0,  rot: 0 },
  R1:  { x: 10.5, y: 5.0,  rot: 0 },

  // Top-center: Bulk electrolytic + decoupling + pull-up
  C2:  { x: 14.5, y: 27.5, rot: 0 },
  C1:  { x: 20.5, y: 26.5, rot: 0 },
  R2:  { x: 26.5, y: 27.5, rot: 0 },

  // Center: NE555 + steering diodes + timing caps
  D1:  { x: 15.0, y: 22.5, rot: 0 },
  D2:  { x: 21.0, y: 22.5, rot: 0 },
  U1:  { x: 19.5, y: 17.0, rot: 0 },
  C3:  { x: 15.0, y: 12.2, rot: 0 },
  C4:  { x: 20.0, y: 12.2, rot: 0 },

  // Middle-right: 2A PTC fuse + SS14 flyback diode
  F1:  { x: 27.5, y: 20.5, rot: 90 },
  D3:  { x: 27.5, y: 12.5, rot: 90 },

  // Bottom-center: 9926B Dual N-MOSFET + gate/pulldown resistors
  R8:  { x: 14.5, y: 8.5,  rot: 0 },
  R9:  { x: 14.5, y: 5.0,  rot: 0 },
  Q1:  { x: 21.0, y: 6.5,  rot: 0 },
  R3:  { x: 27.5, y: 6.5,  rot: 0 },
  R4:  { x: 27.5, y: 3.5,  rot: 0 },

  // Right edge: 4P 5.08mm screw terminal block
  J1:  { x: 35.0, y: 16.0, rot: 270 },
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

await eda.pcb_Document.zoomToBoardOutline();
await eda.pcb_Document.save();

// Phase 1 Layout DRC (check clearance / overlap before routing)
const drcRaw = await eda.pcb_Drc.check(true, false, true);
const nonConnErrors = (Array.isArray(drcRaw) ? drcRaw : []).filter(
  e => !String(e.type || e.name || e.rule || '').toLowerCase().includes('connection')
);

return {
  outlineCenterMm: { x: +(center.x / MM).toFixed(2), y: +(center.y / MM).toFixed(2) },
  totalComps: (allComps || []).length,
  moved,
  missing,
  drcTotal: Array.isArray(drcRaw) ? drcRaw.length : drcRaw,
  nonConnErrors,
};
