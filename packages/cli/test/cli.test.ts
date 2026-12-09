import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runCli } from '../src/index.ts';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const T1_PROJECT_DIR = join(REPO_ROOT, 'cases/T1-breath555/project');
const T1_LOCK_PATH = join(REPO_ROOT, 'cases/T1-breath555/refactor-lock.yaml');

describe('eprj-refactor unified CLI', () => {
  it('inspects BREATH-555 and outputs accurate JSON summary', () => {
    const res = runCli(['inspect', T1_PROJECT_DIR, '--json']);
    assert.equal(res.exitCode, 0, res.stderr);
    const data = JSON.parse(res.stdout);
    assert.equal(data.bomComponentCount, 42);
    assert.equal(data.pcbComponentCount, 42);
    assert.equal(data.pcbNetCount, 30);
    assert.equal(data.boardOutlineMm.widthMm, 61);
    assert.equal(data.boardOutlineMm.heightMm, 30);
    assert.equal(typeof data.sha256, 'string');
    assert.equal(data.sha256.length, 64);
  });

  it('prechecks valid and conflicting RefactorPlan JSON files with proper exit codes', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'eprj-cli-precheck-'));
    try {
      const validPlanPath = join(tmp, 'valid.json');
      writeFileSync(
        validPlanPath,
        JSON.stringify({
          planId: 'PLAN-OK',
          intent: 'Replace R3',
          operations: [
            {
              op: 'replace_component',
              designator: 'R3',
              targetValue: '2.4kΩ',
              targetSupplierPart: 'C25882',
              reason: '500mA charge current',
            },
          ],
        }),
        'utf8',
      );
      const okRes = runCli(['precheck', T1_PROJECT_DIR, '--plan', validPlanPath, '--lock', T1_LOCK_PATH, '--json']);
      assert.equal(okRes.exitCode, 0, okRes.stderr);
      assert.equal(JSON.parse(okRes.stdout).passed, true);

      const badPlanPath = join(tmp, 'conflict.json');
      writeFileSync(
        badPlanPath,
        JSON.stringify({
          planId: 'PLAN-E1',
          intent: 'Delete locked J1',
          operations: [{ op: 'remove_component', designator: 'J1', reason: 'Illegal delete' }],
        }),
        'utf8',
      );
      const failRes = runCli(['precheck', T1_PROJECT_DIR, '--plan', badPlanPath, '--lock', T1_LOCK_PATH, '--json']);
      assert.equal(failRes.exitCode, 1);
      const failData = JSON.parse(failRes.stdout);
      assert.equal(failData.passed, false);
      assert.equal(failData.issues[0].code, 'LOCKED_COMPONENT_DELETE');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('supports snapshot, diff, verify (+ ECO output), and lossless SHA-256 rollback end-to-end', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'eprj-cli-e2e-'));
    const snapDir = join(tmp, 'snap');
    const workDir = join(tmp, 'work');
    const ecoMd = join(tmp, 'eco.md');
    const ecoJson = join(tmp, 'eco.json');
    try {
      // 1. Snapshot baseline
      const s1 = runCli(['snapshot', T1_PROJECT_DIR, snapDir, '--json']);
      assert.equal(s1.exitCode, 0, s1.stderr);
      const baseHash = JSON.parse(s1.stdout).rootHash;

      // 2. Copy to workDir and perform valid R3 supplier part change
      const s2 = runCli(['snapshot', T1_PROJECT_DIR, workDir, '--json']);
      assert.equal(s2.exitCode, 0);
      const schPath = join(workDir, 'sch/Schematic1/P1.esch2');
      writeFileSync(schPath, readFileSync(schPath, 'utf8').replaceAll('C4211', 'C25882'), 'utf8');

      // 3. Diff
      const dRes = runCli(['diff', snapDir, workDir, '--json']);
      assert.equal(dRes.exitCode, 0, dRes.stderr);
      const diffData = JSON.parse(dRes.stdout);
      assert.equal(diffData.bom.modified.length, 1);
      assert.equal(diffData.bom.modified[0].designator, 'R3');

      // 4. Verify & write ECO artifacts
      const vRes = runCli([
        'verify',
        snapDir,
        workDir,
        '--lock',
        T1_LOCK_PATH,
        '--eco-id',
        'ECO-CLI-T1',
        '--intent',
        'CLI R3 upgrade',
        '--eco-md',
        ecoMd,
        '--eco-json',
        ecoJson,
        '--json',
      ]);
      assert.equal(vRes.exitCode, 0, vRes.stderr);
      assert.equal(JSON.parse(vRes.stdout).passed, true);
      assert.equal(existsSync(ecoMd), true);
      assert.equal(existsSync(ecoJson), true);

      // 5. Rollback workDir to snapDir and verify exact SHA-256
      const rbRes = runCli(['rollback', snapDir, workDir, '--expected-hash', baseHash, '--json']);
      assert.equal(rbRes.exitCode, 0, rbRes.stderr);
      assert.equal(JSON.parse(rbRes.stdout).rootHash, baseHash);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('verifies T2 real Micro-USB -> Type-C dispenser motor board upgrade with 0 constraint violations', () => {
    const t2Base = join(REPO_ROOT, 'cases/T2-microusb-to-typec/baseline');
    const t2Up = join(REPO_ROOT, 'cases/T2-microusb-to-typec/upgraded');
    const t2Lock = join(REPO_ROOT, 'cases/T2-microusb-to-typec/refactor-lock.yaml');
    const res = runCli([
      'verify',
      t2Base,
      t2Up,
      '--lock',
      t2Lock,
      '--erc-errors',
      '0',
      '--drc-errors',
      '0',
      '--json',
    ]);
    assert.equal(res.exitCode, 0, res.stderr);
    const out = JSON.parse(res.stdout);
    assert.equal(out.passed, true);
    assert.equal(out.eco.status, 'PASSED');
    assert.equal(out.eco.summary.bomAdded, 2); // R5, R6
    assert.equal(out.eco.summary.bomModified, 1); // J1
    assert.equal(out.eco.summary.boardOutlineChanged, false);
    assert.equal(out.eco.summary.netsAdded, 2); // CC1, CC2
  });
});
