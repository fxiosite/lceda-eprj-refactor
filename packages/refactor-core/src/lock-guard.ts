import { readFileSync } from 'node:fs';
import type { CircuitDiff } from '../../eprj3-parser/src/diff.ts';

export interface ComponentLockRule {
  designator: string;
  toleranceMil: number;
  reason?: string;
}

export interface RefactorLockConfig {
  version: number;
  project: string;
  boardOutlineLocked: boolean;
  boardOutlineToleranceMil: number;
  components: ComponentLockRule[];
  protectedNets: string[];
}

export type GuardViolationCode =
  | 'BOARD_OUTLINE_MODIFIED'
  | 'LOCKED_COMPONENT_REMOVED'
  | 'LOCKED_COMPONENT_MOVED'
  | 'PROTECTED_NET_REMOVED'
  | 'PROTECTED_NET_MODIFIED';

export interface GuardViolation {
  code: GuardViolationCode;
  target: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface GuardResult {
  passed: boolean;
  checkedLocks: {
    boardOutline: boolean;
    componentCount: number;
    protectedNetCount: number;
  };
  violations: GuardViolation[];
}

/**
 * Zero-dependency parser for refactor-lock.yaml files.
 */
export function parseRefactorLockYaml(content: string): RefactorLockConfig {
  const config: RefactorLockConfig = {
    version: 1,
    project: '',
    boardOutlineLocked: false,
    boardOutlineToleranceMil: 0,
    components: [],
    protectedNets: [],
  };

  const lines = content.split(/\r?\n/);
  let section: 'root' | 'board_outline' | 'components' | 'protected_nets' = 'root';
  let currentComp: ComponentLockRule | null = null;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (trimmed.startsWith('version:')) {
      config.version = Number(trimmed.slice('version:'.length).trim()) || 1;
      continue;
    }
    if (trimmed.startsWith('project:')) {
      config.project = trimmed.slice('project:'.length).trim().replace(/^["']|["']$/g, '');
      continue;
    }
    if (trimmed === 'board_outline:') {
      section = 'board_outline';
      currentComp = null;
      continue;
    }
    if (trimmed === 'components:') {
      section = 'components';
      currentComp = null;
      continue;
    }
    if (trimmed === 'protected_nets:') {
      section = 'protected_nets';
      currentComp = null;
      continue;
    }

    if (section === 'board_outline') {
      if (trimmed.startsWith('locked:')) {
        config.boardOutlineLocked = trimmed.slice('locked:'.length).trim() === 'true';
      } else if (trimmed.startsWith('tolerance_mil:')) {
        config.boardOutlineToleranceMil = Number(trimmed.slice('tolerance_mil:'.length).trim()) || 0;
      }
      continue;
    }

    if (section === 'components') {
      if (trimmed.startsWith('- designator:')) {
        currentComp = {
          designator: trimmed.slice('- designator:'.length).trim().replace(/^["']|["']$/g, ''),
          toleranceMil: 0,
        };
        config.components.push(currentComp);
      } else if (currentComp && trimmed.startsWith('tolerance_mil:')) {
        currentComp.toleranceMil = Number(trimmed.slice('tolerance_mil:'.length).trim()) || 0;
      } else if (currentComp && trimmed.startsWith('reason:')) {
        currentComp.reason = trimmed.slice('reason:'.length).trim().replace(/^["']|["']$/g, '');
      }
      continue;
    }

    if (section === 'protected_nets' && trimmed.startsWith('- ')) {
      const net = trimmed.slice(2).trim().replace(/^["']|["']$/g, '');
      if (net) config.protectedNets.push(net);
    }
  }

  return config;
}

export function loadRefactorLockFile(filePath: string): RefactorLockConfig {
  return parseRefactorLockYaml(readFileSync(filePath, 'utf8'));
}

/**
 * Deterministic Constraint Guard: independently verifies zero-drift on locked
 * board outlines, locked component placements, and protected nets.
 */
export function verifyConstraintLocks(
  diff: CircuitDiff,
  lockConfig: RefactorLockConfig,
): GuardResult {
  const violations: GuardViolation[] = [];

  if (lockConfig.boardOutlineLocked && diff.pcb.boardOutlineChanged) {
    violations.push({
      code: 'BOARD_OUTLINE_MODIFIED',
      target: 'board_outline',
      message: 'Locked board outline (Layer 11) was modified.',
      details: {
        beforeCount: diff.pcb.boardOutlinesBefore.length,
        afterCount: diff.pcb.boardOutlinesAfter.length,
      },
    });
  }

  const removedBomSet = new Set(diff.bom.removed.map((c) => c.designator));
  const removedPcbSet = new Set(diff.pcb.removed.map((c) => c.designator));
  const movedPcbMap = new Map(diff.pcb.moved.map((m) => [m.designator, m]));

  for (const rule of lockConfig.components) {
    const des = rule.designator;
    if (removedBomSet.has(des) || removedPcbSet.has(des)) {
      violations.push({
        code: 'LOCKED_COMPONENT_REMOVED',
        target: des,
        message: `Locked component ${des} was removed${rule.reason ? ` (${rule.reason})` : ''}.`,
      });
      continue;
    }

    const drift = movedPcbMap.get(des);
    if (drift) {
      const exceedsPos = drift.distanceMil > rule.toleranceMil;
      const rotated = Math.abs(drift.deltaAngleDeg) > 0;
      if (exceedsPos || rotated || drift.layerChanged) {
        violations.push({
          code: 'LOCKED_COMPONENT_MOVED',
          target: des,
          message: `Locked component ${des} drifted by ${drift.distanceMil} mil (tolerance: ${rule.toleranceMil} mil), angle delta ${drift.deltaAngleDeg} deg.`,
          details: {
            deltaXMil: drift.deltaXMil,
            deltaYMil: drift.deltaYMil,
            distanceMil: drift.distanceMil,
            deltaAngleDeg: drift.deltaAngleDeg,
            layerChanged: drift.layerChanged,
            toleranceMil: rule.toleranceMil,
          },
        });
      }
    }
  }

  const removedNets = new Set(diff.nets.removed);
  const modifiedNets = new Map(diff.nets.modified.map((n) => [n.net, n]));

  for (const net of lockConfig.protectedNets) {
    if (removedNets.has(net)) {
      violations.push({
        code: 'PROTECTED_NET_REMOVED',
        target: net,
        message: `Protected net "${net}" was removed.`,
      });
      continue;
    }
    const mod = modifiedNets.get(net);
    if (mod) {
      violations.push({
        code: 'PROTECTED_NET_MODIFIED',
        target: net,
        message: `Protected net "${net}" topology changed (+${mod.addedPins.length} / -${mod.removedPins.length} pins).`,
        details: {
          addedPins: mod.addedPins,
          removedPins: mod.removedPins,
        },
      });
    }
  }

  return {
    passed: violations.length === 0,
    checkedLocks: {
      boardOutline: lockConfig.boardOutlineLocked,
      componentCount: lockConfig.components.length,
      protectedNetCount: lockConfig.protectedNets.length,
    },
    violations,
  };
}
