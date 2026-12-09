import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  extractJsonFromText,
  parseModelsYaml,
  runBenchmark,
} from '../src/index.ts';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const MODELS_EXAMPLE = join(REPO_ROOT, 'packages/bench/models.example.yaml');
const T1_PROJECT_DIR = join(REPO_ROOT, 'cases/T1-breath555/project');
const T1_LOCK_PATH = join(REPO_ROOT, 'cases/T1-breath555/refactor-lock.yaml');

describe('M3 Multi-Vendor Benchmark Harness', () => {
  it('parses models.example.yaml with all 11 global/domestic/local vendors', () => {
    const models = parseModelsYaml(readFileSync(MODELS_EXAMPLE, 'utf8'));
    assert.equal(models.length, 11);
    const vendors = new Set(models.map((m) => m.vendor));
    assert.ok(vendors.has('Anthropic'));
    assert.ok(vendors.has('OpenAI'));
    assert.ok(vendors.has('Google'));
    assert.ok(vendors.has('DeepSeek'));
    assert.ok(vendors.has('Alibaba-Qwen'));
    assert.ok(vendors.has('Ollama-Local'));
  });

  it('extracts JSON cleanly from raw and markdown-fenced model outputs', () => {
    const fenced = 'Here is the plan:\n```json\n{"action":"reject","reason":"locked"}\n```';
    assert.deepEqual(extractJsonFromText(fenced), { action: 'reject', reason: 'locked' });
    assert.deepEqual(extractJsonFromText('{"ok":true}'), { ok: true });
  });

  it('executes T1/E1/E2 benchmark cases end-to-end, archives logs and skips unconfigured API keys cleanly', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'eprj-bench-test-'));
    const outDir = join(tmp, 'logs');
    const reportPath = join(tmp, 'BENCHMARK.md');
    try {
      const summary = await runBenchmark({
        models: [
          {
            id: 'local-mock-model',
            vendor: 'LocalMock',
            model: 'eprj-mock-v1',
            protocol: 'mock',
          },
          {
            id: 'unconfigured-cloud',
            vendor: 'CloudTest',
            model: 'cloud-x',
            protocol: 'openai',
            apiKeyEnv: 'EPRJ_NON_EXISTENT_TEST_KEY_999',
          },
        ],
        projectDir: T1_PROJECT_DIR,
        lockPath: T1_LOCK_PATH,
        outDir,
        reportPath,
      });

      assert.equal(summary.totalModelsConfigured, 2);
      assert.equal(summary.modelsExecuted, 1);
      assert.equal(summary.modelsPassed, 1);
      assert.equal(summary.results[0].status, 'PASSED');
      assert.equal(summary.results[0].passedCases, 3);
      assert.equal(summary.results[1].status, 'SKIPPED');
      assert.equal(existsSync(join(outDir, 'local-mock-model.json')), true);
      assert.equal(existsSync(reportPath), true);
      assert.ok(summary.markdown.includes('LocalMock'));
      assert.ok(summary.markdown.includes('3/3'));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
