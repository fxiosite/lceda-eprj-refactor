// route_pour_silk_drc.js - Auto-route all nets, pour Top+Bottom GND copper, add silkscreen, verify strict DRC
const MM = 39.37007874;
const W = 40 * MM;
const H = 32 * MM;
const INSET = 0.5 * MM;
const R = 1.5 * MM;

const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
const tabId = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId);

// Remove old pours & custom silkscreen strings
const oldPours = await eda.pcb_PrimitivePour.getAll();
if (oldPours?.length) await eda.pcb_PrimitivePour.delete(oldPours.map(p => p.getState_PrimitiveId()));
const oldStrings = await eda.pcb_PrimitiveString.getAll();
if (oldStrings?.length) await eda.pcb_PrimitiveString.delete(oldStrings.map(s => s.getState_PrimitiveId()));

// Clear old routing and run auto-router
await eda.pcb_Document.clearRouting();
const routeRes = await eda.pcb_Document.autoRouting({
  cornerStyle: EPCB_AutoRoutingCornerStyle.DEGREE_45,
  optimization: EPCB_AutoRoutingOptimization.COMPLETION,
});

// Top (Layer 1) & Bottom (Layer 2) GND solid copper pours
const pourPoly = eda.pcb_MathPolygon.createPolygon(['R', INSET, H - INSET, W - 2 * INSET, H - 2 * INSET, 0, R]);
const pourTop = await eda.pcb_PrimitivePour.create('GND', 1, pourPoly, 'solid', false, 'GND_TOP', 0, 10, false);
const pourBot = await eda.pcb_PrimitivePour.create('GND', 2, pourPoly, 'solid', false, 'GND_BOT', 0, 10, false);
if (pourTop?.rebuildCopperRegion) await pourTop.rebuildCopperRegion();
if (pourBot?.rebuildCopperRegion) await pourBot.rebuildCopperRegion();

// Top Silkscreen (Layer 3) functional labels
const labels = [
  { text: 'DC-PWM-555 2A', x: 8.5,  y: 29.8, size: 48, lw: 8, align: 5 },
  { text: 'SPEED',         x: 7.5,  y: 10.2, size: 38, lw: 6, align: 5 },
  { text: 'IN / OUT',      x: 34.5, y: 29.8, size: 36, lw: 6, align: 5 },
];
for (const l of labels) {
  await eda.pcb_PrimitiveString.create(3, l.x * MM, l.y * MM, l.text, 'default', l.size, l.lw, l.align, 0, false, 0, false, false);
}

await new Promise(r => eda.sys_Timer.setTimeoutTimer('wait-pour-' + Math.random(), 1500, r));
await eda.pcb_Document.zoomToBoardOutline();
await eda.pcb_Document.save();

const lines = await eda.pcb_PrimitiveLine.getAll();
const vias = await eda.pcb_PrimitiveVia.getAll();
const ratlines = await eda.pcb_Document.getRatlines();
const drcStrict = await eda.pcb_Drc.check(true, false, false);
const drcDetail = await eda.pcb_Drc.check(true, false, true);

return {
  routeRes,
  lineCount: lines?.length || 0,
  viaCount: vias?.length || 0,
  pourCount: (await eda.pcb_PrimitivePour.getAll())?.length || 0,
  ratlineCount: Array.isArray(ratlines) ? ratlines.length : (ratlines?.total ?? ratlines),
  drcStrict,
  drcDetailCount: Array.isArray(drcDetail) ? drcDetail.length : drcDetail,
  drcDetail: Array.isArray(drcDetail) ? drcDetail.slice(0, 10) : drcDetail,
};
