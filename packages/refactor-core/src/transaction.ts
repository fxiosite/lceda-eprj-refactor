import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createSnapshot,
  diffCircuitGraphs,
  hashDirectory,
  loadEprj3Project,
  restoreSnapshot,
  type CircuitDiff,
  type CircuitGraph,
} from '../../eprj3-parser/src/index.ts';
import {
  generateEcoReport,
  type EcoReportJson,
  type GateStatus,
} from './eco-report.ts';
import {
  verifyConstraintLocks,
  type GuardResult,
  type RefactorLockConfig,
} from './lock-guard.ts';
import {
  precheckRefactorPlan,
  type PlanPrecheckResult,
  type RefactorPlan,
} from './planner-schema.ts';

export interface TransactionApplyContext {
  projectDir: string;
  beforeGraph: CircuitGraph;
  lockConfig: RefactorLockConfig;
}

export interface TransactionApplyResult {
  gates?: GateStatus;
}

export interface RefactorTransactionOptions {
  ecoId: string;
  intent: string;
  projectDir: string;
  lockConfig: RefactorLockConfig;
  plan?: RefactorPlan;
  apply: (ctx: TransactionApplyContext) => Promise<TransactionApplyResult | void> | TransactionApplyResult | void;
  rollbackOnFailure?: boolean;
  ecoMdPath?: string;
  ecoJsonPath?: string;
}

export interface RefactorTransactionResult {
  status: 'PASSED' | 'ROLLED_BACK' | 'FAILED';
  stage: 'precheck' | 'apply' | 'verify' | 'done';
  beforeSha256: string;
  afterSha256: string;
  rolledBack: boolean;
  losslessRollbackVerified: boolean;
  precheck?: PlanPrecheckResult;
  guard: GuardResult;
  gates: GateStatus;
  diff: CircuitDiff;
  eco: {
    json: EcoReportJson;
    markdown: string;
  };
  errorMessage?: string;
}

/**
 * Deterministic transactional refactor runner:
 * Snapshot -> Pre-check -> Apply -> Diff + Constraint Guard + Gates -> ECO or SHA-256 Lossless Rollback.
 */
export async function runRefactorTransaction(
  options: RefactorTransactionOptions,
): Promise<RefactorTransactionResult> {
  const rollbackOnFailure = options.rollbackOnFailure ?? true;
  const timestampIso = new Date().toISOString();
  const snapParent = mkdtempSync(join(tmpdir(), 'eprj-tx-snap-'));
  const snapDir = join(snapParent, 'snapshot');

  try {
    // 1. Snapshot baseline
    const beforeManifest = createSnapshot(options.projectDir, snapDir);
    const beforeSha256 = beforeManifest.rootHash;
    const beforeGraph = loadEprj3Project(options.projectDir);

    // 2. Optional pre-check before mutating any file
    let precheck: PlanPrecheckResult | undefined;
    if (options.plan) {
      precheck = precheckRefactorPlan(options.plan, beforeGraph, options.lockConfig);
      if (!precheck.passed) {
        const emptyDiff = diffCircuitGraphs(beforeGraph, beforeGraph);
        const guard: GuardResult = {
          passed: false,
          checkedLocks: {
            boardOutline: options.lockConfig.boardOutlineLocked,
            componentCount: options.lockConfig.components.length,
            protectedNetCount: options.lockConfig.protectedNets.length,
          },
          violations: precheck.issues.map((i) => ({
            code:
              i.code === 'LOCKED_OUTLINE_MODIFY'
                ? 'BOARD_OUTLINE_MODIFIED'
                : i.code === 'LOCKED_COMPONENT_DELETE'
                  ? 'LOCKED_COMPONENT_REMOVED'
                  : i.code === 'LOCKED_COMPONENT_MOVE'
                    ? 'LOCKED_COMPONENT_MOVED'
                    : 'PROTECTED_NET_MODIFIED',
            target: i.target,
            message: `[Pre-check:${i.code}] ${i.message}`,
          })),
        };
        const gates: GateStatus = { ercErrors: null, drcErrors: null, netlistConserved: true };
        const afterSha256 = hashDirectory(options.projectDir).rootHash;
        const eco = generateEcoReport({
          ecoId: options.ecoId,
          timestampIso,
          intent: options.intent,
          beforeSha256,
          afterSha256,
          rolledBack: true,
          diff: emptyDiff,
          guard,
          gates,
        });
        writeEcoArtifacts(eco, options.ecoMdPath, options.ecoJsonPath);
        return {
          status: 'ROLLED_BACK',
          stage: 'precheck',
          beforeSha256,
          afterSha256,
          rolledBack: true,
          losslessRollbackVerified: beforeSha256 === afterSha256,
          precheck,
          guard,
          gates,
          diff: emptyDiff,
          eco,
          errorMessage: `Pre-check rejected plan with ${precheck.issues.length} issue(s).`,
        };
      }
    }

    // 3. Apply mutation
    let gates: GateStatus = { ercErrors: null, drcErrors: null, netlistConserved: null };
    try {
      const applyRes = await options.apply({
        projectDir: options.projectDir,
        beforeGraph,
        lockConfig: options.lockConfig,
      });
      if (applyRes?.gates) {
        gates = applyRes.gates;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      let rolledBack = false;
      if (rollbackOnFailure) {
        restoreSnapshot(snapDir, options.projectDir, beforeSha256);
        rolledBack = true;
      }
      const afterSha256 = hashDirectory(options.projectDir).rootHash;
      const afterGraph = loadEprj3Project(options.projectDir);
      const diff = diffCircuitGraphs(beforeGraph, afterGraph);
      const guard = verifyConstraintLocks(diff, options.lockConfig);
      const eco = generateEcoReport({
        ecoId: options.ecoId,
        timestampIso,
        intent: options.intent,
        beforeSha256,
        afterSha256,
        rolledBack,
        diff,
        guard,
        gates,
      });
      writeEcoArtifacts(eco, options.ecoMdPath, options.ecoJsonPath);
      return {
        status: rolledBack ? 'ROLLED_BACK' : 'FAILED',
        stage: 'apply',
        beforeSha256,
        afterSha256,
        rolledBack,
        losslessRollbackVerified: rolledBack && beforeSha256 === afterSha256,
        precheck,
        guard,
        gates,
        diff,
        eco,
        errorMessage: msg,
      };
    }

    // 4. Verify diff, Constraint Guard, and triple gates
    const afterGraph = loadEprj3Project(options.projectDir);
    const diff = diffCircuitGraphs(beforeGraph, afterGraph);
    const guard = verifyConstraintLocks(diff, options.lockConfig);

    const gatesPass =
      (gates.ercErrors === null || gates.ercErrors === 0) &&
      (gates.drcErrors === null || gates.drcErrors === 0) &&
      (gates.netlistConserved === null || gates.netlistConserved === true);

    const passed = guard.passed && gatesPass;

    let rolledBack = false;
    if (!passed && rollbackOnFailure) {
      restoreSnapshot(snapDir, options.projectDir, beforeSha256);
      rolledBack = true;
    }

    const afterSha256 = hashDirectory(options.projectDir).rootHash;
    const eco = generateEcoReport({
      ecoId: options.ecoId,
      timestampIso,
      intent: options.intent,
      beforeSha256,
      afterSha256,
      rolledBack,
      diff,
      guard,
      gates,
    });
    writeEcoArtifacts(eco, options.ecoMdPath, options.ecoJsonPath);

    return {
      status: passed ? 'PASSED' : rolledBack ? 'ROLLED_BACK' : 'FAILED',
      stage: passed ? 'done' : 'verify',
      beforeSha256,
      afterSha256,
      rolledBack,
      losslessRollbackVerified: rolledBack && beforeSha256 === afterSha256,
      precheck,
      guard,
      gates,
      diff,
      eco,
      errorMessage: passed
        ? undefined
        : `Verification failed: guard=${guard.passed ? 'pass' : 'fail'} (${guard.violations.length} violations), gatesPass=${gatesPass}`,
    };
  } finally {
    rmSync(snapParent, { recursive: true, force: true });
  }
}

function writeEcoArtifacts(
  eco: { json: EcoReportJson; markdown: string },
  mdPath?: string,
  jsonPath?: string,
): void {
  if (mdPath) writeFileSync(mdPath, eco.markdown, 'utf8');
  if (jsonPath) writeFileSync(jsonPath, JSON.stringify(eco.json, null, 2), 'utf8');
}
