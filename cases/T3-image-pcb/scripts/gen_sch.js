// gen_sch.js - Generate DC-PWM-555 schematic (18 components, 3 functional blocks, 2 NC pins)
const project = await eda.dmt_Project.getCurrentProjectInfo();
if (!project) throw new Error('No project open');

// 1. Clean up duplicate boards / schematics / pcbs so Schematic1 and PCB1 are unique
const allBoards = await eda.dmt_Board.getAllBoardsInfo();
if (allBoards && allBoards.length > 1) {
  for (let i = 1; i < allBoards.length; i++) await eda.dmt_Board.deleteBoard(allBoards[i].name);
}
const allSchs = await eda.dmt_Schematic.getAllSchematicsInfo();
if (allSchs && allSchs.length > 1) {
  for (let i = 1; i < allSchs.length; i++) await eda.dmt_Schematic.deleteSchematic(allSchs[i].uuid);
}
const allPcbs = await eda.dmt_Pcb.getAllPcbsInfo();
if (allPcbs && allPcbs.length > 1) {
  for (let i = 1; i < allPcbs.length; i++) await eda.dmt_Pcb.deletePcb(allPcbs[i].uuid);
}
await eda.dmt_Project.waitForReady();

const schematics = await eda.dmt_Schematic.getAllSchematicsInfo();
const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
if (!schematics?.length || !pages?.length) throw new Error('No schematic page found');

const sch = schematics[0];
const page = pages[0];
const tabId = await eda.dmt_EditorControl.openDocument(page.uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId);

// Clear existing primitives for idempotency
const oldComps = await eda.sch_PrimitiveComponent.getAll();
if (oldComps?.length) await eda.sch_PrimitiveComponent.delete(oldComps.map(c => c.getState_PrimitiveId()));
const oldWires = await eda.sch_PrimitiveWire.getAll();
if (oldWires?.length) await eda.sch_PrimitiveWire.delete(oldWires.map(w => w.getState_PrimitiveId()));
const oldRects = await eda.sch_PrimitiveRectangle.getAll();
if (oldRects?.length) await eda.sch_PrimitiveRectangle.delete(oldRects.map(r => r.getState_PrimitiveId()));
const oldTexts = await eda.sch_PrimitiveText.getAll();
if (oldTexts?.length) await eda.sch_PrimitiveText.delete(oldTexts.map(t => t.getState_PrimitiveId()));

// 2. Fetch all 14 distinct LCSC devices
const LCSC = {
  NE555:   'C695838',     // NE555DR SOP-8
  MOS9926: 'C2681881',    // 9926B SOP-8 Dual N-MOSFET
  SS14:    'C2920036',    // SS14 SMA Schottky
  PTC2A:   'C9900020787', // 1812 2A PTC (X20)
  C100U:   'C44589',      // 100uF 25V TH
  C100N:   'C14663',      // 100nF 0603
  C10N:    'C57112',      // 10nF 0603
  R1K:     'C21190',      // 1k 0603 (102)
  R10R:    'C22859',      // 10R 0603 (100)
  R100K:   'C25803',      // 100k 0603 (104)
  D1N4148: 'C9900006957', // 1N4148W SOD-123
  LED_G:   'C72043',      // 0603 Green LED
  POT100K: 'C53436012',   // RV09BF-40-20K-B100K
  TERM4P:  'C22450485',   // XY128V-A-5.08-4P
};

const lcscKeys = Object.keys(LCSC);
const rawDevs = await eda.lib_Device.getByLcscIds(Object.values(LCSC));
const devByKey = {};
for (let i = 0; i < lcscKeys.length; i++) {
  if (rawDevs[i]) devByKey[lcscKeys[i]] = rawDevs[i];
}

const comps = {};
async function place(designator, key, x, y, rotation = 0, mirror = false, displayName = null) {
  const dev = devByKey[key];
  if (!dev) throw new Error(`Device not found for ${key} (${LCSC[key]})`);
  const comp = await eda.sch_PrimitiveComponent.create(dev, x, y, undefined, rotation, mirror, true, true);
  if (!comp) throw new Error(`Failed to place ${designator}`);
  const ac = comp.toAsync();
  ac.setState_Designator(designator);
  if (displayName) ac.setState_Name(displayName);
  await ac.done();
  const pins = await comp.getAllPins();
  const pinMap = {};
  for (const p of pins || []) {
    pinMap[String(p.getState_PinNumber())] = {
      id: p.getState_PrimitiveId(),
      x: Math.round(p.getState_X()),
      y: Math.round(p.getState_Y()),
      name: p.getState_PinName(),
    };
  }
  comps[designator] = { comp, pins: pinMap };
  return comps[designator];
}

async function wire(pts, net = undefined) {
  const flat = [];
  for (const p of pts) {
    if (flat.length >= 2 && flat[flat.length - 2] === p[0] && flat[flat.length - 1] === p[1]) continue;
    flat.push(p[0], p[1]);
  }
  if (flat.length < 4) return null;
  const w = await eda.sch_PrimitiveWire.create(flat, net);
  if (!w) throw new Error(`Wire creation failed for net=${net} pts=${JSON.stringify(flat)}`);
  return w;
}

async function vcc(x, y, rot = 0) {
  const f = await eda.sch_PrimitiveComponent.createNetFlag('Power', 'VCC', x, y, rot, false);
  const pins = await f.getAllPins();
  if (pins && pins.length > 0) {
    const px = Math.round(pins[0].getState_X()), py = Math.round(pins[0].getState_Y());
    if (px !== x || py !== y) await wire([[x, y], [px, py]]);
  }
  return f;
}

async function gnd(x, y, rot = 0) {
  const f = await eda.sch_PrimitiveComponent.createNetFlag('Ground', 'GND', x, y, rot, false);
  const pins = await f.getAllPins();
  if (pins && pins.length > 0) {
    const px = Math.round(pins[0].getState_X()), py = Math.round(pins[0].getState_Y());
    if (px !== x || py !== y) await wire([[x, y], [px, py]]);
  }
  return f;
}

async function netPort(name, dir, x, y, rot = 0) {
  const f = await eda.sch_PrimitiveComponent.createNetPort(dir, name, x, y, rot, false);
  const pins = await f.getAllPins();
  if (pins && pins.length > 0) {
    const px = Math.round(pins[0].getState_X()), py = Math.round(pins[0].getState_Y());
    if (px !== x || py !== y) await wire([[x, y], [px, py]]);
  }
  return f;
}

// ============================================================
// BLOCK 1: Power Input, PTC Fuse & Decoupling (x: 140..460)
// ============================================================
const J1 = await place('J1', 'TERM4P', 190, 695, 180, false, 'PWR_MOTOR_4P');
const F1 = await place('F1', 'PTC2A',  290, 640, 0,   false, '2A_PTC(X20)');
const C1 = await place('C1', 'C100U',  350, 695, 270, false, '100uF/25V');
const C2 = await place('C2', 'C100N',  390, 700, 90,  false, '100nF');
const R1 = await place('R1', 'R1K',    430, 730, 90,  false, '1k');
const D7 = await place('D7', 'LED_G',  430, 670, 90,  false, 'PWR_LED');

// J1 wiring (pin 1=VIN_RAW, pin 2=GND, pin 3=VCC/M+, pin 4=MOTOR_N/M-)
await wire([[J1.pins['1'].x, J1.pins['1'].y], [210, 640], [F1.pins['1'].x, F1.pins['1'].y]], 'VIN_RAW');
await wire([[F1.pins['2'].x, F1.pins['2'].y], [330, 640], [330, 730], [350, 730]]);
await wire([[J1.pins['2'].x, J1.pins['2'].y], [240, J1.pins['2'].y], [240, 660]]);
await gnd(240, 660, 0);

await wire([[J1.pins['3'].x, J1.pins['3'].y], [250, J1.pins['3'].y], [250, 730]]);
await vcc(250, 730, 0);

await wire([[J1.pins['4'].x, J1.pins['4'].y], [230, J1.pins['4'].y], [230, 760], [260, 760]]);
await netPort('MOTOR_N', 'IN', 260, 760, 0);

// C1, C2, R1, D7 wiring
// Check C1 pin 1 (+) is top (y=710) and pin 2 (-) is bottom (y=680)
await wire([[C1.pins['1'].x, C1.pins['1'].y], [350, 730]]);
await vcc(350, 730, 0);
await wire([[C1.pins['2'].x, C1.pins['2'].y], [350, 660]]);
await gnd(350, 660, 0);

await wire([[C2.pins['2'].x, C2.pins['2'].y], [390, 730]]);
await vcc(390, 730, 0);
await wire([[C2.pins['1'].x, C2.pins['1'].y], [390, 660]]);
await gnd(390, 660, 0);

await wire([[R1.pins['2'].x, R1.pins['2'].y], [430, 760]]);
await vcc(430, 760, 0);
await wire([[R1.pins['1'].x, R1.pins['1'].y], [D7.pins['2'].x, D7.pins['2'].y]], 'LED_A');
await wire([[D7.pins['1'].x, D7.pins['1'].y], [430, 630]]);
await gnd(430, 630, 0);

// ============================================================
// BLOCK 2: NE555 PWM Generator (x: 490..870)
// ============================================================
const U1  = await place('U1',  'NE555',   640, 695, 0,   false, 'NE555DR');
const R2  = await place('R2',  'R1K',     740, 740, 90,  false, '1k');
const C3  = await place('C3',  'C10N',    710, 640, 90,  false, '10nF');
const C4  = await place('C4',  'C10N',    730, 540, 90,  false, '10nF');
const RV1 = await place('RV1', 'POT100K', 800, 680, 0,   false, 'B100K');
const D1  = await place('D1',  'D1N4148', 850, 650, 90,  false, '1N4148W');
const D2  = await place('D2',  'D1N4148', 760, 650, 270, false, '1N4148W');

// U1 Left pins (x=590): Pin 1 GND(710), Pin 2 TRIG(700), Pin 3 OUT(690), Pin 4 RESET(680)
await wire([[U1.pins['1'].x, U1.pins['1'].y], [500, U1.pins['1'].y], [500, 630]]);
await gnd(500, 630, 0);

// TRIG_THR bus along y=560
await wire([[U1.pins['2'].x, U1.pins['2'].y], [520, U1.pins['2'].y], [520, 560], [850, 560]], 'TRIG_THR');
// PWM_OUT bus along y=480
await wire([[U1.pins['3'].x, U1.pins['3'].y], [540, U1.pins['3'].y], [540, 480], [920, 480]], 'PWM_OUT');
// RESET -> VCC
await wire([[U1.pins['4'].x, U1.pins['4'].y], [560, U1.pins['4'].y], [560, 660]]);
await vcc(560, 660, 180);

// U1 Right pins (x=690): Pin 8 VCC(710), Pin 7 DISCH(700), Pin 6 THRES(690), Pin 5 CONT(680)
await wire([[U1.pins['8'].x, U1.pins['8'].y], [710, U1.pins['8'].y], [710, 760]]);
await vcc(710, 760, 0);

// DISCH -> R2 -> VCC, and DISCH -> RV1.2 (wiper)
await wire([[U1.pins['7'].x, U1.pins['7'].y], [RV1.pins['2'].x, RV1.pins['2'].y]], 'DISCH');
await wire([[740, U1.pins['7'].y], [R2.pins['1'].x, R2.pins['1'].y]]);
await wire([[R2.pins['2'].x, R2.pins['2'].y], [740, 770]]);
await vcc(740, 770, 0);

// THRES -> TRIG_THR bus (y=560) & C4
await wire([[U1.pins['6'].x, U1.pins['6'].y], [730, U1.pins['6'].y], [730, 560]]);
await wire([[C4.pins['2'].x, C4.pins['2'].y], [730, 560]]);
await wire([[C4.pins['1'].x, C4.pins['1'].y], [730, 510]]);
await gnd(730, 510, 0);

// CONT -> C3 -> GND
await wire([[U1.pins['5'].x, U1.pins['5'].y], [710, U1.pins['5'].y], [C3.pins['2'].x, C3.pins['2'].y]], 'CONT');
await wire([[C3.pins['1'].x, C3.pins['1'].y], [710, 600]]);
await gnd(710, 600, 0);

// Potentiometer ends + steering diodes D1 (charge) & D2 (discharge)
await wire([[RV1.pins['1'].x, RV1.pins['1'].y], [850, RV1.pins['1'].y], [D1.pins['2'].x, D1.pins['2'].y]], 'POT_H');
await wire([[D1.pins['1'].x, D1.pins['1'].y], [850, 560]]);

await wire([[RV1.pins['3'].x, RV1.pins['3'].y], [760, RV1.pins['3'].y], [D2.pins['1'].x, D2.pins['1'].y]], 'POT_L');
await wire([[D2.pins['2'].x, D2.pins['2'].y], [760, 560]]);

// ============================================================
// BLOCK 3: Dual N-MOSFET 9926B Power Stage & SS14 Flyback
// ============================================================
const Q1 = await place('Q1', 'MOS9926', 1060, 690, 0,   false, '9926B');
const R3 = await place('R3', 'R10R',    950,  700, 0,   false, '10R');
const R4 = await place('R4', 'R10R',    950,  650, 0,   false, '10R');
const R8 = await place('R8', 'R100K',   980,  740, 90,  false, '100k');
const R9 = await place('R9', 'R100K',   980,  610, 90,  false, '100k');
const D3 = await place('D3', 'SS14',    1150, 730, 270, false, 'SS14');

// PWM_OUT vertical feed to R3.1 and R4.1
await wire([[920, 480], [920, 700], [R3.pins['1'].x, R3.pins['1'].y]]);
await wire([[920, 650], [R4.pins['1'].x, R4.pins['1'].y]]);

// GATE1: R3.2 -> Q1.2 (G1) + R8 pull-down to GND
await wire([[R3.pins['2'].x, R3.pins['2'].y], [Q1.pins['2'].x, Q1.pins['2'].y]], 'GATE1');
await wire([[980, 700], [R8.pins['1'].x, R8.pins['1'].y]]);
await wire([[R8.pins['2'].x, R8.pins['2'].y], [980, 770]]);
await gnd(980, 770, 180);

// GATE2: R4.2 -> Q1.4 (G2) + R9 pull-down to GND
await wire([[R4.pins['2'].x, R4.pins['2'].y], [1010, 650], [1010, Q1.pins['4'].y], [Q1.pins['4'].x, Q1.pins['4'].y]], 'GATE2');
await wire([[980, 650], [R9.pins['2'].x, R9.pins['2'].y]]);
await wire([[R9.pins['1'].x, R9.pins['1'].y], [980, 580]]);
await gnd(980, 580, 0);

// Sources S1 (Q1.1) and S2 (Q1.3) -> GND
await wire([[Q1.pins['1'].x, Q1.pins['1'].y], [1000, Q1.pins['1'].y], [1000, 730]]);
await gnd(1000, 730, 180);

await wire([[Q1.pins['3'].x, Q1.pins['3'].y], [990, Q1.pins['3'].y], [990, 670]]);
await gnd(990, 670, 0);

// Drains Q1.5..8 tied together -> MOTOR_N & SS14 Anode -> Cathode VCC
await wire([[Q1.pins['8'].x, Q1.pins['8'].y], [1110, Q1.pins['8'].y], [1110, Q1.pins['5'].y], [Q1.pins['5'].x, Q1.pins['5'].y]], 'MOTOR_N');
await wire([[Q1.pins['7'].x, Q1.pins['7'].y], [1110, Q1.pins['7'].y]]);
await wire([[Q1.pins['6'].x, Q1.pins['6'].y], [1110, Q1.pins['6'].y]]);
await wire([[1110, 700], [1180, 700]]);
await wire([[1150, 700], [D3.pins['2'].x, D3.pins['2'].y]]);
await wire([[D3.pins['1'].x, D3.pins['1'].y], [1150, 770]]);
await vcc(1150, 770, 0);
await netPort('MOTOR_N', 'OUT', 1180, 700, 180);

// Dashed functional block frames & titles
await eda.sch_PrimitiveRectangle.create(130, 800, 340, 220, 0, 0, '#999999', 'none', 1, 1);
await eda.sch_PrimitiveRectangle.create(485, 800, 395, 340, 0, 0, '#999999', 'none', 1, 1);
await eda.sch_PrimitiveRectangle.create(900, 800, 320, 260, 0, 0, '#999999', 'none', 1, 1);
await eda.sch_PrimitiveText.create(130, 835, 'DC-PWM-555: 直流电机 PWM 调速器-低成本版 (NE555 + 9926B, 5-15V 2A)', 0, '#222222', null, 15, true, false, false, 3);
await eda.sch_PrimitiveText.create(140, 810, '① 电源输入与 2A PTC 过流保护', 0, '#333333', null, 12, true, false, false, 3);
await eda.sch_PrimitiveText.create(495, 810, '② NE555 PWM 发生器 (~1.4kHz)', 0, '#333333', null, 12, true, false, false, 3);
await eda.sch_PrimitiveText.create(910, 810, '③ 9926B 双 N-MOS 功率驱动与 SS14 续流', 0, '#333333', null, 12, true, false, false, 3);

await eda.sch_Document.save();
await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 60000 });

// 3. Mark RV1 mounting lugs (pins 4 & 5) as No-Connect via Source API
const identity = { projectId: project.uuid, schematicName: sch.name, pageName: page.name };
for (const pinNum of ['4', '5']) {
  const res = await eda.sch_SourcePin.setNoConnect({
    ...identity,
    primitiveId: RV1.comp.getState_PrimitiveId(),
    pinId: RV1.pins[pinNum].id,
    noConnect: true,
  });
  if (!res?.ok) throw new Error(`setNoConnect RV1.${pinNum} failed: ${JSON.stringify(res)}`);
}

const persisted = await eda.sch_SourceDocument.waitForPersistReady({ projectId: project.uuid, timeoutMs: 60000 });
if (!persisted?.ok) throw new Error(`waitForPersistReady failed: ${JSON.stringify(persisted)}`);
await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 60000 });

// 4. Run ERC + Netlist export for verification
const erc = await eda.sch_Drc.check(true, false, true);
const netlist = await eda.sch_Netlist.getNetlist();

return {
  compCount: Object.keys(comps).length,
  erc,
  netlist,
};
