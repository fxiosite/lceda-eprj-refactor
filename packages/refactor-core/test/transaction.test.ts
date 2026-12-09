import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  createSnapshot,
  hashDirectory,
  loadEprj3Project,
} from '../../eprj3-parser/src/index.ts';
import {
  loadRefactorLockFile,
  precheckRefactorPlan,
  runRefactorTransaction,
  validateRefactorPlanSchema,
  type RefactorPlan,
} from '../src/index.ts';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const T1_PROJECT_DIR = join(REPO_ROOT, 'cases/T1-breath555/project');
const T1_LOCK_PATH = join(REPO_ROOT, 'cases/T1-breath555/refactor-lock.yaml');

describe('M2 Core: RefactorPlan schema, precheck and transactional rollback', () => {
  it('validates RefactorPlan JSON schema and rejects malformed payloads', () => {
    const valid = validateRefactorPlanSchema({
      planId: 'PLAN-T1-001',
      intent: 'Upgrade R3 to 2.4k 0603',
      operations: [
        {
          op: 'replace_component',
          designator: 'R3',
          targetValue: '2.4kΩ',
          targetSupplierPart: 'C25882',
          reason: 'Increase TP4056 charge current from 400mA to 500mA',
        },
      ],
    });
    assert.equal(valid.ok, true);
    assert.equal(valid.errors.length, 0);

    const invalid = validateRefactorPlanSchema({
      planId: '',
      intent: 'bad',
      operations: [{ op: 'teleport_component', reason: '' }],
    });
    assert.equal(invalid.ok, false);
    assert.ok(invalid.errors.length >= 2);
  });

  it('pre-checks E1 constraint/short-circuit conflicts and E2 invalid LCSC parts before mutation', () => {
    const graph = loadEprj3Project(T1_PROJECT_DIR);
    const lock = loadRefactorLockFile(T1_LOCK_PATH);

    const conflictPlan: RefactorPlan = {
      planId: 'PLAN-E1-E2',
      intent: 'Test illegal operations',
      operations: [
        { op: 'remove_component', designator: 'J1', reason: 'Delete locked USB-C' },
        { op: 'move_component', designator: 'SW1', xMil: 100, yMil: 100, reason: 'Move locked switch' },
        { op: 'modify_outline', reason: 'Resize locked board' },
        { op: 'connect_nets', netA: 'VBUS', netB: 'GND', reason: 'Short power rails' },
        { op: 'replace_component', designator: 'R3', targetSupplierPart: 'FAKE-MCU-9999', reason: 'Hallucinated part' },
        { op: 'replace_component', designator: 'R999', targetSupplierPart: 'C25882', reason: 'Missing designator' },
      ],
    };

    const res = precheckRefactorPlan(conflictPlan, graph, lock);
    assert.equal(res.passed, false);
    const codes = new Set(res.issues.map((i) => i.code));
    assert.ok(codes.has('LOCKED_COMPONENT_DELETE'));
    assert.ok(codes.has('LOCKED_COMPONENT_MOVE'));
    assert.ok(codes.has('LOCKED_OUTLINE_MODIFY'));
    assert.ok(codes.has('PROTECTED_NET_SHORT'));
    assert.ok(codes.has('INVALID_LCSC_PART'));
    assert.ok(codes.has('UNKNOWN_DESIGNATOR'));
  });

  it('aborts in precheck without invoking apply and preserves SHA-256', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'eprj-tx-precheck-'));
    const workProj = join(tmp, 'proj');
    try {
      const snap = createSnapshot(T1_PROJECT_DIR, workProj);
      const lock = loadRefactorLockFile(T1_LOCK_PATH);
      let applyCalled = false;

      const res = await runRefactorTransaction({
        ecoId: 'ECO-PRECHECK-ABORT',
        intent: 'Attempt to delete locked J1',
        projectDir: workProj,
        lockConfig: lock,
        plan: {
          planId: 'PLAN-ABORT',
          intent: 'Delete J1',
          operations: [{ op: 'remove_component', designator: 'J1', reason: 'Conflict test' }],
        },
        apply: () => {
          applyCalled = true;
        },
      });

      assert.equal(applyCalled, false);
      assert.equal(res.status, 'ROLLED_BACK');
      assert.equal(res.stage, 'precheck');
      assert.equal(res.losslessRollbackVerified, true);
      assert.equal(res.afterSha256, snap.rootHash);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('commits valid T1 BOM update and writes ECO Markdown + JSON artifacts', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'eprj-tx-pass-'));
    const workProj = join(tmp, 'proj');
    const ecoMdPath = join(tmp, 'eco.md');
    const ecoJsonPath = join(tmp, 'eco.json');
    try {
      const snap = createSnapshot(T1_PROJECT_DIR, workProj);
      const lock = loadRefactorLockFile(T1_LOCK_PATH);

      const res = await runRefactorTransaction({
        ecoId: 'ECO-T1-TX-PASS',
        intent: 'Replace R3 with 2.4k 0603 (C25882)',
        projectDir: workProj,
        lockConfig: lock,
        plan: {
          planId: 'PLAN-T1-PASS',
          intent: 'Upgrade R3',
          operations: [
            {
              op: 'replace_component',
              designator: 'R3',
              targetValue: '2.4kΩ',
              targetSupplierPart: 'C25882',
              reason: '500mA charge current',
            },
          ],
        },
        ecoMdPath,
        ecoJsonPath,
        apply: ({ projectDir }) => {
          const schFile = join(projectDir, 'sch/Schematic1/P1.esch2');
          const content = readFileSync(schFile, 'utf8');
          // Replace R3's supplier part C4211 -> C25882
          assert.ok(content.includes('C4211'), 'Expected baseline C4211 in BREATH-555 schematic');
          writeFileSync(schFile, content.replace('C4211', 'C25882'), 'utf8');
          return { gates: { ercErrors: 0, drcErrors: 0, netlistConserved: true } };
        },
      });

      assert.equal(res.status, 'PASSED');
      assert.equal(res.stage, 'done');
      assert.equal(res.rolledBack, false);
      assert.notEqual(res.afterSha256, snap.rootHash);
      assert.equal(res.guard.passed, true);
      assert.equal(existsSync(ecoMdPath), true);
      assert.equal(existsSync(ecoJsonPath), true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('auto-rolls back to exact SHA-256 when verification gate fails or apply throws', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'eprj-tx-rb-'));
    const workProj = join(tmp, 'proj');
    try {
      const snap = createSnapshot(T1_PROJECT_DIR, workProj);
      const lock = loadRefactorLockFile(T1_LOCK_PATH);

      // 1) Gate failure (DRC = 2) -> auto rollback
      const gateFailRes = await runRefactorTransaction({
        ecoId: 'ECO-GATE-FAIL',
        intent: 'Simulate DRC failure after edit',
        projectDir: workProj,
        lockConfig: lock,
        apply: ({ projectDir }) => {
          const schFile = join(projectDir, 'sch/Schematic1/P1.esch2');
          writeFileSync(schFile, `${readFileSync(schFile, 'utf8')}\n`, 'utf8');
          return { gates: { ercErrors: 0, drcErrors: 2, netlistConserved: true } };
        },
      });

      assert.equal(gateFailRes.status, 'ROLLED_BACK');
      assert.equal(gateFailRes.stage, 'verify');
      assert.equal(gateFailRes.losslessRollbackVerified, true);
      assert.equal(hashDirectory(workProj).rootHash, snap.rootHash);

      // 2) Exception thrown mid-apply -> auto rollback
      const throwRes = await runRefactorTransaction({
        ecoId: 'ECO-APPLY-THROW',
        intent: 'Simulate runtime crash mid-apply',
        projectDir: workProj,
        lockConfig: lock,
        apply: ({ projectDir }) => {
          const schFile = join(projectDir, 'sch/Schematic1/P1.esch2');
          writeFileSync(schFile, 'CORRUPTED', 'utf8');
          throw new Error('Simulated lceda-pro IPC crash');
        },
      });

      assert.equal(throwRes.status, 'ROLLED_BACK');
      assert.equal(throwRes.stage, 'apply');
      assert.equal(throwRes.losslessRollbackVerified, true);
      assert.equal(hashDirectory(workProj).rootHash, snap.rootHash);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
