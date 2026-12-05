import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadEprj3Project, createSnapshot, hashDirectory, restoreSnapshot } from '../src/index.ts';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const T1_PROJECT_DIR = join(REPO_ROOT, 'cases/T1-breath555/project');
const T1_NETLIST_PATH = join(REPO_ROOT, 'cases/T1-breath555/expected/breath555_netlist.enet');

interface EnetComponent {
  props: Record<string, string>;
  pinInfoMap: Record<string, { number: string; net?: string }>;
}

interface EnetFile {
  components: Record<string, EnetComponent>;
}

describe('Probe P1: eprj3-parser against BREATH-555 ground truth', () => {
  it('parses all 42 BOM components, 42 PCB footprints, and 61x30mm R3 board outline', () => {
    const graph = loadEprj3Project(T1_PROJECT_DIR);

    assert.equal(graph.projectName, 'BREATH-555');
    assert.equal(graph.bomComponents.length, 42, 'Expected 42 BOM components in P1.esch2');
    assert.equal(graph.pcbComponents.length, 42, 'Expected 42 PCB components in PCB1.epcb2');
    assert.equal(graph.boardOutlines.length, 1, 'Expected 1 board outline polygon on Layer 11');
    assert.equal(Object.keys(graph.pcbNets).length, 30, 'Expected 30 named nets in PCB1.epcb2');

    // Verify 61x30mm R3 outline (in mil: 2401.57 x 1181.10, R=118.11)
    const outlinePath = graph.boardOutlines[0].path;
    assert.equal(outlinePath[0], 'R');
    assert.ok(Math.abs(Number(outlinePath[3]) - 2401.5748) < 0.01, 'Board width should be 61mm (2401.5748 mil)');
    assert.ok(Math.abs(Number(outlinePath[4]) - 1181.1024) < 0.01, 'Board height should be 30mm (1181.1024 mil)');
    assert.ok(Math.abs(Number(outlinePath[6]) - 118.1102) < 0.01, 'Corner radius should be 3mm (118.1102 mil)');
  });

  it('matches 100% of designators, LCSC Supplier Parts, and 30 net names against exported .enet ground truth', () => {
    const graph = loadEprj3Project(T1_PROJECT_DIR);
    const enet = JSON.parse(readFileSync(T1_NETLIST_PATH, 'utf8')) as EnetFile;

    const expectedByDes = new Map<string, string>();
    const expectedNetNames = new Set<string>();
    for (const comp of Object.values(enet.components)) {
      const des = comp.props['Designator'];
      const lcsc = comp.props['Supplier Part'] ?? '';
      assert.ok(des, 'Every .enet component must have a Designator');
      expectedByDes.set(des, lcsc);
      for (const pin of Object.values(comp.pinInfoMap)) {
        if (pin.net && pin.net.trim()) expectedNetNames.add(pin.net.trim());
      }
    }

    assert.equal(expectedByDes.size, 42);
    assert.equal(expectedNetNames.size, 30);

    // 1. Verify every SCH BOM component matches Designator & LCSC Supplier Part 100%
    const parsedSchByDes = new Map(graph.bomComponents.map((c) => [c.designator, c.supplierPart]));
    assert.deepEqual([...parsedSchByDes.keys()].sort(), [...expectedByDes.keys()].sort());
    for (const [des, expectedLcsc] of expectedByDes) {
      assert.equal(parsedSchByDes.get(des), expectedLcsc, `LCSC mismatch for ${des}`);
    }

    // 2. Verify every PCB component Designator matches 100%
    const parsedPcbDes = graph.pcbComponents.map((c) => c.designator).sort();
    assert.deepEqual(parsedPcbDes, [...expectedByDes.keys()].sort());

    // 3. Verify all 30 named nets match 100%
    const parsedNetNames = Object.keys(graph.pcbNets).sort();
    assert.deepEqual(parsedNetNames, [...expectedNetNames].sort());
  });

  it('supports deterministic directory snapshot and 100% SHA-256 lossless rollback', () => {
    const tempBase = mkdtempSync(join(tmpdir(), 'eprj-refactor-test-'));
    const workDir = join(tempBase, 'work');
    const snapDir = join(tempBase, 'snap');

    try {
      const origManifest = createSnapshot(T1_PROJECT_DIR, workDir);
      const snapManifest = createSnapshot(workDir, snapDir);
      assert.equal(snapManifest.rootHash, origManifest.rootHash);

      // Simulate a destructive/corrupt edit
      writeFileSync(join(workDir, 'BREATH-555.eprj3'), '{"corrupted":true}');
      const mutatedManifest = hashDirectory(workDir);
      assert.notEqual(mutatedManifest.rootHash, origManifest.rootHash);

      // Rollback from snapshot and verify SHA-256 matches 100%
      const restoredManifest = restoreSnapshot(snapDir, workDir);
      assert.equal(restoredManifest.rootHash, origManifest.rootHash);
    } finally {
      rmSync(tempBase, { recursive: true, force: true });
    }
  });
});
