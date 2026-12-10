import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SESSION = process.argv[2] || 'ee578177-6a51-4ea9-8b63-bb0f2250552a';
const BASE = '/Volumes/m2d1/ai/ai-docs/jlc-knowledge/lceda-eprj-refactor/cases/T3-image-pcb';
const OUT = join(BASE, 'out');
const CODE = join(BASE, 'scripts', 'export_artifacts.js');
mkdirSync(OUT, { recursive: true });

const targets = [
  { kind: 'sch_png', file: 'dc_pwm_555_sch.png' },
  { kind: 'pcb_pdf', file: 'dc_pwm_555_pcb.pdf' },
  { kind: 'gerber',  file: 'dc_pwm_555_gerber.zip' },
  { kind: 'bom',     file: 'dc_pwm_555_bom.xlsx' },
];

for (const t of targets) {
  const raw = execFileSync(
    'lceda-pro',
    ['invoke', '--session', SESSION, '--args', JSON.stringify({ kind: t.kind }), '--code-file', CODE, '--timeout', '60000'],
    { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 }
  );
  const res = JSON.parse(raw);
  if (!res.ok) throw new Error(`${t.kind} failed: ${JSON.stringify(res.error)}`);
  const outPath = join(OUT, t.file);
  writeFileSync(outPath, Buffer.from(res.value.b64, 'base64'));
  console.log(`${t.kind} -> ${outPath} (${res.value.size} bytes)`);
}
