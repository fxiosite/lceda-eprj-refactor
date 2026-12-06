import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

export interface SanitizedLibrary {
  name: string;
  symbols: string[];
}

export interface SanitizeResult {
  outDir: string;
  libraries: SanitizedLibrary[];
  referencedSymbols: string[];
  missingSymbols: string[];
  unresolvedSymbols: string[];
}

interface CacheSymbol {
  fullName: string;
  block: string;
}

interface SymbolRef {
  lib: string;
  symbol: string;
}

const CACHE_BLOCK_RE = /^DEF\s+(\S+)[^\n]*\n[\s\S]*?^ENDDEF[^\n]*$/gm;
const SCH_SYMBOL_RE = /^\s*L\s+(\S+)\s+\S+/gm;

function readSchRefs(schFiles: string[]): SymbolRef[] {
  const seen = new Set<string>();
  const refs: SymbolRef[] = [];
  for (const file of schFiles) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(SCH_SYMBOL_RE)) {
      const qualified = match[1];
      const sep = qualified.indexOf(':');
      if (sep <= 0 || sep === qualified.length - 1) continue;
      const lib = qualified.slice(0, sep);
      const symbol = qualified.slice(sep + 1);
      const key = `${lib}:${symbol}`;
      if (seen.has(key)) continue;
      seen.add(key);
      refs.push({ lib, symbol });
    }
  }
  return refs;
}

function parseCacheSymbols(cacheText: string): CacheSymbol[] {
  const symbols: CacheSymbol[] = [];
  for (const match of cacheText.matchAll(CACHE_BLOCK_RE)) {
    symbols.push({ fullName: match[1], block: match[0] });
  }
  return symbols;
}

/**
 * KiCad 5 cache libraries flatten `<lib>:<symbol>` into `<lib>_<symbol>`.
 * Resolve the split using the references actually used by the schematic,
 * then fall back to the first underscore and report the ambiguity.
 */
function resolveSymbol(
  fullName: string,
  refs: SymbolRef[],
): { lib: string; symbol: string; resolved: boolean } {
  const exact = refs.find((r) => `${r.lib}_${r.symbol}` === fullName);
  if (exact) return { lib: exact.lib, symbol: exact.symbol, resolved: true };

  const libs = [...new Set(refs.map((r) => r.lib))];
  const prefixed = libs.filter((lib) => fullName.startsWith(`${lib}_`));
  if (prefixed.length === 1) {
    return { lib: prefixed[0], symbol: fullName.slice(prefixed[0].length + 1), resolved: true };
  }

  const idx = fullName.indexOf('_');
  if (idx > 0) {
    return { lib: fullName.slice(0, idx), symbol: fullName.slice(idx + 1), resolved: false };
  }
  return { lib: 'migrated', symbol: fullName, resolved: false };
}

function renameDef(block: string, fullName: string, symbolName: string): string {
  const escaped = fullName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return block.replace(new RegExp(`^DEF\\s+${escaped}`, 'm'), `DEF ${symbolName}`);
}

function patchProjectLibs(proText: string, libNames: string[]): string {
  const section =
    '[eeschema/libraries]\n' +
    libNames.map((name, index) => `LibName${index + 1}=${name}`).join('\n') +
    '\n';
  if (proText.includes('[eeschema/libraries]')) {
    return proText.replace(/\[eeschema\/libraries\][\s\S]*?(?=\n\[|$)/, section.trimEnd());
  }
  return `${proText.trimEnd()}\n\n${section}`;
}

export function sanitizeKicad5Project(sourceDir: string, outDir: string): SanitizeResult {
  const entries = readdirSync(sourceDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);

  const cacheFiles = entries.filter((name) => name.endsWith('-cache.lib'));
  const proFiles = entries.filter((name) => name.endsWith('.pro'));
  const schFiles = entries.filter((name) => name.endsWith('.sch'));
  const pcbFiles = entries.filter((name) => name.endsWith('.kicad_pcb'));

  if (cacheFiles.length === 0) {
    throw new Error(`No *-cache.lib found in ${sourceDir}`);
  }
  if (schFiles.length === 0) {
    throw new Error(`No .sch found in ${sourceDir}`);
  }

  mkdirSync(outDir, { recursive: true });
  const copyList = [...proFiles, ...schFiles, ...pcbFiles, ...cacheFiles];
  for (const name of copyList) {
    copyFileSync(join(sourceDir, name), join(outDir, name));
  }

  const refs = readSchRefs(schFiles.map((name) => join(sourceDir, name)));
  const referencedKeys = new Set(refs.map((r) => `${r.lib}_${r.symbol}`));

  const cacheSymbols: CacheSymbol[] = [];
  for (const cacheFile of cacheFiles) {
    cacheSymbols.push(...parseCacheSymbols(readFileSync(join(sourceDir, cacheFile), 'utf8')));
  }

  const byLib = new Map<string, { symbols: string[]; blocks: string[] }>();
  const unresolvedSymbols: string[] = [];
  for (const { fullName, block } of cacheSymbols) {
    const { lib, symbol, resolved } = resolveSymbol(fullName, refs);
    if (!resolved) unresolvedSymbols.push(fullName);
    const bucket = byLib.get(lib) ?? { symbols: [], blocks: [] };
    bucket.symbols.push(symbol);
    bucket.blocks.push(`#\n# ${fullName}\n#\n${renameDef(block, fullName, symbol)}`);
    byLib.set(lib, bucket);
  }

  const libraries: SanitizedLibrary[] = [];
  for (const [lib, { symbols, blocks }] of byLib) {
    const content = `EESchema-LIBRARY Version 2.4\n#encoding utf-8\n${blocks.join('\n')}\n#End Library\n`;
    writeFileSync(join(outDir, `${lib}.lib`), content, 'utf8');
    libraries.push({ name: lib, symbols });
  }

  const table = ['(sym_lib_table'];
  for (const lib of libraries) {
    table.push(
      `  (lib (name ${lib.name})(type Legacy)(uri \${KIPRJMOD}/${lib.name}.lib)(options "")(descr ""))`,
    );
  }
  table.push(')');
  writeFileSync(join(outDir, 'sym-lib-table'), `${table.join('\n')}\n`, 'utf8');

  for (const proFile of proFiles) {
    const proPath = join(outDir, proFile);
    const patched = patchProjectLibs(readFileSync(proPath, 'utf8'), libraries.map((l) => l.name));
    writeFileSync(proPath, patched, 'utf8');
  }

  const missingSymbols = refs
    .filter((r) => !cacheSymbols.some((s) => s.fullName === `${r.lib}_${r.symbol}`))
    .map((r) => `${r.lib}:${r.symbol}`);

  return {
    outDir,
    libraries,
    referencedSymbols: [...referencedKeys].map((key) => {
      const ref = refs.find((r) => `${r.lib}_${r.symbol}` === key);
      return ref ? `${ref.lib}:${ref.symbol}` : key;
    }),
    missingSymbols,
    unresolvedSymbols,
  };
}

export function hasKicad5CacheLib(sourceDir: string): boolean {
  if (!existsSync(sourceDir)) return false;
  return readdirSync(sourceDir).some((name) => name.endsWith('-cache.lib'));
}

export function sanitizedProjectName(sourceDir: string): string {
  const pro = readdirSync(sourceDir).find((name) => name.endsWith('.pro'));
  return pro ? basename(pro, '.pro') : basename(sourceDir);
}
