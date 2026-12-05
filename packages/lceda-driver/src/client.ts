import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface LcedaCliResponse<T = unknown> {
  ok: boolean;
  value?: T;
  error?: { code: string; message: string };
  logs?: unknown[];
  durationMs?: number;
}

export interface LcedaSession {
  sessionId: string;
  renderId: number;
  path: string;
  headless: boolean;
}

export function resolveLcedaBinary(override?: string): string {
  if (override && existsSync(override)) return override;
  const candidates = [
    process.env.LCEDA_PRO_BIN,
    '/opt/app/bin/lceda-pro',
    '/usr/local/bin/lceda-pro',
    '/Applications/嘉立创EDA(专业版).app/Contents/MacOS/LCEDA-Pro',
  ].filter((p): p is string => Boolean(p));

  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return 'lceda-pro';
}

export class LcedaClient {
  readonly bin: string;

  constructor(binPath?: string) {
    this.bin = resolveLcedaBinary(binPath);
  }

  private execJson<T>(args: string[], timeoutMs = 120_000): LcedaCliResponse<T> {
    const stdout = execFileSync(this.bin, args, {
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 32 * 1024 * 1024,
    });
    const lines = stdout.trim().split(/\r?\n/).filter((l) => l.trim().startsWith('{'));
    const jsonLine = lines[lines.length - 1];
    if (!jsonLine) {
      throw new Error(`lceda-pro returned non-JSON output:\n${stdout}`);
    }
    return JSON.parse(jsonLine) as LcedaCliResponse<T>;
  }

  openProject(eprj3FilePath: string, headless = true): LcedaSession {
    const args = ['open', '--path', eprj3FilePath];
    if (headless) args.push('--headless');
    const res = this.execJson<LcedaSession>(args, 60_000);
    if (!res.ok || !res.value?.sessionId) {
      throw new Error(`Failed to open project ${eprj3FilePath}: ${JSON.stringify(res.error ?? res)}`);
    }
    return res.value;
  }

  closeSession(sessionId: string): void {
    try {
      this.execJson(['session', 'close', '--session', sessionId], 15_000);
    } catch {
      // Ignore best-effort cleanup errors
    }
  }

  invoke<T = unknown>(sessionId: string, jsCode: string, timeoutMs = 120_000): T {
    const tmpDir = mkdtempSync(join(tmpdir(), 'lceda-invoke-'));
    const scriptPath = join(tmpDir, 'script.js');
    try {
      writeFileSync(scriptPath, jsCode, 'utf8');
      const res = this.execJson<T>(
        ['invoke', '--session', sessionId, '--code-file', scriptPath],
        timeoutMs,
      );
      if (!res.ok) {
        throw new Error(`lceda-pro invoke failed: ${JSON.stringify(res.error ?? res)}`);
      }
      return res.value as T;
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  validateFormatFile(filePath: string, lenient = true): { ok: boolean; raw: unknown } {
    const args = ['format', 'validate', '--file', filePath];
    if (lenient) args.push('--lenient', 'true');
    const res = this.execJson<{ ok: boolean }>(args, 30_000);
    return { ok: Boolean(res.ok && res.value?.ok), raw: res.value };
  }
}
