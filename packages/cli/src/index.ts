import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createSnapshot,
  diffCircuitGraphs,
  hashDirectory,
  loadEprj3Project,
  restoreSnapshot,
} from '../../eprj3-parser/src/index.ts';
import {
  generateEcoReport,
  loadRefactorLockFile,
  precheckRefactorPlan,
  validateRefactorPlanSchema,
  verifyConstraintLocks,
} from '../../refactor-core/src/index.ts';
import {
  auditCopper,
  sanitizeKicad5Project,
} from '../../kicad5-migrator/src/index.ts';

export interface CliRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

interface ParsedArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

function parseArgv(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  let command = '';

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      flags.help = true;
      continue;
    }
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
      continue;
    }
    if (!command) {
      command = token;
    } else {
      positionals.push(token);
    }
  }
  return { command, positionals, flags };
}

const HELP_TEXT = `EprjRefactor CLI (eprj-refactor)
Usage:
  eprj-refactor inspect <projectDir> [--json]
  eprj-refactor diff <beforeDir> <afterDir> [--json]
  eprj-refactor verify <beforeDir> <afterDir> --lock <lock.yaml> [--eco-id <id>] [--intent <text>] [--eco-md <file>] [--eco-json <file>] [--json]
  eprj-refactor precheck <projectDir> --plan <plan.json> --lock <lock.yaml> [--json]
  eprj-refactor snapshot <projectDir> <snapshotDir> [--json]
  eprj-refactor rollback <snapshotDir> <targetDir> [--expected-hash <sha256>] [--json]
  eprj-refactor kicad-sanitize <sourceDir> <outDir> [--json]
  eprj-refactor kicad-audit <kicadPcbFile> <epcb2File> [--json]
`;

function getStringFlag(flags: Record<string, string | boolean>, name: string): string | undefined {
  const v = flags[name];
  return typeof v === 'string' ? v : undefined;
}

function computeOutlineMm(outlines: Array<{ path: unknown[] }>): { widthMm: number; heightMm: number } | null {
  if (!outlines.length) return null;
  const first = outlines[0].path;
  if (first[0] === 'R' && typeof first[3] === 'number' && typeof first[4] === 'number') {
    return {
      widthMm: Number((Math.abs(first[3]) * 0.0254).toFixed(2)),
      heightMm: Number((Math.abs(first[4]) * 0.0254).toFixed(2)),
    };
  }
  const xs: number[] = [];
  const ys: number[] = [];
  for (const o of outlines) {
    const nums = o.path.filter((v): v is number => typeof v === 'number');
    for (let i = 0; i + 1 < nums.length; i += 2) {
      xs.push(nums[i]);
      ys.push(nums[i + 1]);
    }
  }
  if (!xs.length) return null;
  return {
    widthMm: Number(((Math.max(...xs) - Math.min(...xs)) * 0.0254).toFixed(2)),
    heightMm: Number(((Math.max(...ys) - Math.min(...ys)) * 0.0254).toFixed(2)),
  };
}

export function runCli(argv: string[]): CliRunResult {
  const { command, positionals, flags } = parseArgv(argv);
  const asJson = Boolean(flags.json);

  if (!command || flags.help || command === 'help') {
    return { exitCode: 0, stdout: HELP_TEXT, stderr: '' };
  }

  try {
    switch (command) {
      case 'inspect': {
        const dir = positionals[0];
        if (!dir) return { exitCode: 2, stdout: '', stderr: 'Missing <projectDir>\n' };
        const absDir = resolve(dir);
        const graph = loadEprj3Project(absDir);
        const hash = hashDirectory(absDir);
        const summary = {
          projectName: graph.projectName,
          projectDir: absDir,
          sha256: hash.rootHash,
          schematicsCount: graph.schematics.length,
          pcbsCount: graph.pcbs.length,
          bomComponentCount: graph.bomComponents.length,
          pcbComponentCount: graph.pcbComponents.length,
          pcbNetCount: Object.keys(graph.pcbNets).length,
          boardOutlineMm: computeOutlineMm(graph.boardOutlines),
        };
        const stdout = asJson
          ? `${JSON.stringify(summary, null, 2)}\n`
          : [
              `Project: ${summary.projectName}`,
              `SHA-256: ${summary.sha256}`,
              `BOM Components: ${summary.bomComponentCount} | PCB Footprints: ${summary.pcbComponentCount} | PCB Nets: ${summary.pcbNetCount}`,
              summary.boardOutlineMm
                ? `Board Outline: ${summary.boardOutlineMm.widthMm} x ${summary.boardOutlineMm.heightMm} mm`
                : 'Board Outline: none',
            ].join('\n') + '\n';
        return { exitCode: 0, stdout, stderr: '' };
      }

      case 'diff': {
        const [beforeDir, afterDir] = positionals;
        if (!beforeDir || !afterDir) {
          return { exitCode: 2, stdout: '', stderr: 'Usage: eprj-refactor diff <beforeDir> <afterDir>\n' };
        }
        const beforeGraph = loadEprj3Project(resolve(beforeDir));
        const afterGraph = loadEprj3Project(resolve(afterDir));
        const diff = diffCircuitGraphs(beforeGraph, afterGraph);
        const stdout = asJson
          ? `${JSON.stringify(diff, null, 2)}\n`
          : [
              `Project: ${diff.projectName}`,
              `BOM: +${diff.bom.added.length} / -${diff.bom.removed.length} / ~${diff.bom.modified.length}`,
              `PCB: moved=${diff.pcb.moved.length}, outlineChanged=${diff.pcb.boardOutlineChanged}`,
              `Nets: +${diff.nets.added.length} / -${diff.nets.removed.length} / ~${diff.nets.modified.length}`,
            ].join('\n') + '\n';
        return { exitCode: 0, stdout, stderr: '' };
      }

      case 'verify': {
        const [beforeDir, afterDir] = positionals;
        const lockPath = getStringFlag(flags, 'lock');
        if (!beforeDir || !afterDir || !lockPath) {
          return {
            exitCode: 2,
            stdout: '',
            stderr: 'Usage: eprj-refactor verify <beforeDir> <afterDir> --lock <lock.yaml>\n',
          };
        }
        const absBefore = resolve(beforeDir);
        const absAfter = resolve(afterDir);
        const beforeGraph = loadEprj3Project(absBefore);
        const afterGraph = loadEprj3Project(absAfter);
        const beforeSha256 = hashDirectory(absBefore).rootHash;
        const afterSha256 = hashDirectory(absAfter).rootHash;
        const lockConfig = loadRefactorLockFile(resolve(lockPath));
        const diff = diffCircuitGraphs(beforeGraph, afterGraph);
        const guard = verifyConstraintLocks(diff, lockConfig);

        const ercFlag = getStringFlag(flags, 'erc-errors');
        const drcFlag = getStringFlag(flags, 'drc-errors');
        const protectedNetViolation = guard.violations.some(
          (v) => v.code === 'PROTECTED_NET_REMOVED' || v.code === 'PROTECTED_NET_MODIFIED',
        );
        const eco = generateEcoReport({
          ecoId: getStringFlag(flags, 'eco-id') ?? `ECO-${Date.now()}`,
          timestampIso: new Date().toISOString(),
          intent: getStringFlag(flags, 'intent') ?? 'CLI verification',
          beforeSha256,
          afterSha256,
          rolledBack: false,
          diff,
          guard,
          gates: {
            ercErrors: ercFlag !== undefined ? Number(ercFlag) : null,
            drcErrors: drcFlag !== undefined ? Number(drcFlag) : null,
            netlistConserved: !protectedNetViolation,
          },
        });

        const ecoMdPath = getStringFlag(flags, 'eco-md');
        const ecoJsonPath = getStringFlag(flags, 'eco-json');
        if (ecoMdPath) writeFileSync(resolve(ecoMdPath), eco.markdown, 'utf8');
        if (ecoJsonPath) writeFileSync(resolve(ecoJsonPath), JSON.stringify(eco.json, null, 2), 'utf8');

        const stdout = asJson
          ? `${JSON.stringify({ passed: guard.passed, guard, eco: eco.json }, null, 2)}\n`
          : [
              `Verify Status: ${guard.passed ? 'PASSED' : 'FAILED'}`,
              `Constraint Violations: ${guard.violations.length}`,
              ...guard.violations.map((v) => `  - [${v.code}] ${v.target}: ${v.message}`),
            ].join('\n') + '\n';
        return { exitCode: guard.passed ? 0 : 1, stdout, stderr: '' };
      }

      case 'precheck': {
        const dir = positionals[0];
        const planPath = getStringFlag(flags, 'plan');
        const lockPath = getStringFlag(flags, 'lock');
        if (!dir || !planPath || !lockPath) {
          return {
            exitCode: 2,
            stdout: '',
            stderr: 'Usage: eprj-refactor precheck <projectDir> --plan <plan.json> --lock <lock.yaml>\n',
          };
        }
        const rawPlan = JSON.parse(readFileSync(resolve(planPath), 'utf8'));
        const schemaRes = validateRefactorPlanSchema(rawPlan);
        if (!schemaRes.ok || !schemaRes.plan) {
          const out = asJson
            ? `${JSON.stringify({ passed: false, schemaErrors: schemaRes.errors }, null, 2)}\n`
            : `Schema validation failed:\n${schemaRes.errors.map((e) => `  - ${e}`).join('\n')}\n`;
          return { exitCode: 1, stdout: out, stderr: '' };
        }
        const graph = loadEprj3Project(resolve(dir));
        const lock = loadRefactorLockFile(resolve(lockPath));
        const precheck = precheckRefactorPlan(schemaRes.plan, graph, lock);
        const stdout = asJson
          ? `${JSON.stringify(precheck, null, 2)}\n`
          : [
              `Pre-check: ${precheck.passed ? 'PASSED' : 'REJECTED'}`,
              ...precheck.issues.map((i) => `  - [${i.code}] ${i.target}: ${i.message}`),
            ].join('\n') + '\n';
        return { exitCode: precheck.passed ? 0 : 1, stdout, stderr: '' };
      }

      case 'snapshot': {
        const [projectDir, snapshotDir] = positionals;
        if (!projectDir || !snapshotDir) {
          return { exitCode: 2, stdout: '', stderr: 'Usage: eprj-refactor snapshot <projectDir> <snapshotDir>\n' };
        }
        const manifest = createSnapshot(resolve(projectDir), resolve(snapshotDir));
        const stdout = asJson
          ? `${JSON.stringify(manifest, null, 2)}\n`
          : `Snapshot created: ${resolve(snapshotDir)}\nSHA-256: ${manifest.rootHash}\n`;
        return { exitCode: 0, stdout, stderr: '' };
      }

      case 'rollback': {
        const [snapshotDir, targetDir] = positionals;
        if (!snapshotDir || !targetDir) {
          return {
            exitCode: 2,
            stdout: '',
            stderr: 'Usage: eprj-refactor rollback <snapshotDir> <targetDir> [--expected-hash <sha256>]\n',
          };
        }
        const expected = getStringFlag(flags, 'expected-hash');
        const res = restoreSnapshot(resolve(snapshotDir), resolve(targetDir), expected);
        const stdout = asJson
          ? `${JSON.stringify(res, null, 2)}\n`
          : `Rollback completed: ${resolve(targetDir)}\nSHA-256: ${res.rootHash}\n`;
        return { exitCode: 0, stdout, stderr: '' };
      }

      case 'kicad-sanitize': {
        const [sourceDir, outDir] = positionals;
        if (!sourceDir || !outDir) {
          return { exitCode: 2, stdout: '', stderr: 'Usage: eprj-refactor kicad-sanitize <sourceDir> <outDir>\n' };
        }
        const res = sanitizeKicad5Project(resolve(sourceDir), resolve(outDir));
        const stdout = asJson
          ? `${JSON.stringify(res, null, 2)}\n`
          : `Sanitized KiCad 5 project -> ${resolve(outDir)}\nLibraries: ${Object.keys(res.libraries).join(', ')}\nMissing: ${res.missingSymbols.length}, Unresolved: ${res.unresolvedSymbols.length}\n`;
        return { exitCode: res.missingSymbols.length === 0 ? 0 : 1, stdout, stderr: '' };
      }

      case 'kicad-audit': {
        const [kicadPcbFile, epcb2File] = positionals;
        if (!kicadPcbFile || !epcb2File) {
          return { exitCode: 2, stdout: '', stderr: 'Usage: eprj-refactor kicad-audit <kicadPcbFile> <epcb2File>\n' };
        }
        const res = auditCopper(resolve(kicadPcbFile), resolve(epcb2File));
        const ok = res.missingSegments.length === 0 && res.missingVias.length === 0;
        const stdout = asJson
          ? `${JSON.stringify(res, null, 2)}\n`
          : `Copper Audit: missingSegments=${res.missingSegments.length}, extraSegments=${res.extraSegments.length}, missingVias=${res.missingVias.length}, widthMismatches=${res.widthMismatches.length}\n`;
        return { exitCode: ok ? 0 : 1, stdout, stderr: '' };
      }

      default:
        return { exitCode: 2, stdout: '', stderr: `Unknown command: ${command}\n\n${HELP_TEXT}` };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { exitCode: 1, stdout: '', stderr: `Error: ${msg}\n` };
  }
}
