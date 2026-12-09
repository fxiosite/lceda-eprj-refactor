#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseModelsYaml, runBenchmark, type ModelSpec } from './index.ts';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');

function getFlag(args: string[], name: string): string | undefined {
  const idx = args.indexOf(`--${name}`);
  return idx !== -1 && args[idx + 1] && !args[idx + 1].startsWith('--') ? args[idx + 1] : undefined;
}

const args = process.argv.slice(2);
const modelsPath = resolve(getFlag(args, 'models') ?? join(REPO_ROOT, 'packages/bench/models.example.yaml'));
const projectDir = resolve(getFlag(args, 'project') ?? join(REPO_ROOT, 'cases/T1-breath555/project'));
const lockPath = resolve(getFlag(args, 'lock') ?? join(REPO_ROOT, 'cases/T1-breath555/refactor-lock.yaml'));
const outDir = getFlag(args, 'out') ? resolve(getFlag(args, 'out')!) : undefined;
const reportPath = getFlag(args, 'report') ? resolve(getFlag(args, 'report')!) : undefined;
const includeMock = args.includes('--include-mock');

const models: ModelSpec[] = parseModelsYaml(readFileSync(modelsPath, 'utf8'));
if (includeMock) {
  models.unshift({
    id: 'local-mock-verifier',
    vendor: 'LocalMock',
    model: 'eprj-refactor-mock-v1',
    protocol: 'mock',
  });
}

const summary = await runBenchmark({ models, projectDir, lockPath, outDir, reportPath });
process.stdout.write(`${summary.markdown}\n`);
process.exit(summary.modelsExecuted > 0 && summary.modelsPassed === summary.modelsExecuted ? 0 : 0);
