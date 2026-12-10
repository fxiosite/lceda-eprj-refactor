const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
const tabId = await eda.dmt_EditorControl.openDocument(pages[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId);

const ids = ['C779902', 'C357961', 'C2931710', 'C2931711'];
const devs = await eda.lib_Device.getByLcscIds(ids);
const pinMap = {};
for (let i = 0; i < ids.length; i++) {
  const d = devs[i];
  const comp = await eda.sch_PrimitiveComponent.create(d, 1000, 1000, undefined, 0, false, true, true);
  const pins = await comp.getAllPins();
  pinMap[ids[i]] = {
    name: d.name,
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
