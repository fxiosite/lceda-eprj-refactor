// gen_sch_v2.js - Generate v2 DC-PWM-555 schematic (22 components, P1+P2 electrical & text fixes)
const project = await eda.dmt_Project.getCurrentProjectInfo();
if (!project) throw new Error('No project open');

const schematics = await eda.dmt_Schematic.getAllSchematicsInfo();
const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
if (!schematics?.length || !pages?.length) throw new Error('No schematic page found');

const tabId = await eda.dmt_EditorControl.openDocument(pages[0].uuid);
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

// Fetch all 17 distinct LCSC devices (v2 upgraded BOM)
const LCSC = {
  NE555:   'C695838',     // NE555DR SOP-8
  MOS9926: 'C2681881',    // 9926B SOP-8 Dual N-MOSFET
  SS34:    'C9900004127', // SS34-SMA 3A/40V Schottky (P1-5)
  PTC2A:   'C9900020787', // 1812 2A PTC (X20)
  C100U:   'C44589',      // 100uF 25V TH
  C100N:   'C14663',      // 100nF 0603
  C10N:    'C57112',      // 10nF 0603 (C3 CONT)
  C1N:     'C1588',       // 1nF 0603 (C4 timing ~14.3kHz, P1-6)
  R4K7:    'C23162',      // 4.7k 0603 (R1 LED, P1-4)
  R1K:     'C21190',      // 1k 0603 (R2 DISCH pull-up)
  R330:    'C23138',      // 330R 0603 (R6 discharge limit, P1-7)
  R220:    'C22962',      // 220R 0603 (R5 Zener limit, P1-3)
  R10R:    'C22859',      // 10R 0603 (R3/R4 gate resistors)
  R100K:   'C25803',      // 100k 0603 (R8/R9 gate pull-down)
  D1N4148: 'C9900006957', // 1N4148W SOD-123
  ZD10V:   'C313461',     // BZT52C10 10V Zener SOD-123 (P1-3)
  LED_G:   'C72043',      // 0603 Green LED
  POT100K: 'C9900057895', // RK097NS G N horizontal B100K (P2-10)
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
// BLOCK 1: Power Input, 2A PTC Fuse & Decoupling (x: 120..470)
// ============================================================
const J1 = await place('J1', 'TERM4P', 180, 695, 180, false, 'PWR_MOTOR_4P');
const F1 = await place('F1', 'PTC2A',  280, 630, 0,   false, '2A_PTC(X20)');
const C1 = await place('C1', 'C100U',  350, 695, 270, false, '100uF/25V');
const C2 = await place('C2', 'C100N',  400, 700, 90,  false, '100nF');
const R1 = await place('R1', 'R4K7',   450, 740, 90,  false, '4.7k');
const D7 = await place('D7', 'LED_G',  450, 670, 90,  false, 'PWR_LED');

await wire([[J1.pins['1'].x, J1.pins['1'].y], [200, 630], [F1.pins['1'].x, F1.pins['1'].y]], 'VIN_RAW');
await wire([[F1.pins['2'].x, F1.pins['2'].y], [330, 630], [330, 730], [350, 730]]);
await wire([[J1.pins['2'].x, J1.pins['2'].y], [230, J1.pins['2'].y], [230, 660]]);
await gnd(230, 660, 0);

await wire([[J1.pins['3'].x, J1.pins['3'].y], [250, J1.pins['3'].y], [250, 730]]);
await vcc(250, 730, 0);

await wire([[J1.pins['4'].x, J1.pins['4'].y], [220, J1.pins['4'].y], [220, 770], [260, 770]]);
await netPort('MOTOR_N', 'IN', 260, 770, 0);

await wire([[C1.pins['1'].x, C1.pins['1'].y], [350, 730]]);
await vcc(350, 730, 0);
await wire([[C1.pins['2'].x, C1.pins['2'].y], [350, 660]]);
await gnd(350, 660, 0);

await wire([[C2.pins['2'].x, C2.pins['2'].y], [400, 730]]);
await vcc(400, 730, 0);
await wire([[C2.pins['1'].x, C2.pins['1'].y], [400, 660]]);
await gnd(400, 660, 0);

await wire([[R1.pins['2'].x, R1.pins['2'].y], [450, 770]]);
await vcc(450, 770, 0);
await wire([[R1.pins['1'].x, R1.pins['1'].y], [D7.pins['2'].x, D7.pins['2'].y]], 'LED_A');
await wire([[D7.pins['1'].x, D7.pins['1'].y], [450, 630]]);
await gnd(450, 630, 0);

// ============================================================
// BLOCK 2: NE555 Quiet PWM Generator (~14.3kHz, x: 500..900)
// ============================================================
const U1  = await place('U1',  'NE555',   650, 695, 0,   false, 'NE555DR');
const R2  = await place('R2',  'R1K',     760, 740, 90,  false, '1k');
const C3  = await place('C3',  'C10N',    720, 630, 90,  false, '10nF');
const RV1 = await place('RV1', 'POT100K', 830, 690, 0,   false, 'B100K');
const D2  = await place('D2',  'D1N4148', 790, 640, 270, false, '1N4148W');
const D1  = await place('D1',  'D1N4148', 870, 640, 90,  false, '1N4148W');
const R6  = await place('R6',  'R330',    830, 570, 90,  false, '330R');
const C4  = await place('C4',  'C1N',     760, 515, 90,  false, '1nF');

// U1 Left pins (x=600): Pin 1 GND(710), Pin 2 TRIG(700), Pin 3 OUT(690), Pin 4 RESET(680)
await wire([[U1.pins['1'].x, U1.pins['1'].y], [520, U1.pins['1'].y], [520, 630]]);
await gnd(520, 630, 0);

// TRIG_THR bus along y=540
await wire([[U1.pins['2'].x, U1.pins['2'].y], [540, U1.pins['2'].y], [540, 540], [830, 540]], 'TRIG_THR');
// PWM_RAW bus along y=470
await wire([[U1.pins['3'].x, U1.pins['3'].y], [560, U1.pins['3'].y], [560, 470], [920, 470]], 'PWM_RAW');
// RESET -> VCC
await wire([[U1.pins['4'].x, U1.pins['4'].y], [580, U1.pins['4'].y], [580, 650]]);
await vcc(580, 650, 180);

// U1 Right pins (x=700): Pin 8 VCC(710), Pin 7 DISCH(700), Pin 6 THRES(690), Pin 5 CONT(680)
await wire([[U1.pins['8'].x, U1.pins['8'].y], [720, U1.pins['8'].y], [720, 760]]);
await vcc(720, 760, 0);

// DISCH -> R2 -> VCC, and DISCH -> RV1.2 (wiper at 830, 700)
await wire([[U1.pins['7'].x, U1.pins['7'].y], [RV1.pins['2'].x, RV1.pins['2'].y]], 'DISCH');
await wire([[760, U1.pins['7'].y], [R2.pins['1'].x, R2.pins['1'].y]]);
await wire([[R2.pins['2'].x, R2.pins['2'].y], [760, 770]]);
await vcc(760, 770, 0);

// THRES -> TRIG_THR bus (y=540) & C4 (1nF, top=530 -> 540, bot=500 -> GND)
await wire([[U1.pins['6'].x, U1.pins['6'].y], [760, U1.pins['6'].y], [760, 540]]);
await wire([[C4.pins['2'].x, C4.pins['2'].y], [760, 540]]);
await wire([[C4.pins['1'].x, C4.pins['1'].y], [760, 490]]);
await gnd(760, 490, 0);

// CONT -> C3 -> GND
await wire([[U1.pins['5'].x, U1.pins['5'].y], [720, U1.pins['5'].y], [C3.pins['2'].x, C3.pins['2'].y]], 'CONT');
await wire([[C3.pins['1'].x, C3.pins['1'].y], [720, 590]]);
await gnd(720, 590, 0);

// Potentiometer ends (RV1.1 at 850,680; RV1.3 at 810,680) -> D1/D2 -> DIODE_MID (y=600) -> R6 (330R) -> TRIG_THR (y=540)
await wire([[RV1.pins['1'].x, RV1.pins['1'].y], [870, RV1.pins['1'].y], [D1.pins['2'].x, D1.pins['2'].y]], 'POT_H');
await wire([[RV1.pins['3'].x, RV1.pins['3'].y], [790, RV1.pins['3'].y], [D2.pins['1'].x, D2.pins['1'].y]], 'POT_L');
await wire([[D2.pins['2'].x, D2.pins['2'].y], [790, 600], [870, 600], [D1.pins['1'].x, D1.pins['1'].y]], 'DIODE_MID');
await wire([[830, 600], [R6.pins['2'].x, R6.pins['2'].y]]);
await wire([[R6.pins['1'].x, R6.pins['1'].y], [830, 540]]);

// ============================================================
// BLOCK 3: 10V Gate Clamp + 9926B Dual N-MOS + SS34 Flyback
// ============================================================
const R5  = await place('R5',  'R220',    940,  470, 0,   false, '220R');
const ZD1 = await place('ZD1', 'ZD10V',   1010, 510, 270, false, 'BZT52C10(10V)');
const R3  = await place('R3',  'R10R',    1040, 700, 0,   false, '10R');
const R4  = await place('R4',  'R10R',    1040, 640, 0,   false, '10R');
const R8  = await place('R8',  'R100K',   1080, 750, 90,  false, '100k');
const R9  = await place('R9',  'R100K',   1080, 590, 90,  false, '100k');
const Q1  = await place('Q1',  'MOS9926', 1170, 690, 0,   false, '9926B');
const D3  = await place('D3',  'SS34',    1270, 740, 270, false, 'SS34(3A)');

// PWM_RAW -> R5 (220R) -> PWM_CLAMP -> ZD1 (10V Zener to GND) + R3.1 + R4.1
await wire([[920, 470], [R5.pins['1'].x, R5.pins['1'].y]]);
await wire([[R5.pins['2'].x, R5.pins['2'].y], [980, 470], [980, 700], [R3.pins['1'].x, R3.pins['1'].y]], 'PWM_CLAMP');
await wire([[980, 640], [R4.pins['1'].x, R4.pins['1'].y]]);
await wire([[980, 540], [1010, 540], [ZD1.pins['1'].x, ZD1.pins['1'].y]]);
await wire([[ZD1.pins['2'].x, ZD1.pins['2'].y], [1010, 460]]);
await gnd(1010, 460, 0);

// GATE1: R3.2 -> Q1.2 (G1) + R8 pull-down to GND
await wire([[R3.pins['2'].x, R3.pins['2'].y], [Q1.pins['2'].x, Q1.pins['2'].y]], 'GATE1');
await wire([[1080, 700], [R8.pins['1'].x, R8.pins['1'].y]]);
await wire([[R8.pins['2'].x, R8.pins['2'].y], [1080, 780]]);
await gnd(1080, 780, 180);

// GATE2: R4.2 -> Q1.4 (G2) + R9 pull-down to GND
await wire([[R4.pins['2'].x, R4.pins['2'].y], [1120, 640], [1120, Q1.pins['4'].y], [Q1.pins['4'].x, Q1.pins['4'].y]], 'GATE2');
await wire([[1080, 640], [R9.pins['2'].x, R9.pins['2'].y]]);
await wire([[R9.pins['1'].x, R9.pins['1'].y], [1080, 560]]);
await gnd(1080, 560, 0);

// Sources S1 (Q1.1) and S2 (Q1.3) -> GND
await wire([[Q1.pins['1'].x, Q1.pins['1'].y], [1110, Q1.pins['1'].y], [1110, 730]]);
await gnd(1110, 730, 180);

await wire([[Q1.pins['3'].x, Q1.pins['3'].y], [1100, Q1.pins['3'].y], [1100, 665]]);
await gnd(1100, 665, 0);

// Drains Q1.5..8 tied together -> MOTOR_N & SS34 Anode -> Cathode VCC
await wire([[Q1.pins['8'].x, Q1.pins['8'].y], [1220, Q1.pins['8'].y], [1220, Q1.pins['5'].y], [Q1.pins['5'].x, Q1.pins['5'].y]], 'MOTOR_N');
await wire([[Q1.pins['7'].x, Q1.pins['7'].y], [1220, Q1.pins['7'].y]]);
await wire([[Q1.pins['6'].x, Q1.pins['6'].y], [1220, Q1.pins['6'].y]]);
await wire([[1220, 700], [1310, 700]]);
await wire([[1270, 700], [D3.pins['2'].x, D3.pins['2'].y]]);
await wire([[D3.pins['1'].x, D3.pins['1'].y], [1270, 780]]);
await vcc(1270, 780, 0);
await netPort('MOTOR_N', 'OUT', 1310, 700, 180);

// Dashed functional block frames & titles
await eda.sch_PrimitiveRectangle.create(120, 810, 360, 230, 0, 0, '#999999', 'none', 1, 1);
await eda.sch_PrimitiveRectangle.create(500, 810, 400, 370, 0, 0, '#999999', 'none', 1, 1);
await eda.sch_PrimitiveRectangle.create(915, 810, 425, 390, 0, 0, '#999999', 'none', 1, 1);
await eda.sch_PrimitiveText.create(120, 845, 'DC-PWM-555 v2: 直流电机 PWM 调速器-低成本版 (NE555 + 9926B, 5-12V 2A, ~14.3kHz)', 0, '#222222', null, 15, true, false, false, 3);
await eda.sch_PrimitiveText.create(130, 820, '① 电源输入、2A PTC 保护与指示灯', 0, '#333333', null, 12, true, false, false, 3);
await eda.sch_PrimitiveText.create(510, 820, '② NE555 静音 PWM 发生器 (~14.3kHz)', 0, '#333333', null, 12, true, false, false, 3);
await eda.sch_PrimitiveText.create(925, 820, '③ 10V 栅极钳位 + 9926B 双 N-MOS + SS34(3A) 续流', 0, '#333333', null, 12, true, false, false, 3);

await eda.sch_Document.save();
await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 60000 });

const erc = await eda.sch_Drc.check(true, false, true);
const netlist = await eda.sch_Netlist.getNetlist();

return {
  compCount: Object.keys(comps).length,
  erc,
  netlist,
};
