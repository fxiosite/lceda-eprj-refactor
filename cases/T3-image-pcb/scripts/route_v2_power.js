// route_v2_power.js - Pre-route 45mil 2A power trunks, KEEP them during autoRouting, pour GND, verify strict DRC 0
const MM = 39.37007874;
const W = 48 * MM;
const H = 36 * MM;
const INSET = 0.5 * MM;

const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
const tabId = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId);

// 1. Remove ALL old pours, lines, vias (including any previously locked tracks), and align F1 & D3 (rot=270)
const oldPours = await eda.pcb_PrimitivePour.getAll();
if (oldPours?.length) await eda.pcb_PrimitivePour.delete(oldPours.map(p => p.getState_PrimitiveId()));
const oldLines = await eda.pcb_PrimitiveLine.getAll();
if (oldLines?.length) await eda.pcb_PrimitiveLine.delete(oldLines.map(l => l.getState_PrimitiveId()));
const oldVias = await eda.pcb_PrimitiveVia.getAll();
if (oldVias?.length) await eda.pcb_PrimitiveVia.delete(oldVias.map(v => v.getState_PrimitiveId()));

const allComps = await eda.pcb_PrimitiveComponent.getAll();
for (const c of allComps || []) {
  const des = c.getState_Designator();
  if (des === 'F1' || des === 'D3') {
    const ac = c.toAsync();
    ac.setState_Rotation(270);
    await ac.done();
  }
}

// 2. Locate exact power pad coordinates for J1, F1, D3, Q1
const pads = await eda.pcb_PrimitivePad.getAll();
const byNet = {};
for (const p of pads || []) {
  const net = p.getState_Net();
  if (!net) continue;
  byNet[net] = byNet[net] || [];
  byNet[net].push({
    num: p.getState_PadNumber(),
    x: p.getState_X(),
    y: p.getState_Y(),
    xmm: +(p.getState_X() / MM).toFixed(2),
    ymm: +(p.getState_Y() / MM).toFixed(2),
  });
}

// Helper to draw an orthogonal/45-deg thick copper trace on Top Layer (1)
async function powerTrack(net, x1, y1, x2, y2, w = 45) {
  await eda.pcb_PrimitiveLine.create(net, 1, x1, y1, x2, y2, w, false);
}

// VIN_RAW: J1.1 (x>38) -> F1.1 (x~34) [45 mil]
const vinPads = byNet['VIN_RAW'] || [];
const j1Vin = vinPads.find(p => p.xmm > 38);
const f1Vin = vinPads.find(p => p.xmm < 38);
if (j1Vin && f1Vin) {
  await powerTrack('VIN_RAW', j1Vin.x, j1Vin.y, f1Vin.x, j1Vin.y, 45);
  await powerTrack('VIN_RAW', f1Vin.x, j1Vin.y, f1Vin.x, f1Vin.y, 45);
}

// VCC power trunk: F1.2 (x~34, y~19-25) -> D3.1 (x~34, y~10-16) -> J1.3 (x>38, y~15.5) [40 mil]
const vccPads = byNet['VCC'] || [];
const j1Vcc = vccPads.find(p => p.xmm > 38);
const f1Vcc = vccPads.find(p => p.xmm > 32 && p.xmm < 36 && p.ymm > 18);
const d3Vcc = vccPads.find(p => p.xmm > 32 && p.xmm < 36 && p.ymm < 18);
if (f1Vcc && d3Vcc && j1Vcc) {
  await powerTrack('VCC', f1Vcc.x, f1Vcc.y, d3Vcc.x, d3Vcc.y, 40);
  await powerTrack('VCC', d3Vcc.x, d3Vcc.y, j1Vcc.x, j1Vcc.y, 40);
}

// MOTOR_N: J1.4 (x>38, y~10.4) -> D3.2 (x~34, y~11) -> Q1 Drains (x~21-27, y~8.5) [45 mil trunk, 24 mil Q1 drain bus]
const motPads = byNet['MOTOR_N'] || [];
const j1Mot = motPads.find(p => p.xmm > 38);
const d3Mot = motPads.find(p => p.xmm > 32 && p.xmm < 36);
const q1Drains = motPads.filter(p => p.xmm < 30).sort((a, b) => a.x - b.x);
if (j1Mot && d3Mot && q1Drains.length >= 4) {
  // Tie all 4 parallel Q1 Drain pads with a 24 mil copper bar
  await powerTrack('MOTOR_N', q1Drains[0].x, q1Drains[0].y, q1Drains[q1Drains.length - 1].x, q1Drains[q1Drains.length - 1].y, 24);
  // Thick 45 mil trunk from Q1 right-most drain to D3.2 and J1.4
  const qRight = q1Drains[q1Drains.length - 1];
  const midX = 29.5 * MM;
  await powerTrack('MOTOR_N', qRight.x, qRight.y, midX, qRight.y, 35);
  await powerTrack('MOTOR_N', midX, qRight.y, midX, d3Mot.y, 45);
  await powerTrack('MOTOR_N', midX, d3Mot.y, d3Mot.x, d3Mot.y, 45);
  await powerTrack('MOTOR_N', d3Mot.x, d3Mot.y, j1Mot.x, j1Mot.y, 45);
}

// 3. Auto-route all remaining signal nets while KEEPING our locked 45 mil power trunks!
const routeRes = await eda.pcb_Document.autoRouting({
  cornerStyle: EPCB_AutoRoutingCornerStyle.DEGREE_45,
  existingPrimitiveMode: EPCB_AutoRoutingExistingPrimitiveMode.KEEP,
  optimization: EPCB_AutoRoutingOptimization.COMPLETION,
});

// 4. Pour Top (Layer 1) & Bottom (Layer 2) GND solid copper pours
const pourPoly = eda.pcb_MathPolygon.createPolygon(['R', INSET, H - INSET, W - 2 * INSET, H - 2 * INSET, 0, 2.0 * MM]);
const pourTop = await eda.pcb_PrimitivePour.create('GND', 1, pourPoly, 'solid', false, 'GND_TOP', 0, 10, false);
const pourBot = await eda.pcb_PrimitivePour.create('GND', 2, pourPoly, 'solid', false, 'GND_BOT', 0, 10, false);
if (pourTop?.rebuildCopperRegion) await pourTop.rebuildCopperRegion();
if (pourBot?.rebuildCopperRegion) await pourBot.rebuildCopperRegion();

await new Promise(r => eda.sys_Timer.setTimeoutTimer('wait-r2-' + Math.random(), 1500, r));
await eda.pcb_Document.zoomToBoardOutline();
await eda.pcb_Document.save();

const lines = await eda.pcb_PrimitiveLine.getAll();
const widthSummary = {};
for (const ln of lines || []) {
  const net = ln.getState_Net() || '';
  const w = Math.round(ln.getState_LineWidth());
  if (!widthSummary[net]) widthSummary[net] = new Set();
  widthSummary[net].add(w);
}
const widthsOut = {};
for (const [k, s] of Object.entries(widthSummary)) widthsOut[k] = Array.from(s).sort((a, b) => a - b);

const ratlines = await eda.pcb_Document.getRatlines();
const drcStrict = await eda.pcb_Drc.check(true, false, false);
const drcDetail = await eda.pcb_Drc.check(true, false, true);

return {
  routeRes,
  widthsMilByNet: widthsOut,
  ratlineCount: Array.isArray(ratlines) ? ratlines.length : (ratlines?.total ?? ratlines),
  drcStrict,
  drcDetailCount: Array.isArray(drcDetail) ? drcDetail.length : drcDetail,
  drcDetail: Array.isArray(drcDetail) ? drcDetail.slice(0, 5) : drcDetail,
};
