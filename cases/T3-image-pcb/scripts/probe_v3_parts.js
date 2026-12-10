// probe_v3_parts.js - Probe all v3 Scheme B (SCR stall latch + Red FAULT LED + SMBJ15A TVS) parts & pins
const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
const tabId = await eda.dmt_EditorControl.openDocument(pages[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId);

const queries = {
  RSENSE: '2512 0.33R',
  TVS15V: 'SMBJ15A',
  NPN:    'MMBT3904',
  PNP:    'MMBT3906',
};
const searched = {};
for (const [k, q] of Object.entries(queries)) {
  const hits = await eda.lib_Device.search(q, undefined, undefined, undefined, 5, 1);
  searched[k] = (hits || []).map(d => ({ lcsc: d.supplierId, name: d.name, footprint: d.footprintName }));
}

const knownIds = [
  'C2052',  // MMBT3904 SOT-23
  'C2146',  // MMBT3906 SOT-23
  'C25804', // 10k 0603
  'C15850', // 10uF 0805
  'C2286',  // KT-0603R Red LED
];
const knownDevs = await eda.lib_Device.getByLcscIds(knownIds);
const pinMap = {};
for (let i = 0; i < knownIds.length; i++) {
  const d = knownDevs[i];
  if (!d) continue;
  const comp = await eda.sch_PrimitiveComponent.create(d, 1000, 1000, undefined, 0, false, true, true);
  const pins = await comp.getAllPins();
  pinMap[knownIds[i]] = {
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

return { searched, pinMap };
