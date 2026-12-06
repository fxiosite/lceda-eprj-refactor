import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEprj3Project } from '../src/index.ts';

const sep = '||';

function rec(header: Record<string, unknown>, body: Record<string, unknown> | null): string {
  return `${JSON.stringify(header)}${sep}${body ? JSON.stringify(body) : ''}|`;
}

function buildFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'eprj3-meta-test-'));
  mkdirSync(join(dir, 'sch', 'page1'), { recursive: true });
  writeFileSync(join(dir, 'FIXTURE.eprj3'), JSON.stringify({ name: 'FIXTURE' }), 'utf8');

  const lines = [
    rec({ type: 'DOCHEAD' }, { docType: 'DEVICE', uuid: 'dev1' }),
    rec({ type: 'META' }, {
      attributes: {
        Name: 'C_MKS2',
        Value: '1uF',
        Footprint: 'fp-from-device',
        'Supplier Part': 'C12345',
        'Add into BOM': 'yes',
      },
    }),
    rec({ type: 'DOCHEAD' }, { docType: 'SCH_PAGE', uuid: 'page1' }),
    // Instance with null Footprint / empty Value: must inherit DEVICE META
    rec({ type: 'COMPONENT', id: 'c1' }, { partId: '1', x: 100, y: 200 }),
    rec({ type: 'ATTR' }, { parentId: 'c1', key: 'Device', value: 'dev1' }),
    rec({ type: 'ATTR' }, { parentId: 'c1', key: 'Designator', value: 'C1' }),
    rec({ type: 'ATTR' }, { parentId: 'c1', key: 'Footprint', value: null }),
    rec({ type: 'ATTR' }, { parentId: 'c1', key: 'Value', value: '' }),
    // Instance that explicitly overrides footprint and value
    rec({ type: 'COMPONENT', id: 'c2' }, { partId: '1', x: 300, y: 400 }),
    rec({ type: 'ATTR' }, { parentId: 'c2', key: 'Device', value: 'dev1' }),
    rec({ type: 'ATTR' }, { parentId: 'c2', key: 'Designator', value: 'C2' }),
    rec({ type: 'ATTR' }, { parentId: 'c2', key: 'Footprint', value: 'fp-from-instance' }),
    rec({ type: 'ATTR' }, { parentId: 'c2', key: 'Value', value: '2uF' }),
  ];
  writeFileSync(join(dir, 'sch', 'page1', 'page1.esch2'), lines.join('\n'), 'utf8');
  return dir;
}

describe('DEVICE META attribute inheritance', () => {
  it('keeps non-empty DEVICE META attributes when instance values are null or empty', () => {
    const dir = buildFixture();
    try {
      const graph = loadEprj3Project(dir);
      assert.equal(graph.projectName, 'FIXTURE');
      assert.equal(graph.schComponents.length, 2);

      const c1 = graph.schComponents.find((c) => c.designator === 'C1');
      assert.ok(c1);
      assert.equal(c1.footprint, 'fp-from-device');
      assert.equal(c1.name, '1uF');
      assert.equal(c1.supplierPart, 'C12345');
      assert.equal(c1.addIntoBom, true);

      const c2 = graph.schComponents.find((c) => c.designator === 'C2');
      assert.ok(c2);
      assert.equal(c2.footprint, 'fp-from-instance');
      assert.equal(c2.name, '2uF');

      assert.deepEqual(graph.bomComponents.map((c) => c.designator).sort(), ['C1', 'C2']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
