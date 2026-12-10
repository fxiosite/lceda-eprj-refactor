// init_and_probe.js - Create DC-PWM-555 project (.eprj3) and probe exact pin geometry of all BOM devices
const PROJECT_NAME = 'DC-PWM-555';
let project = await eda.dmt_Project.getCurrentProjectInfo();
if (!project || project.friendlyName !== PROJECT_NAME) {
  const projUuid = await eda.dmt_Project.createProject(
    PROJECT_NAME,
    'dc-pwm-555-' + Date.now(),
    undefined,
    undefined,
    '直流电机 PWM 调速器-低成本版 (NE555 + 9926B, 2A)',
    undefined,
    'eprj3'
  );
  if (!projUuid) throw new Error('createProject returned undefined');
  await new Promise(r => eda.sys_Timer.setTimeoutTimer('wait-proj-' + Math.random(), 1500, r));
  const opened = await eda.dmt_Project.openProject(projUuid);
  if (!opened) throw new Error('openProject failed for ' + projUuid);
  await eda.dmt_Project.waitForReady();
  project = await eda.dmt_Project.getCurrentProjectInfo();
}

let boards = await eda.dmt_Board.getAllBoardsInfo();
if (!boards || boards.length === 0) {
  await eda.dmt_Board.createBoard();
  await eda.dmt_Project.waitForReady();
  await new Promise(r => eda.sys_Timer.setTimeoutTimer('wait-board-' + Math.random(), 1000, r));
  boards = await eda.dmt_Board.getAllBoardsInfo();
}

const schematics = await eda.dmt_Schematic.getAllSchematicsInfo();
const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
if (!pages || pages.length === 0) throw new Error('No schematic pages found');

const tabId = await eda.dmt_EditorControl.openDocument(pages[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId);

const lcscList = [
  'C695838',     // U1: NE555DR
  'C2681881',    // Q1: 9926B
  'C2920036',    // D3: SS14 SMA
  'C9900020787', // F1: 1812 2A PTC
  'C44589',      // C1: 100uF 25V TH
  'C14663',      // C2: 100nF 0603
  'C57112',      // C3/C4: 10nF 0603
  'C21190',      // R1/R2: 1k 0603
  'C22859',      // R3/R4: 10R 0603
  'C25803',      // R8/R9: 100k 0603
  'C9900006957', // D1/D2: 1N4148W SOD-123
  'C72043',      // D7: 0603 Green LED
  'C53436012',   // RV1: RV09BF-40-20K-B100K
  'C22450485',   // J1: XY128V-A-5.08-4P
];

const devices = await eda.lib_Device.getByLcscIds(lcscList);
const pinMap = {};
for (let i = 0; i < devices.length; i++) {
  const dev = devices[i];
  const comp = await eda.sch_PrimitiveComponent.create(dev, 1000, 1000, undefined, 0, false, true, true);
  const pins = await comp.getAllPins();
  pinMap[lcscList[i]] = {
    name: dev.name,
    uuid: dev.uuid,
    pins: (pins || []).map(p => ({
      num: p.getState_PinNumber(),
      name: p.getState_PinName(),
      dx: +(p.getState_X() - 1000).toFixed(2),
      dy: +(p.getState_Y() - 1000).toFixed(2),
      rot: p.getState_Rotation(),
    })),
  };
  await eda.sch_PrimitiveComponent.delete(comp.getState_PrimitiveId());
}

return {
  project: { uuid: project?.uuid, friendlyName: project?.friendlyName, path: project?.path },
  boardCount: boards.length,
  schUuid: schematics[0].uuid,
  schName: schematics[0].name,
  pageUuid: pages[0].uuid,
  pageName: pages[0].name,
  pinMap,
};
