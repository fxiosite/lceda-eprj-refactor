import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sanitizeKicad5Project } from '../src/index.ts';

const CACHE_LIB = `EESchema-LIBRARY Version 2.4
#encoding utf-8
#
# MyLib_A-B
#
DEF MyLib_A-B R 0 40 Y Y 1 F N
F0 "R" 80 0 50 H V C CNN
F1 "MyLib_A-B" 0 0 50 H V C CNN
DRAW
X ~ 1 0 100 0 D 40 40 1 1 P
X ~ 2 0 -100 0 U 40 40 1 1 P
ENDDEF
#
# MyLib_C(M)
#
DEF MyLib_C(M) C 0 10 N Y 1 F N
F0 "C" 25 100 50 H V L CNN
F1 "MyLib_C(M)" 25 -100 50 H V L CNN
DRAW
X ~ 1 0 150 110 D 40 40 1 1 P
X ~ 2 0 -150 110 U 40 40 1 1 P
ENDDEF
#
# power_GND
#
DEF power_GND #PWR 0 0 Y Y 1 F P
F0 "#PWR" 0 -250 50 H I C CNN
F1 "power_GND" 0 -150 50 H V C CNN
DRAW
P 6 0 1 0 0 0 0 -50 50 -50 50 -100 -50 -100 -50 -50 0 0 N
ENDDEF
#
# Mystery_Thing
#
DEF Mystery_Thing X 0 0 Y Y 1 F N
F0 "X" 0 0 50 H V C CNN
F1 "Mystery_Thing" 0 0 50 H V C CNN
ENDDEF
`;

const DEMO_PRO = `update=2026-12-05
[general]
version=1
[eeschema/libraries]
LibName1=old-lib
LibName2=D:/software/KICAD/LibCool.lib
[pcbnew]
version=1
`;

const DEMO_SCH = `EESchema Schematic File Version 4
LIBS:demo-cache
L MyLib:A-B R1
U 1 1 5A000001
P 1000 1000
F 0 "R1" V 1080 1000 50  0000 C CNN
F 1 "10k" V 1000 1000 50  0000 C CNN
L MyLib:C(M) C1
U 1 1 5A000002
P 1200 1000
F 0 "C1" V 1280 1000 50  0000 C CNN
F 1 "1uF" V 1200 1000 50  0000 C CNN
L power:GND #PWR01
U 1 1 5A000003
P 1400 1200
F 0 "#PWR01" H 1400 1050 50  0001 C CNN
F 1 "GND" H 1405 1127 50  0000 C CNN
L Unlisted:X U9
U 1 1 5A000004
P 1600 1000
`;

function buildSource(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kicad5-sanitize-'));
  writeFileSync(join(dir, 'demo.pro'), DEMO_PRO, 'utf8');
  writeFileSync(join(dir, 'demo.sch'), DEMO_SCH, 'utf8');
  writeFileSync(join(dir, 'demo.kicad_pcb'), '(kicad_pcb (version 20171130) (host pcbnew))\n', 'utf8');
  writeFileSync(join(dir, 'demo-cache.lib'), CACHE_LIB, 'utf8');
  return dir;
}

describe('KiCad 5 cache-library sanitizer', () => {
  it('splits prefixed cache symbols per library, rewrites DEF names and generates relative sym-lib-table', () => {
    const source = buildSource();
    const out = join(source, 'out');
    try {
      const result = sanitizeKicad5Project(source, out);
      assert.deepEqual(
        result.libraries.map((lib) => [lib.name, lib.symbols.length]).sort(),
        [
          ['MyLib', 2],
          ['Mystery', 1],
          ['power', 1],
        ],
      );
      assert.deepEqual(result.missingSymbols, ['Unlisted:X']);
      assert.deepEqual(result.unresolvedSymbols, ['Mystery_Thing']);

      const mylib = readFileSync(join(out, 'MyLib.lib'), 'utf8');
      assert.match(mylib, /^DEF A-B /m);
      assert.match(mylib, /^DEF C\(M\) /m);
      assert.doesNotMatch(mylib, /^DEF MyLib_/m);

      const power = readFileSync(join(out, 'power.lib'), 'utf8');
      assert.match(power, /^DEF GND /m);

      const table = readFileSync(join(out, 'sym-lib-table'), 'utf8');
      assert.match(table, /\(name MyLib\).*\$\{KIPRJMOD\}\/MyLib\.lib/);
      assert.match(table, /\(name power\).*\$\{KIPRJMOD\}\/power\.lib/);
      assert.match(table, /\(name Mystery\).*\$\{KIPRJMOD\}\/Mystery\.lib/);

      const pro = readFileSync(join(out, 'demo.pro'), 'utf8');
      assert.match(pro, /\[eeschema\/libraries\]\nLibName1=MyLib\nLibName2=power\nLibName3=Mystery/);
      assert.doesNotMatch(pro, /old-lib|LibCool\.lib/);
      assert.match(pro, /\[pcbnew\]/);

      assert.equal(readFileSync(join(out, 'demo.sch'), 'utf8'), DEMO_SCH);
      assert.equal(readFileSync(join(out, 'demo.kicad_pcb'), 'utf8'), '(kicad_pcb (version 20171130) (host pcbnew))\n');
    } finally {
      rmSync(source, { recursive: true, force: true });
    }
  });
});
