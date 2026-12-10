// probe_v2_pins.js - Probe pin geometry of the 7 new/upgraded devices
const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
const tabId = await eda.dmt_EditorControl.openDocument(pages[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId);

const lcscList = [
  'C9900004127', // SS34-SMA
  'C23162',      // 4.7k 0603
  'C1588',       // 1nF 0603
  'C23138',      // 330R 0603
  'C22962',      // 220R 0603
  'C313461',     // BZT52_C10 10V Zener SOD-123
  'C9900057895', // RK097NS G N
];
const devices = await eda.lib_Device.getByLcscIds(lcscList);
const pinMap = {};
for (let i = 0; i < devices.length; i++) {
  const dev = devices[i];
  const comp = await eda.sch_PrimitiveComponent.create(dev, 1000, 1000, undefined, 0, false, true, true);
  const pins = await comp.getAllPins();
  pinMap[lcscList[i]] = {
    name: dev.name,
    pins: (pins || []).map(p => ({
      num: p.getState_PinNumber(),
      name: p.getState_PinName(),
      dx: +(p.getState_X() - 1000).toFixed(2),
      dy: +(p.getState_Y() - 1000).toFixed(2),
    })),
  };
  await eda.sch_PrimitiveComponent.delete(comp.getState_PrimitiveId());
}
return pinMap;
