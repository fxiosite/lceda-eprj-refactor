// gen_sch_v3.js - Refactored v3 DC-PWM-555 schematic: shared VCC/GND rails (2 GND, 2 VCC total), direct wires, 33 parts / 21 nets
const project = await eda.dmt_Project.getCurrentProjectInfo();
if (!project) throw new Error('No project open');

const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
const tabId = await eda.dmt_EditorControl.openDocument(pages[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId);

// Clear existing primitives
const oldComps = await eda.sch_PrimitiveComponent.getAll();
if (oldComps?.length) await eda.sch_PrimitiveComponent.delete(oldComps.map(c => c.getState_PrimitiveId()));
const oldWires = await eda.sch_PrimitiveWire.getAll();
if (oldWires?.length) await eda.sch_PrimitiveWire.delete(oldWires.map(w => w.getState_PrimitiveId()));
const oldRects = await eda.sch_PrimitiveRectangle.getAll();
if (oldRects?.length) await eda.sch_PrimitiveRectangle.delete(oldRects.map(r => r.getState_PrimitiveId()));
const oldTexts = await eda.sch_PrimitiveText.getAll();
if (oldTexts?.length) await eda.sch_PrimitiveText.delete(oldTexts.map(t => t.getState_PrimitiveId()));

const LCSC = {
  NE555:   'C695838',     // NE555DR SOP-8
  MOS9926: 'C2681881',    // 9926B SOP-8 Dual N-MOSFET
  SS34:    'C9900004127', // SS34-SMA 3A/40V Schottky
  PTC2A:   'C9900020787', // 1812 2A PTC (X20)
  TVS15V:  'C357961',     // SMBJ15A 15V 600W TVS
  C100U:   'C44589',      // 100uF 25V TH
  C100N:   'C14663',      // 100nF 0603
  C10N:    'C57112',      // 10nF 0603
  C1N:     'C1588',       // 1nF 0603
  C10U:    'C15850',      // 10uF 0805
  R4K7:    'C23162',      // 4.7k 0603
  R10K:    'C25804',      // 10k 0603
  R1K:     'C21190',      // 1k 0603
  R330:    'C23138',      // 330R 0603
  R220:    'C22962',      // 220R 0603
  R10R:    'C22859',      // 10R 0603
  R100K:   'C25803',      // 100k 0603
  RSENSE:  'C779902',     // 0.22R 2512 1W shunt
  D1N4148: 'C9900006957', // 1N4148W SOD-123
  ZD10V:   'C313461',     // BZT52C10 10V Zener SOD-123
  LED_G:   'C72043',      // 0603 Green LED
  LED_R:   'C2286',       // 0603 Red LED (pin1=A, pin2=K)
  NPN:     'C2931710',    // MMBT3904 SOT-23
  PNP:     'C2931711',    // MMBT3906 SOT-23
  POT100K: 'C9900057895', // RK097NS G N horizontal B100K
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
// SHARED UPPER-ROW RAILS: ONE VCC rail (y=780) & ONE GND rail (y=450)
// ============================================================
await wire([[270, 780], [1270, 780]]);
await vcc(270, 780, 0);

await wire([[210, 450], [1080, 450]]);
await gnd(210, 450, 0);

// ============================================================
// BLOCK 1: Power Input, 2A PTC + SMBJ15A TVS (x: 120..490)
// ============================================================
// J1 mirrored horizontally: Pin1(VIN_RAW)=710, Pin2(GND)=700, Pin3(VCC)=690, Pin4(MOTOR_N)=680
const J1   = await place('J1',   'TERM4P', 170, 695, 0,   true,  'PWR_MOTOR_4P');
const F1   = await place('F1',   'PTC2A',  240, 710, 0,   false, '2A_PTC(X20)');
const TVS1 = await place('TVS1', 'TVS15V', 310, 700, 270, false, 'SMBJ15A');
const C1   = await place('C1',   'C100U',  360, 695, 270, false, '100uF/25V');
const C2   = await place('C2',   'C100N',  410, 700, 90,  false, '100nF');
const R1   = await place('R1',   'R4K7',   460, 740, 90,  false, '4.7k');
const D7   = await place('D7',   'LED_G',  460, 670, 90,  false, 'PWR_LED');

// VIN_RAW: J1.1 -> F1.1; F1.2 -> top VCC rail (y=780)
await wire([[J1.pins['1'].x, J1.pins['1'].y], [F1.pins['1'].x, F1.pins['1'].y]], 'VIN_RAW');
await wire([[F1.pins['2'].x, F1.pins['2'].y], [270, 710], [270, 780]]);
// J1.3 (M+) -> top VCC rail (y=780)
await wire([[J1.pins['3'].x, J1.pins['3'].y], [280, J1.pins['3'].y], [280, 780]]);
// J1.4 (M-) -> MOTOR_N port
await wire([[J1.pins['4'].x, J1.pins['4'].y], [190, 630], [200, 630]]);
await netPort('MOTOR_N', 'IN', 200, 630, 0);

// Top VCC taps in Block 1
await wire([[TVS1.pins['1'].x, TVS1.pins['1'].y], [310, 780]]);
await wire([[C1.pins['1'].x, C1.pins['1'].y], [360, 780]]);
await wire([[C2.pins['2'].x, C2.pins['2'].y], [410, 780]]);
await wire([[R1.pins['2'].x, R1.pins['2'].y], [460, 780]]);
await wire([[R1.pins['1'].x, R1.pins['1'].y], [D7.pins['2'].x, D7.pins['2'].y]], 'LED_A');

// Shared Block 1 GND sub-bus (y=610) -> single drop at x=210 to main GND rail (y=450)
await wire([[210, 610], [460, 610]]);
await wire([[J1.pins['2'].x, J1.pins['2'].y], [210, J1.pins['2'].y], [210, 450]]);
await wire([[TVS1.pins['2'].x, TVS1.pins['2'].y], [310, 610]]);
await wire([[C1.pins['2'].x, C1.pins['2'].y], [360, 610]]);
await wire([[C2.pins['1'].x, C2.pins['1'].y], [410, 610]]);
await wire([[D7.pins['1'].x, D7.pins['1'].y], [460, 610]]);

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

// U1 GND, C3 GND, C4 GND -> straight down into shared GND rail (y=450)
await wire([[U1.pins['1'].x, U1.pins['1'].y], [520, U1.pins['1'].y], [520, 450]]);
await wire([[C3.pins['1'].x, C3.pins['1'].y], [720, 450]]);
await wire([[C4.pins['1'].x, C4.pins['1'].y], [760, 450]]);

// TRIG_THR & PWM_RAW
await wire([[U1.pins['2'].x, U1.pins['2'].y], [540, U1.pins['2'].y], [540, 540], [830, 540]], 'TRIG_THR');
await wire([[U1.pins['3'].x, U1.pins['3'].y], [560, U1.pins['3'].y], [560, 470], [920, 470]], 'PWM_RAW');

// U1.4 RESET -> direct vertical wire straight down to Block 4 N555_RST (y=360)! Zero NetPort!
await wire([[U1.pins['4'].x, U1.pins['4'].y], [580, U1.pins['4'].y], [580, 420], [450, 420], [450, 360]]);

// U1.8 & R2.2 -> shared top VCC rail (y=780)
await wire([[U1.pins['8'].x, U1.pins['8'].y], [720, U1.pins['8'].y], [720, 780]]);
await wire([[U1.pins['7'].x, U1.pins['7'].y], [RV1.pins['2'].x, RV1.pins['2'].y]], 'DISCH');
await wire([[760, U1.pins['7'].y], [R2.pins['1'].x, R2.pins['1'].y]]);
await wire([[R2.pins['2'].x, R2.pins['2'].y], [760, 780]]);

await wire([[U1.pins['6'].x, U1.pins['6'].y], [760, U1.pins['6'].y], [760, 540]]);
await wire([[C4.pins['2'].x, C4.pins['2'].y], [760, 540]]);
await wire([[U1.pins['5'].x, U1.pins['5'].y], [720, U1.pins['5'].y], [C3.pins['2'].x, C3.pins['2'].y]], 'CONT');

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
const R8  = await place('R8',  'R100K',   1090, 560, 90,  false, '100k');
const R9  = await place('R9',  'R100K',   1070, 560, 90,  false, '100k');
const Q1  = await place('Q1',  'MOS9926', 1170, 690, 0,   false, '9926B');
const D3  = await place('D3',  'SS34',    1270, 740, 270, false, 'SS34(3A)');

await wire([[920, 470], [R5.pins['1'].x, R5.pins['1'].y]]);
await wire([[R5.pins['2'].x, R5.pins['2'].y], [980, 470], [980, 700], [R3.pins['1'].x, R3.pins['1'].y]], 'PWM_CLAMP');
await wire([[980, 640], [R4.pins['1'].x, R4.pins['1'].y]]);
await wire([[980, 540], [1010, 540], [ZD1.pins['1'].x, ZD1.pins['1'].y]]);

// ZD1, R8, R9 -> straight down into shared GND rail (y=450)
await wire([[ZD1.pins['2'].x, ZD1.pins['2'].y], [1010, 450]]);
await wire([[R8.pins['1'].x, R8.pins['1'].y], [1090, 450]]);
await wire([[R9.pins['1'].x, R9.pins['1'].y], [1070, 450]]);
await wire([[1070, 450], [1090, 450]]);

// GATE1 & GATE2
await wire([[R3.pins['2'].x, R3.pins['2'].y], [Q1.pins['2'].x, Q1.pins['2'].y]], 'GATE1');
await wire([[1090, 700], [R8.pins['2'].x, R8.pins['2'].y]]);
await wire([[R4.pins['2'].x, R4.pins['2'].y], [1120, 640], [1120, Q1.pins['4'].y], [Q1.pins['4'].x, Q1.pins['4'].y]], 'GATE2');
await wire([[1070, 640], [R9.pins['2'].x, R9.pins['2'].y]]);

// Sources S1 (Q1.1) and S2 (Q1.3) tied directly together -> single ISENSE port
await wire([[Q1.pins['1'].x, Q1.pins['1'].y], [1110, Q1.pins['1'].y], [1110, Q1.pins['3'].y], [Q1.pins['3'].x, Q1.pins['3'].y]], 'ISENSE');
await wire([[1110, 730], [1110, 710]]);
await wire([[1110, 730], [1140, 730]]);
await netPort('ISENSE', 'OUT', 1140, 730, 180);

// Drains Q1.5..8 -> MOTOR_N & SS34 (D3.1 ties straight to shared top VCC rail y=780!)
await wire([[Q1.pins['8'].x, Q1.pins['8'].y], [1220, Q1.pins['8'].y], [1220, Q1.pins['5'].y], [Q1.pins['5'].x, Q1.pins['5'].y]], 'MOTOR_N');
await wire([[Q1.pins['7'].x, Q1.pins['7'].y], [1220, Q1.pins['7'].y]]);
await wire([[Q1.pins['6'].x, Q1.pins['6'].y], [1220, Q1.pins['6'].y]]);
await wire([[1220, 700], [1310, 700]]);
await wire([[1270, 700], [D3.pins['2'].x, D3.pins['2'].y]]);
await wire([[D3.pins['1'].x, D3.pins['1'].y], [1270, 780]]);
await netPort('MOTOR_N', 'OUT', 1310, 700, 180);

// ============================================================
// BLOCK 4: SCR Stall Latch (~50ms / ~3A trip) + Red FAULT LED
// ONE shared VCC rail (y=400) & ONE shared GND rail (y=220)
// ============================================================
await wire([[470, 400], [570, 400]]);
await vcc(470, 400, 0);

await wire([[220, 220], [760, 220]]);
await gnd(220, 220, 0);

const R10 = await place('R10', 'RSENSE', 220, 310, 90,  false, '0.22R/1W');
const R7  = await place('R7',  'R4K7',   290, 340, 0,   false, '4.7k');
const C5  = await place('C5',  'C10U',   350, 300, 90,  false, '10uF');
const Q2  = await place('Q2',  'NPN',    420, 340, 0,   false, 'MMBT3904');
const R11 = await place('R11', 'R10K',   470, 380, 90,  false, '10k');
const R13 = await place('R13', 'R10K',   530, 360, 0,   false, '10k');
const Q3  = await place('Q3',  'PNP',    630, 350, 0,   false, 'MMBT3906');
const R12 = await place('R12', 'R4K7',   530, 260, 0,   false, '4.7k');
const R14 = await place('R14', 'R4K7',   700, 320, 0,   false, '4.7k');
const D8  = await place('D8',  'LED_R',  760, 280, 90,  false, 'FAULT_LED');

// ISENSE -> R10 -> shared GND (y=220), and R7 -> ISENSE_F
await netPort('ISENSE', 'IN', 180, 340, 0);
await wire([[180, 340], [220, 340], [R10.pins['2'].x, R10.pins['2'].y]]);
await wire([[220, 340], [R7.pins['1'].x, R7.pins['1'].y]]);
await wire([[R10.pins['1'].x, R10.pins['1'].y], [220, 220]]);

await wire([[R7.pins['2'].x, R7.pins['2'].y], [Q2.pins['1'].x, Q2.pins['1'].y]], 'ISENSE_F');
await wire([[350, 340], [C5.pins['2'].x, C5.pins['2'].y]]);
await wire([[C5.pins['1'].x, C5.pins['1'].y], [350, 220]]);
await wire([[390, 340], [390, 260], [R12.pins['1'].x, R12.pins['1'].y]]);
await wire([[Q2.pins['2'].x, Q2.pins['2'].y], [430, 220]]);

// N555_RST (directly wired up to U1.4 at x=450!)
await wire([[Q2.pins['3'].x, Q2.pins['3'].y], [R13.pins['1'].x, R13.pins['1'].y]], 'N555_RST');
await wire([[470, 360], [R11.pins['1'].x, R11.pins['1'].y]]);
await wire([[R11.pins['2'].x, R11.pins['2'].y], [470, 400]]);

// Q3 BASE, EMITTER (to shared y=400 VCC rail), COLLECTOR -> LATCH_FB -> R12 & R14 -> D8 -> shared y=220 GND rail
await wire([[R13.pins['2'].x, R13.pins['2'].y], [Q3.pins['1'].x, Q3.pins['1'].y]], 'Q3_B');
await wire([[Q3.pins['2'].x, Q3.pins['2'].y], [570, Q3.pins['2'].y], [570, 400]]);
await wire([[Q3.pins['3'].x, Q3.pins['3'].y], [580, Q3.pins['3'].y], [580, 260], [R12.pins['2'].x, R12.pins['2'].y]], 'LATCH_FB');
await wire([[580, 320], [R14.pins['1'].x, R14.pins['1'].y]]);
await wire([[R14.pins['2'].x, R14.pins['2'].y], [760, 320], [D8.pins['1'].x, D8.pins['1'].y]], 'FAULT_A');
await wire([[D8.pins['2'].x, D8.pins['2'].y], [760, 220]]);

// Functional block frames & titles
await eda.sch_PrimitiveRectangle.create(110, 815, 380, 380, 0, 0, '#999999', 'none', 1, 1);
await eda.sch_PrimitiveRectangle.create(500, 815, 400, 380, 0, 0, '#999999', 'none', 1, 1);
await eda.sch_PrimitiveRectangle.create(915, 815, 425, 380, 0, 0, '#999999', 'none', 1, 1);
await eda.sch_PrimitiveRectangle.create(110, 415, 720, 210, 0, 0, '#999999', 'none', 1, 1);

await eda.sch_PrimitiveText.create(110, 850, 'DC-PWM-555 v3: 防堵转锁死 + 防误插 24V 有刷电机调速器 (NE555 + 9926B, 5-12V 2A)', 0, '#222222', null, 15, true, false, false, 3);
await eda.sch_PrimitiveText.create(120, 825, '① 电源输入、2A PTC + SMBJ15A 防误插 24V 保护', 0, '#333333', null, 12, true, false, false, 3);
await eda.sch_PrimitiveText.create(510, 825, '② NE555 静音 PWM 发生器 (~14.3kHz)', 0, '#333333', null, 12, true, false, false, 3);
await eda.sch_PrimitiveText.create(925, 825, '③ 10V 栅极钳位 + 9926B 双 N-MOS + SS34(3A) 续流', 0, '#333333', null, 12, true, false, false, 3);
await eda.sch_PrimitiveText.create(120, 425, '④ 双三极管 SCR 堵转锁死保护 (~50ms / ~3A 跳闸锁死 + 红灯报警，断电重启恢复)', 0, '#B00020', null, 12, true, false, false, 3);

await eda.sch_Document.save();
await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 60000 });

const erc = await eda.sch_Drc.check(true, false, true);
const netlist = await eda.sch_Netlist.getNetlist();

return { compCount: Object.keys(comps).length, erc, netlist };
