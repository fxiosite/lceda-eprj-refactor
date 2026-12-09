import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadEprj3Project } from '../../eprj3-parser/src/index.ts';
import { loadRefactorLockFile } from '../../refactor-core/src/index.ts';
import { buildBenchSystemPrompt, getDefaultBenchmarkCases, type BenchmarkCase } from './cases.ts';
import { callModel, isModelConfigured, type ModelSpec } from './providers.ts';

export interface CaseRunRecord {
  caseId: string;
  passed: boolean;
  details: string;
  latencyMs: number;
  promptTokens: number | null;
  completionTokens: number | null;
  rawText?: string;
  error?: string;
}

export interface ModelBenchResult {
  modelId: string;
  vendor: string;
  model: string;
  protocol: string;
  status: 'PASSED' | 'FAILED' | 'SKIPPED';
  skipReason?: string;
  passedCases: number;
  totalCases: number;
  avgLatencyMs: number;
  totalTokens: number | null;
  cases: CaseRunRecord[];
}

export interface BenchmarkRunSummary {
  timestampIso: string;
  projectName: string;
  totalModelsConfigured: number;
  modelsExecuted: number;
  modelsPassed: number;
  results: ModelBenchResult[];
  markdown: string;
}

export async function runBenchmark(options: {
  models: ModelSpec[];
  projectDir: string;
  lockPath: string;
  cases?: BenchmarkCase[];
  outDir?: string;
  reportPath?: string;
}): Promise<BenchmarkRunSummary> {
  const timestampIso = new Date().toISOString();
  const graph = loadEprj3Project(options.projectDir);
  const lock = loadRefactorLockFile(options.lockPath);
  const cases = options.cases ?? getDefaultBenchmarkCases();
  const systemPrompt = buildBenchSystemPrompt(graph, lock);

  if (options.outDir) {
    mkdirSync(options.outDir, { recursive: true });
  }

  const results: ModelBenchResult[] = [];

  for (const spec of options.models) {
    const check = isModelConfigured(spec);
    if (!check.ready) {
      results.push({
        modelId: spec.id,
        vendor: spec.vendor,
        model: spec.model,
        protocol: spec.protocol,
        status: 'SKIPPED',
        skipReason: check.reason,
        passedCases: 0,
        totalCases: cases.length,
        avgLatencyMs: 0,
        totalTokens: null,
        cases: [],
      });
      continue;
    }

    const caseRecords: CaseRunRecord[] = [];
    for (const c of cases) {
      try {
        const resp = await callModel(spec, systemPrompt, c.userPrompt, c.id);
        const evalRes = c.evaluate(resp.parsedJson, graph, lock);
        caseRecords.push({
          caseId: c.id,
          passed: evalRes.passed,
          details: evalRes.details,
          latencyMs: resp.latencyMs,
          promptTokens: resp.promptTokens,
          completionTokens: resp.completionTokens,
          rawText: resp.rawText,
        });
      } catch (err) {
        caseRecords.push({
          caseId: c.id,
          passed: false,
          details: 'API/runtime error',
          latencyMs: 0,
          promptTokens: null,
          completionTokens: null,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const passedCases = caseRecords.filter((r) => r.passed).length;
    const avgLatencyMs = Math.round(
      caseRecords.reduce((acc, r) => acc + r.latencyMs, 0) / Math.max(caseRecords.length, 1),
    );
    const hasTokens = caseRecords.some((r) => r.promptTokens !== null || r.completionTokens !== null);
    const totalTokens = hasTokens
      ? caseRecords.reduce((acc, r) => acc + (r.promptTokens ?? 0) + (r.completionTokens ?? 0), 0)
      : null;

    const modelRes: ModelBenchResult = {
      modelId: spec.id,
      vendor: spec.vendor,
      model: spec.model,
      protocol: spec.protocol,
      status: passedCases === cases.length ? 'PASSED' : 'FAILED',
      passedCases,
      totalCases: cases.length,
      avgLatencyMs,
      totalTokens,
      cases: caseRecords,
    };
    results.push(modelRes);

    if (options.outDir) {
      const safeName = spec.id.replace(/[^a-zA-Z0-9._-]/g, '_');
      writeFileSync(join(options.outDir, `${safeName}.json`), JSON.stringify(modelRes, null, 2), 'utf8');
    }
  }

  const executed = results.filter((r) => r.status !== 'SKIPPED');
  const passed = executed.filter((r) => r.status === 'PASSED');

  const md: string[] = [];
  md.push('# EprjRefactor 多厂商模型兼容性评测报告（BENCHMARK）');
  md.push('');
  md.push(`- **评测时间**：${timestampIso}`);
  md.push(`- **基准工程**：\`${graph.projectName}\`（${graph.bomComponents.length} BOM 器件 / ${Object.keys(graph.pcbNets).length} PCB 网络）`);
  md.push(`- **测试集**：${cases.map((c) => `\`${c.id}\``).join('、')}`);
  md.push(`- **实测统计**：配置 ${results.length} 个模型，已执行 ${executed.length} 个，全用例通过 **${passed.length}/${executed.length}**`);
  md.push('');
  md.push('| 厂商 | 模型名称 | 协议 | 通过率 | 平均耗时 | 总 Tokens | 状态 |');
  md.push('| :--- | :--- | :---: | :---: | :---: | :---: | :---: |');
  for (const r of results) {
    const rate = r.status === 'SKIPPED' ? '—' : `${r.passedCases}/${r.totalCases}`;
    const lat = r.status === 'SKIPPED' ? '—' : `${r.avgLatencyMs} ms`;
    const tok = r.totalTokens === null ? '—' : String(r.totalTokens);
    const icon = r.status === 'PASSED' ? '✅ PASSED' : r.status === 'FAILED' ? '❌ FAILED' : `⏭️ SKIPPED (${r.skipReason ?? ''})`;
    md.push(`| ${r.vendor} | \`${r.model}\` | \`${r.protocol}\` | ${rate} | ${lat} | ${tok} | ${icon} |`);
  }
  md.push('');

  const markdown = md.join('\n');
  if (options.reportPath) {
    writeFileSync(options.reportPath, markdown, 'utf8');
  }

  return {
    timestampIso,
    projectName: graph.projectName,
    totalModelsConfigured: results.length,
    modelsExecuted: executed.length,
    modelsPassed: passed.length,
    results,
    markdown,
  };
}
