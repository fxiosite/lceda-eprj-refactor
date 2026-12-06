import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { auditCopper } from '../src/index.ts';

const KICAD_PCB = `(kicad_pcb (version 20171130) (host pcbnew "(5.1.10)-1")
  (net 0 "")
  (net 1 GND)
  (net 2 "Net-(C1-Pad1)")
  (segment (start 1 2) (end 3 4) (width 0.2) (layer F.Cu) (net 1) (tstamp 1))
  (segment (start 10 20) (end 10 30) (width 0.5) (layer B.Cu) (net 2) (tstamp 2))
  (via (at 5 6) (size 1.2) (drill 0.6) (layers F.Cu B.Cu) (net 2))
)
`;

const MM = 39.37007874015748;

function mm(value: number): string {
  return (value * MM).toFixed(4);
}

function line(
  id: string,
  net: string,
  layerId: number,
  [x1, y1, x2, y2]: [number, number, number, number],
  widthMil: number,
): string {
  return (
    `{"type":"LINE","ticket":1,"id":"${id}"}||` +
    JSON.stringify({
      layerId,
      netName: net,
      startX: Number(mm(x1)),
      startY: Number(mm(-y1)),
      endX: Number(mm(x2)),
      endY: Number(mm(-y2)),
      width: widthMil,
    }) +
    '|\n'
  );
}

function via(id: string, net: string, x: number, y: number): string {
  return (
    `{"type":"VIA","ticket":1,"id":"${id}"}||` +
    JSON.stringify({
      layerId: 12,
      netName: net,
      centerX: Number(mm(x)),
      centerY: Number(mm(-y)),
      holeDiameter: 23.6220472,
      viaDiameter: 47.2440945,
    }) +
    '|\n'
  );
}

function epcb2(lines: string[]): string {
  return '{"type":"DOCHEAD","ticket":0}||{"docType":"PCB","uuid":"pcb1"}|\n' + lines.join('');
}

function run(kicad: string, board: string) {
  const dir = mkdtempSync(join(tmpdir(), 'kicad5-copper-'));
  const kicadPath = join(dir, 'demo.kicad_pcb');
  const epcb2Path = join(dir, 'demo.epcb2');
  writeFileSync(kicadPath, kicad, 'utf8');
  writeFileSync(epcb2Path, board, 'utf8');
  try {
    return auditCopper(kicadPath, epcb2Path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('PCB copper reconciliation audit', () => {
  it('reports zero issues when every KiCad track and via exists in the epcb2', () => {
    const board = epcb2([
      line('l1', 'GND', 1, [1, 2, 3, 4], 7.874),
      line('l2', 'Net-(C1-Pad1)', 2, [10, 20, 10, 30], 19.685),
      via('v1', 'Net-(C1-Pad1)', 5, 6),
    ]);
    const result = run(KICAD_PCB, board);
    assert.equal(result.source.segments, 2);
    assert.equal(result.source.vias, 1);
    assert.equal(result.board.segments, 2);
    assert.equal(result.board.vias, 1);
    assert.deepEqual(result.missingSegments, []);
    assert.deepEqual(result.extraSegments, []);
    assert.deepEqual(result.widthMismatches, []);
    assert.deepEqual(result.missingVias, []);
  });

  it('detects a missing segment when endpoints drift beyond tolerance', () => {
    const board = epcb2([
      line('l1', 'GND', 1, [1.05, 2, 3, 4], 7.874),
      line('l2', 'Net-(C1-Pad1)', 2, [10, 20, 10, 30], 19.685),
      via('v1', 'Net-(C1-Pad1)', 5, 6),
    ]);
    const result = run(KICAD_PCB, board);
    assert.equal(result.missingSegments.length, 1);
    assert.equal(result.missingSegments[0].net, 'GND');
    assert.equal(result.missingSegments[0].layerId, 1);
    assert.equal(result.extraSegments.length, 1);
  });

  it('matches geometry on a different layer as missing', () => {
    const board = epcb2([
      line('l1', 'GND', 2, [1, 2, 3, 4], 7.874),
      line('l2', 'Net-(C1-Pad1)', 2, [10, 20, 10, 30], 19.685),
      via('v1', 'Net-(C1-Pad1)', 5, 6),
    ]);
    const result = run(KICAD_PCB, board);
    assert.equal(result.missingSegments.length, 1);
    assert.equal(result.missingSegments[0].layerId, 1);
  });

  it('flags width mismatches and missing vias without treating them as missing tracks', () => {
    const board = epcb2([
      line('l1', 'GND', 1, [1, 2, 3, 4], 15),
      line('l2', 'Net-(C1-Pad1)', 2, [10, 20, 10, 30], 19.685),
      via('v1', 'Net-(C1-Pad1)', 5.05, 6),
    ]);
    const result = run(KICAD_PCB, board);
    assert.deepEqual(result.missingSegments, []);
    assert.equal(result.widthMismatches.length, 1);
    assert.equal(result.widthMismatches[0].net, 'GND');
    assert.ok(Math.abs(result.widthMismatches[0].deltaMil - 7.126) < 0.01);
    assert.equal(result.missingVias.length, 1);
  });
});
