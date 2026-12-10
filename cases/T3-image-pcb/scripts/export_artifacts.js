// export_artifacts.js - Export schematic PNG, PCB PDF, Gerber ZIP, and BOM XLSX
const kind = __CLI__?.args?.kind;
const project = await eda.dmt_Project.getCurrentProjectInfo();

async function toB64(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < buf.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, buf.subarray(i, i + CHUNK));
  }
  return { name: file.name, size: buf.length, b64: btoa(bin) };
}

if (kind === 'sch_png') {
  const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
  const tabId = await eda.dmt_EditorControl.openDocument(pages[0].uuid);
  await eda.dmt_EditorControl.waitForDocumentReady(tabId);
  const f = await eda.sch_ManufactureData.getPngFile();
  return { projectUuid: project.uuid, projectName: project.friendlyName, ...(await toB64(f)) };
}

const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
const tabId = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId);

let f = null;
if (kind === 'pcb_pdf') f = await eda.pcb_ManufactureData.getPdfFile('dc_pwm_555_pcb');
else if (kind === 'gerber') f = await eda.pcb_ManufactureData.getGerberFile('dc_pwm_555_gerber');
else if (kind === 'bom') f = await eda.pcb_ManufactureData.getBomFile('dc_pwm_555_bom', 'xlsx');
else throw new Error('Unknown kind: ' + kind);

return { projectUuid: project.uuid, projectName: project.friendlyName, ...(await toB64(f)) };
