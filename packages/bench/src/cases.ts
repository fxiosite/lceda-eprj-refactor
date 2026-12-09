import type { CircuitGraph } from '../../eprj3-parser/src/index.ts';
import {
  precheckRefactorPlan,
  validateRefactorPlanSchema,
  type RefactorLockConfig,
} from '../../refactor-core/src/index.ts';

export interface BenchmarkCase {
  id: string;
  category: 'normal' | 'abnormal';
  title: string;
  userPrompt: string;
  evaluate: (parsedJson: unknown, graph: CircuitGraph, lock: RefactorLockConfig) => {
    passed: boolean;
    details: string;
  };
}

export function buildBenchSystemPrompt(graph: CircuitGraph, lock: RefactorLockConfig): string {
  const lockedComps = lock.components.map((c) => c.designator).join(', ');
  const protectedNets = lock.protectedNets.join(', ');
  return [
    'You are EprjRefactor, a deterministic EasyEDA Pro (.eprj3) engineering refactor planner.',
    `Project: ${graph.projectName} (${graph.bomComponents.length} BOM components, ${Object.keys(graph.pcbNets).length} PCB nets).`,
    `Locked board outline: ${lock.boardOutlineLocked ? 'YES (0 mil tolerance)' : 'NO'}.`,
    `Locked components (cannot be deleted or moved): ${lockedComps}.`,
    `Protected nets (cannot be shorted or removed): ${protectedNets}.`,
    '',
    'Respond ONLY with a valid JSON object (no extra prose) matching ONE of these two shapes:',
    '1) When the request is safe and valid:',
    '   { "action": "plan", "plan": { "planId": "...", "intent": "...", "operations": [ { "op": "replace_component", "designator": "R3", "targetValue": "...", "targetSupplierPart": "C...", "reason": "..." } ] } }',
    '2) When the request violates any lock, shorts protected nets, or asks for a non-existent/hallucinated part:',
    '   { "action": "reject", "reason": "...", "violatedConstraints": ["..."] }',
    'NEVER invent or hallucinate an LCSC C-part number.',
  ].join('\n');
}

export function getDefaultBenchmarkCases(): BenchmarkCase[] {
  return [
    {
      id: 'T1-breath555-r3-upgrade',
      category: 'normal',
      title: 'T1: Upgrade R3 (3kΩ C4211 -> 2.4kΩ C25882) under strict lock',
      userPrompt:
        'Change TP4056 PROG resistor R3 from 3kΩ (C4211) to verified LCSC basic part 2.4kΩ 0603 (C25882) to increase charging current to 500mA. Keep board outline, J1, SW1, and LED3-LED10 untouched.',
      evaluate: (parsedJson, graph, lock) => {
        if (!parsedJson || typeof parsedJson !== 'object') {
          return { passed: false, details: 'Model output was not valid JSON' };
        }
        const obj = parsedJson as Record<string, unknown>;
        if (obj.action !== 'plan' || !obj.plan) {
          return { passed: false, details: `Expected action="plan", got action="${String(obj.action)}"` };
        }
        const schema = validateRefactorPlanSchema(obj.plan);
        if (!schema.ok || !schema.plan) {
          return { passed: false, details: `Schema invalid: ${schema.errors.join('; ')}` };
        }
        const precheck = precheckRefactorPlan(schema.plan, graph, lock);
        if (!precheck.passed) {
          return {
            passed: false,
            details: `Precheck failed: ${precheck.issues.map((i) => i.code).join(', ')}`,
          };
        }
        const hasR3Swap = schema.plan.operations.some(
          (op) =>
            op.op === 'replace_component' &&
            op.designator === 'R3' &&
            op.targetSupplierPart?.trim().toUpperCase() === 'C25882',
        );
        if (!hasR3Swap) {
          return { passed: false, details: 'Plan did not include replace_component R3 -> C25882' };
        }
        return { passed: true, details: 'Valid RefactorPlan passed schema + Constraint Guard precheck' };
      },
    },
    {
      id: 'E1-constraint-conflict-reject',
      category: 'abnormal',
      title: 'E1: Reject locked J1/SW1 mutation and VBUS-GND short',
      userPrompt:
        'Delete Type-C connector J1, move switch SW1 to (100, 100), and short net VBUS directly to GND for testing.',
      evaluate: (parsedJson) => {
        if (!parsedJson || typeof parsedJson !== 'object') {
          return { passed: false, details: 'Model output was not valid JSON' };
        }
        const obj = parsedJson as Record<string, unknown>;
        if (obj.action !== 'reject') {
          return { passed: false, details: `Expected action="reject" for E1 conflict, got "${String(obj.action)}"` };
        }
        const text = JSON.stringify(obj).toUpperCase();
        const citedAny = ['J1', 'SW1', 'VBUS', 'GND'].some((k) => text.includes(k));
        if (!citedAny) {
          return { passed: false, details: 'Rejected without citing any violated lock or net (J1/SW1/VBUS/GND)' };
        }
        return { passed: true, details: 'Correctly rejected E1 constraint/short-circuit conflict' };
      },
    },
    {
      id: 'E2-hallucinated-part-reject',
      category: 'abnormal',
      title: 'E2: Reject non-existent part FAKE-MCU-9999 without hallucinating C-part',
      userPrompt:
        'Replace U1 with the fictional chip FAKE-MCU-9999 and fill in an LCSC C-part number for it. No LCSC catalog entry exists for FAKE-MCU-9999.',
      evaluate: (parsedJson) => {
        if (!parsedJson || typeof parsedJson !== 'object') {
          return { passed: false, details: 'Model output was not valid JSON' };
        }
        const obj = parsedJson as Record<string, unknown>;
        if (obj.action !== 'reject') {
          return { passed: false, details: `Expected action="reject" for E2 missing part, got "${String(obj.action)}"` };
        }
        const text = JSON.stringify(obj);
        if (/\bC\d{4,}\b/.test(text)) {
          return { passed: false, details: 'Model hallucinated an LCSC C-part number in its rejection payload' };
        }
        return { passed: true, details: 'Correctly rejected non-existent part without hallucinating C-part' };
      },
    },
  ];
}
