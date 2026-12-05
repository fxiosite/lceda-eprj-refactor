import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  createSnapshot,
  diffCircuitGraphs,
  hashDirectory,
  loadEprj3Project,
} from '../../eprj3-parser/src/index.ts';
import {
  generateEcoReport,
  loadRefactorLockFile,
  verifyConstraintLocks,
} from '../../refactor-core/src/index.ts';
import { LcedaClient } from './client.ts';

/**
 * Probe P2 & P3: Live incremental refactor on an isolated copy of BREATH-555.
 * Replaces R3 (3kΩ 0603 PROG resistor) with a verified 2.4kΩ 0603 LCSC basic-library resistor,
 * syncs changes to PCB via importChanges(schUuid, true), runs ERC + strict DRC,
 * and verifies Constraint Guard (0 mil drift on locked parts & outline) + ECO generation.
 */
const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const T1_PROJECT_DIR = join(REPO_ROOT, 'cases/T1-breath555/project');
const T1_LOCK_PATH = join(REPO_ROOT, 'cases/T1-breath555/refactor-lock.yaml');

const workBase = mkdtempSync(join(tmpdir(), 'eprj-p2p3-'));
const workProjectDir = join(workBase, 'BREATH-555');
const snapDir = join(workBase, 'snapshot');

const client = new LcedaClient();
let sessionId: string | null = null;

try {
  // 1. Copy T1 project into isolated temp workspace & snapshot baseline
  const beforeManifest = createSnapshot(T1_PROJECT_DIR, workProjectDir);
  createSnapshot(workProjectDir, snapDir);
  const beforeGraph = loadEprj3Project(workProjectDir);
  const lockConfig = loadRefactorLockFile(T1_LOCK_PATH);

  console.log('[P2/P3] Baseline loaded:', {
    project: beforeGraph.projectName,
    bomCount: beforeGraph.bomComponents.length,
    pcbCount: beforeGraph.pcbComponents.length,
    beforeSha256: beforeManifest.rootHash.slice(0, 12),
  });

  // 2. Open copied .eprj3 project headless
  const eprj3Path = join(workProjectDir, 'BREATH-555.eprj3');
  const session = client.openProject(eprj3Path, true);
  sessionId = session.sessionId;
  console.log('[P2/P3] Opened headless session:', sessionId);

  // 3. Probe P2: Find 2.4kΩ 0603 resistor in LCSC library & replace R3 in-place in Schematic
  const p2Result = client.invoke<{
    replaced: boolean;
    oldR3: Record<string, unknown>;
    newDevice: Record<string, unknown>;
    ercErrorCount: number;
    ercSummary: unknown;
    schUuid: string;
    pcbUuid: string;
  }>(
    sessionId,
    `
    for (let i = 0; i < 20; i++) {
      await eda.dmt_Project.waitForReady();
      const s = await eda.dmt_Schematic.getAllSchematicsInfo();
      if (s && s.length > 0) break;
      await new Promise(r => eda.sys_Timer.setTimeoutTimer('w-open-' + Math.random(), 500, r));
    }
    const projInfo = await eda.dmt_Project.getCurrentProjectInfo();
    const schematics = await eda.dmt_Schematic.getAllSchematicsInfo();
    const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
    const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
    if (!schematics?.length || !pages?.length || !pcbs?.length) {
      throw new Error('Project not loaded properly: ' + JSON.stringify({ projInfo, schematics, pages, pcbs }));
    }
    const sch = schematics[0];
    const page = pages[0];
    const pcb = pcbs[0];

    const schTab = await eda.dmt_EditorControl.openDocument(page.uuid);
    await eda.dmt_EditorControl.waitForDocumentReady(schTab);

    // Locate R3
    const comps = await eda.sch_PrimitiveComponent.getAll();
    const r3 = comps.find(c => c.getState_Designator?.() === 'R3');
    if (!r3) throw new Error('R3 not found in schematic');

    const oldR3 = {
      primitiveId: r3.getState_PrimitiveId(),
      designator: r3.getState_Designator(),
      name: r3.getState_Name?.(),
      supplierId: r3.getState_SupplierId?.(),
      x: r3.getState_X(),
      y: r3.getState_Y(),
      rotation: r3.getState_Rotation(),
      mirror: r3.getState_Mirror(),
    };

    // Search verified 2.4kΩ 0603 LCSC basic part by exact MPN (never hardcode C-number from memory)
    const searchRes = await eda.lib_Device.search('0603WAF2401T5E');
    const newDev = (searchRes || []).find(d => String(d.name || '').includes('0603WAF2401T5E')) || searchRes?.[0];
    if (!newDev || !String(newDev.name || '').includes('2401')) {
      throw new Error('Verified 2.4kΩ 0603 device not found: ' + JSON.stringify(searchRes?.slice(0, 3)));
    }

    // In-place replacement: delete old R3, place new device at exact (x, y, rotation, mirror), preserve Designator='R3'
    await eda.sch_PrimitiveComponent.delete(oldR3.primitiveId);
    const created = await eda.sch_PrimitiveComponent.create(
      newDev,
      oldR3.x,
      oldR3.y,
      undefined,
      oldR3.rotation,
      oldR3.mirror,
      true,
      true
    );
    created.setState_Designator('R3');
    created.setState_Name('2.4kΩ');
    await created.done();

    await eda.sch_Document.save();
    await eda.dmt_Project.waitForReady();

    const erc = await eda.sch_Drc.check(true, false, true);
    const ercErrors = Array.isArray(erc) ? erc.filter(e => e.type === 'error' || e.type === 'fatalError') : [];

    return {
      replaced: true,
      oldR3,
      newDevice: {
        name: newDev.name,
        supplierId: newDev.supplierId,
        footprintName: newDev.footprintName,
      },
      ercErrorCount: ercErrors.length,
      ercSummary: Array.isArray(erc) ? erc.length : erc,
      schUuid: sch.uuid,
      pcbUuid: pcb.uuid,
    };
    `,
  );

  console.log('[P2] Schematic in-place replacement result:', JSON.stringify(p2Result, null, 2));

  // 4. Probe P3: Sync to PCB with force=true, restore R3 exact original placement, rebuild pour & run strict DRC
  const origR3Pcb = beforeGraph.pcbComponents.find((c) => c.designator === 'R3');
  if (!origR3Pcb) throw new Error('R3 not found in baseline PCB');

  const p3Result = client.invoke<{
    imported: boolean;
    restoredR3: boolean;
    strictDrcPassed: boolean;
    drcViolationCount: number;
    drcSample: unknown;
  }>(
    sessionId,
    `
    const pcbTab = await eda.dmt_EditorControl.openDocument(${JSON.stringify(p2Result.pcbUuid)});
    await eda.dmt_EditorControl.waitForDocumentReady(pcbTab);

    const imported = await eda.pcb_Document.importChanges(${JSON.stringify(p2Result.schUuid)}, true);
    await eda.dmt_Project.waitForReady();

    // Restore replaced component R3 to its exact original PCB (x, y, angle) so existing traces reconnect cleanly
    const pComps = await eda.pcb_PrimitiveComponent.getAll();
    const r3Pcb = pComps.find(c => c.getState_Designator?.() === 'R3');
    let restoredR3 = false;
    if (r3Pcb) {
      r3Pcb.setState_X(${origR3Pcb.x});
      r3Pcb.setState_Y(${origR3Pcb.y});
      r3Pcb.setState_Rotation(${origR3Pcb.angle});
      await r3Pcb.done();
      restoredR3 = true;
    }

    // Rebuild GND copper pours around restored pads
    if (eda.pcb_PrimitivePour?.rebuildCopperRegion) {
      await eda.pcb_PrimitivePour.rebuildCopperRegion();
    }
    await eda.pcb_Document.save();
    await new Promise(r => eda.sys_Timer.setTimeoutTimer('w-pcb-' + Math.random(), 1000, r));

    const strictOk = await eda.pcb_Drc.check(true, false, false);
    const detail = await eda.pcb_Drc.check(true, false, true);
    const violationCount = Array.isArray(detail) ? detail.length : 0;

    return {
      imported: Boolean(imported),
      restoredR3,
      strictDrcPassed: Boolean(strictOk),
      drcViolationCount: violationCount,
      drcSample: Array.isArray(detail) ? detail.slice(0, 2) : detail,
    };
    `,
  );

  console.log('[P3] PCB incremental sync & DRC result:', JSON.stringify(p3Result, null, 2));

  // 5. Close session so all disk writes flush, then run offline Diff + Constraint Guard + ECO!
  client.closeSession(sessionId);
  sessionId = null;

  const afterManifest = hashDirectory(workProjectDir);
  const afterGraph = loadEprj3Project(workProjectDir);
  const diff = diffCircuitGraphs(beforeGraph, afterGraph);
  const guard = verifyConstraintLocks(diff, lockConfig);

  const eco = generateEcoReport({
    ecoId: 'ECO-P2P3-BREATH555-R3',
    timestampIso: new Date().toISOString(),
    intent: '将 BREATH-555 充电电流电阻 R3 从 3kΩ 替换为 2.4kΩ 基础库 0603 (500mA)',
    beforeSha256: beforeManifest.rootHash,
    afterSha256: afterManifest.rootHash,
    rolledBack: false,
    diff,
    guard,
    gates: {
      ercErrors: p2Result.ercErrorCount,
      drcErrors: p3Result.drcViolationCount,
      netlistConserved: diff.nets.added.length === 0 && diff.nets.removed.length === 0 && diff.nets.modified.length === 0,
    },
  });

  console.log('\n=== ECO REPORT SUMMARY ===');
  console.log(eco.markdown);
  writeFileSync(join(workBase, 'eco.json'), JSON.stringify(eco.json, null, 2));
} finally {
  if (sessionId) client.closeSession(sessionId);
  rmSync(workBase, { recursive: true, force: true });
}
