import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import {
  diffCircuitGraphs,
  hashDirectory,
  loadEprj3Project,
  type CircuitGraph,
} from '../../eprj3-parser/src/index.ts';
import {
  generateEcoReport,
  loadRefactorLockFile,
  verifyConstraintLocks,
} from '../src/index.ts';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const T1_PROJECT_DIR = join(REPO_ROOT, 'cases/T1-breath555/project');
const T1_LOCK_PATH = join(REPO_ROOT, 'cases/T1-breath555/refactor-lock.yaml');

function cloneGraph(graph: CircuitGraph): CircuitGraph {
  return structuredClone(graph);
}

describe('M1 Core: Constraint Guard, Semantic Diff & ECO Report', () => {
  it('loads cases/T1-breath555/refactor-lock.yaml accurately', () => {
    const lock = loadRefactorLockFile(T1_LOCK_PATH);

    assert.equal(lock.project, 'BREATH-555');
    assert.equal(lock.boardOutlineLocked, true);
    assert.equal(lock.boardOutlineToleranceMil, 0);
    assert.equal(lock.components.length, 10);
    assert.deepEqual(
      lock.components.map((c) => c.designator),
      ['J1', 'SW1', 'LED3', 'LED4', 'LED5', 'LED6', 'LED7', 'LED8', 'LED9', 'LED10'],
    );
    assert.deepEqual(lock.protectedNets, ['VBUS', 'B-', 'BAT+', 'GND', 'RAMP']);
  });

  it('passes Constraint Guard and produces accurate ECO report for a valid T1 resistor upgrade', () => {
    const before = loadEprj3Project(T1_PROJECT_DIR);
    const after = cloneGraph(before);
    const lock = loadRefactorLockFile(T1_LOCK_PATH);

    // Simulate replacing R3 (3kΩ PROG resistor) with 2.4kΩ basic-library part
    const r3 = after.bomComponents.find((c) => c.designator === 'R3');
    assert.ok(r3, 'BREATH-555 should contain R3');
    const prevLcsc = r3.supplierPart;
    const prevName = r3.name;
    r3.name = '2.4kΩ';
    r3.supplierPart = 'C22892';

    const diff = diffCircuitGraphs(before, after);
    assert.equal(diff.hasAnyChange, true);
    assert.equal(diff.bom.modified.length, 1);
    assert.equal(diff.bom.modified[0].designator, 'R3');
    assert.equal(diff.pcb.moved.length, 0);
    assert.equal(diff.pcb.boardOutlineChanged, false);
    assert.equal(diff.nets.modified.length, 0);

    const guard = verifyConstraintLocks(diff, lock);
    assert.equal(guard.passed, true);
    assert.equal(guard.violations.length, 0);

    const beforeHash = hashDirectory(T1_PROJECT_DIR).rootHash;
    const eco = generateEcoReport({
      ecoId: 'ECO-T1-001',
      timestampIso: '2026-12-05T18:10:00+08:00',
      intent: '将 TP4056 PROG 电阻 R3 调整为 2.4kΩ (500mA 充电)',
      beforeSha256: beforeHash,
      afterSha256: 'simulated-after-sha256',
      rolledBack: false,
      diff,
      guard,
      gates: { ercErrors: 0, drcErrors: 0, netlistConserved: true },
    });

    assert.equal(eco.json.status, 'PASSED');
    assert.equal(eco.json.summary.bomModified, 1);
    assert.ok(eco.markdown.includes('`R3`'));
    assert.ok(eco.markdown.includes(`${prevLcsc} → C22892`));
    assert.ok(eco.markdown.includes(`${prevName} → 2.4kΩ`));
    assert.ok(eco.markdown.includes('✅ PASS'));
  });

  it('intercepts E1 constraint conflicts (moved J1, deleted SW1, altered outline, shorted VBUS)', () => {
    const before = loadEprj3Project(T1_PROJECT_DIR);
    const after = cloneGraph(before);
    const lock = loadRefactorLockFile(T1_LOCK_PATH);

    // 1. Move locked J1 by 10 mil
    const j1 = after.pcbComponents.find((c) => c.designator === 'J1');
    assert.ok(j1);
    j1.x += 10;

    // 2. Delete locked SW1 from PCB
    after.pcbComponents = after.pcbComponents.filter((c) => c.designator !== 'SW1');

    // 3. Alter locked board outline width
    after.boardOutlines[0].path[3] = Number(after.boardOutlines[0].path[3]) + 50;

    // 4. Short an extra pin into protected net VBUS
    after.pcbNets['VBUS'] = [...after.pcbNets['VBUS'], 'U3.1'].sort();

    const diff = diffCircuitGraphs(before, after);
    const guard = verifyConstraintLocks(diff, lock);

    assert.equal(guard.passed, false);
    const codes = new Set(guard.violations.map((v) => v.code));
    assert.ok(codes.has('LOCKED_COMPONENT_MOVED'));
    assert.ok(codes.has('LOCKED_COMPONENT_REMOVED'));
    assert.ok(codes.has('BOARD_OUTLINE_MODIFIED'));
    assert.ok(codes.has('PROTECTED_NET_MODIFIED'));

    const origHash = hashDirectory(T1_PROJECT_DIR).rootHash;
    const eco = generateEcoReport({
      ecoId: 'ECO-E1-001',
      timestampIso: '2026-12-05T18:10:00+08:00',
      intent: 'E1 非法改版测试：移动锁定接口与短接电源',
      beforeSha256: origHash,
      afterSha256: origHash,
      rolledBack: true,
      diff,
      guard,
    });

    assert.equal(eco.json.status, 'ROLLED_BACK');
    assert.equal(eco.json.hashes.losslessRollbackVerified, true);
    assert.ok(eco.markdown.includes('❌ FAIL'));
    assert.ok(eco.markdown.includes('LOCKED_COMPONENT_MOVED'));
    assert.ok(eco.markdown.includes('✅ 100% 一致'));
  });
});
