import type { CircuitGraph } from '../../eprj3-parser/src/circuit-graph.ts';
import type { RefactorLockConfig } from './lock-guard.ts';

export type RefactorOperation =
  | {
      op: 'replace_component';
      designator: string;
      targetValue?: string;
      targetSupplierPart?: string;
      targetFootprint?: string;
      reason: string;
    }
  | {
      op: 'add_component';
      designator: string;
      value: string;
      supplierPart: string;
      footprint?: string;
      nets?: Record<string, string>;
      reason: string;
    }
  | {
      op: 'remove_component';
      designator: string;
      reason: string;
    }
  | {
      op: 'move_component';
      designator: string;
      xMil: number;
      yMil: number;
      angle?: number;
      reason: string;
    }
  | {
      op: 'modify_outline';
      reason: string;
    }
  | {
      op: 'connect_nets';
      netA: string;
      netB: string;
      reason: string;
    };

export interface RefactorPlan {
  planId: string;
  intent: string;
  projectName?: string;
  operations: RefactorOperation[];
}

export interface PlanSchemaValidationResult {
  ok: boolean;
  plan?: RefactorPlan;
  errors: string[];
}

export type PrecheckIssueCode =
  | 'LOCKED_COMPONENT_DELETE'
  | 'LOCKED_COMPONENT_MOVE'
  | 'LOCKED_OUTLINE_MODIFY'
  | 'PROTECTED_NET_SHORT'
  | 'UNKNOWN_DESIGNATOR'
  | 'INVALID_LCSC_PART';

export interface PlanPrecheckIssue {
  code: PrecheckIssueCode;
  operationIndex: number;
  target: string;
  message: string;
}

export interface PlanPrecheckResult {
  passed: boolean;
  issues: PlanPrecheckIssue[];
}

const VALID_OPS = new Set([
  'replace_component',
  'add_component',
  'remove_component',
  'move_component',
  'modify_outline',
  'connect_nets',
]);

/**
 * Zero-dependency runtime validator for LLM-generated RefactorPlan JSON.
 */
export function validateRefactorPlanSchema(input: unknown): PlanSchemaValidationResult {
  const errors: string[] = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['Plan must be a JSON object'] };
  }

  const obj = input as Record<string, unknown>;
  if (typeof obj.planId !== 'string' || !obj.planId.trim()) {
    errors.push('planId must be a non-empty string');
  }
  if (typeof obj.intent !== 'string' || !obj.intent.trim()) {
    errors.push('intent must be a non-empty string');
  }
  if (!Array.isArray(obj.operations) || obj.operations.length === 0) {
    errors.push('operations must be a non-empty array');
  } else {
    obj.operations.forEach((rawOp, idx) => {
      if (!rawOp || typeof rawOp !== 'object' || Array.isArray(rawOp)) {
        errors.push(`operations[${idx}] must be an object`);
        return;
      }
      const opObj = rawOp as Record<string, unknown>;
      if (typeof opObj.op !== 'string' || !VALID_OPS.has(opObj.op)) {
        errors.push(`operations[${idx}].op is invalid: ${String(opObj.op)}`);
        return;
      }
      if (typeof opObj.reason !== 'string' || !opObj.reason.trim()) {
        errors.push(`operations[${idx}].reason must be a non-empty string`);
      }

      switch (opObj.op) {
        case 'replace_component':
        case 'remove_component':
          if (typeof opObj.designator !== 'string' || !opObj.designator.trim()) {
            errors.push(`operations[${idx}].designator must be a non-empty string`);
          }
          break;
        case 'add_component':
          if (typeof opObj.designator !== 'string' || !opObj.designator.trim()) {
            errors.push(`operations[${idx}].designator must be a non-empty string`);
          }
          if (typeof opObj.value !== 'string' || !opObj.value.trim()) {
            errors.push(`operations[${idx}].value must be a non-empty string`);
          }
          if (typeof opObj.supplierPart !== 'string' || !opObj.supplierPart.trim()) {
            errors.push(`operations[${idx}].supplierPart must be a non-empty string`);
          }
          break;
        case 'move_component':
          if (typeof opObj.designator !== 'string' || !opObj.designator.trim()) {
            errors.push(`operations[${idx}].designator must be a non-empty string`);
          }
          if (typeof opObj.xMil !== 'number' || typeof opObj.yMil !== 'number') {
            errors.push(`operations[${idx}].xMil and yMil must be numbers`);
          }
          break;
        case 'connect_nets':
          if (typeof opObj.netA !== 'string' || !opObj.netA.trim() || typeof opObj.netB !== 'string' || !opObj.netB.trim()) {
            errors.push(`operations[${idx}].netA and netB must be non-empty strings`);
          }
          break;
      }
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, plan: obj as unknown as RefactorPlan, errors: [] };
}

const LCSC_PART_RE = /^C\d{4,}$/;

/**
 * Deterministic pre-execution check against CircuitGraph and RefactorLockConfig.
 * Catches E1 (constraint/short-circuit conflicts) and E2 (malformed LCSC parts / missing targets)
 * before mutating a single project file.
 */
export function precheckRefactorPlan(
  plan: RefactorPlan,
  graph: CircuitGraph,
  lock: RefactorLockConfig,
): PlanPrecheckResult {
  const issues: PlanPrecheckIssue[] = [];
  const lockedComps = new Map(lock.components.map((c) => [c.designator, c]));
  const protectedNets = new Set(lock.protectedNets);
  const existingBom = new Set(graph.bomComponents.map((c) => c.designator));
  const existingPcb = new Set(graph.pcbComponents.map((c) => c.designator));

  plan.operations.forEach((op, idx) => {
    if (op.op === 'modify_outline' && lock.boardOutlineLocked) {
      issues.push({
        code: 'LOCKED_OUTLINE_MODIFY',
        operationIndex: idx,
        target: 'board_outline',
        message: 'Board outline is locked by refactor-lock.yaml and cannot be modified.',
      });
      return;
    }

    if (op.op === 'remove_component') {
      if (lockedComps.has(op.designator)) {
        issues.push({
          code: 'LOCKED_COMPONENT_DELETE',
          operationIndex: idx,
          target: op.designator,
          message: `Component ${op.designator} is locked and cannot be deleted.`,
        });
      }
      if (!existingBom.has(op.designator) && !existingPcb.has(op.designator)) {
        issues.push({
          code: 'UNKNOWN_DESIGNATOR',
          operationIndex: idx,
          target: op.designator,
          message: `Component ${op.designator} does not exist in project.`,
        });
      }
      return;
    }

    if (op.op === 'move_component') {
      if (lockedComps.has(op.designator)) {
        issues.push({
          code: 'LOCKED_COMPONENT_MOVE',
          operationIndex: idx,
          target: op.designator,
          message: `Component ${op.designator} is locked and cannot be moved.`,
        });
      }
      if (!existingPcb.has(op.designator)) {
        issues.push({
          code: 'UNKNOWN_DESIGNATOR',
          operationIndex: idx,
          target: op.designator,
          message: `Component ${op.designator} does not exist on PCB.`,
        });
      }
      return;
    }

    if (op.op === 'replace_component') {
      if (!existingBom.has(op.designator)) {
        issues.push({
          code: 'UNKNOWN_DESIGNATOR',
          operationIndex: idx,
          target: op.designator,
          message: `Component ${op.designator} does not exist in schematic BOM.`,
        });
      }
      if (op.targetSupplierPart && !LCSC_PART_RE.test(op.targetSupplierPart.trim())) {
        issues.push({
          code: 'INVALID_LCSC_PART',
          operationIndex: idx,
          target: op.designator,
          message: `Invalid LCSC Supplier Part "${op.targetSupplierPart}" for ${op.designator} (expected format C<digits>).`,
        });
      }
      return;
    }

    if (op.op === 'add_component') {
      if (!LCSC_PART_RE.test(op.supplierPart.trim())) {
        issues.push({
          code: 'INVALID_LCSC_PART',
          operationIndex: idx,
          target: op.designator,
          message: `Invalid LCSC Supplier Part "${op.supplierPart}" for new component ${op.designator}.`,
        });
      }
      return;
    }

    if (op.op === 'connect_nets') {
      if (op.netA !== op.netB && protectedNets.has(op.netA) && protectedNets.has(op.netB)) {
        issues.push({
          code: 'PROTECTED_NET_SHORT',
          operationIndex: idx,
          target: `${op.netA}<->${op.netB}`,
          message: `Refusing to short two distinct protected nets: ${op.netA} and ${op.netB}.`,
        });
      }
    }
  });

  return {
    passed: issues.length === 0,
    issues,
  };
}
