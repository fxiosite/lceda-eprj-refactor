import type { BoardOutlineNode, CircuitGraph, PcbComponentNode, SchComponentNode } from './circuit-graph.ts';

export interface ComponentFieldChange {
  field: 'name' | 'supplierPart' | 'footprint' | 'partId';
  before: string;
  after: string;
}

export interface BomComponentModification {
  designator: string;
  changes: ComponentFieldChange[];
}

export interface PcbComponentDrift {
  designator: string;
  before: { x: number; y: number; angle: number; layerId: number };
  after: { x: number; y: number; angle: number; layerId: number };
  deltaXMil: number;
  deltaYMil: number;
  distanceMil: number;
  deltaAngleDeg: number;
  layerChanged: boolean;
}

export interface NetPinDiff {
  net: string;
  addedPins: string[];
  removedPins: string[];
}

export interface CircuitDiff {
  projectName: string;
  bom: {
    added: SchComponentNode[];
    removed: SchComponentNode[];
    modified: BomComponentModification[];
  };
  pcb: {
    added: PcbComponentNode[];
    removed: PcbComponentNode[];
    moved: PcbComponentDrift[];
    boardOutlineChanged: boolean;
    boardOutlinesBefore: BoardOutlineNode[];
    boardOutlinesAfter: BoardOutlineNode[];
  };
  nets: {
    added: string[];
    removed: string[];
    modified: NetPinDiff[];
  };
  hasAnyChange: boolean;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function outlinesEqual(a: BoardOutlineNode[], b: BoardOutlineNode[]): boolean {
  if (a.length !== b.length) return false;
  const norm = (list: BoardOutlineNode[]) =>
    list
      .map((o) => JSON.stringify({ layerId: o.layerId, width: round4(o.width), path: o.path }))
      .sort();
  const na = norm(a);
  const nb = norm(b);
  return na.every((v, i) => v === nb[i]);
}

/**
 * Compute a deterministic semantic diff between two CircuitGraph snapshots.
 */
export function diffCircuitGraphs(before: CircuitGraph, after: CircuitGraph): CircuitDiff {
  const beforeBom = new Map(before.bomComponents.map((c) => [c.designator, c]));
  const afterBom = new Map(after.bomComponents.map((c) => [c.designator, c]));

  const bomAdded: SchComponentNode[] = [];
  const bomRemoved: SchComponentNode[] = [];
  const bomModified: BomComponentModification[] = [];

  for (const [des, comp] of afterBom) {
    if (!beforeBom.has(des)) bomAdded.push(comp);
  }
  for (const [des, comp] of beforeBom) {
    const next = afterBom.get(des);
    if (!next) {
      bomRemoved.push(comp);
      continue;
    }
    const changes: ComponentFieldChange[] = [];
    for (const field of ['name', 'supplierPart', 'footprint', 'partId'] as const) {
      if (comp[field] !== next[field]) {
        changes.push({ field, before: comp[field], after: next[field] });
      }
    }
    if (changes.length > 0) {
      bomModified.push({ designator: des, changes });
    }
  }

  const beforePcb = new Map(before.pcbComponents.map((c) => [c.designator, c]));
  const afterPcb = new Map(after.pcbComponents.map((c) => [c.designator, c]));

  const pcbAdded: PcbComponentNode[] = [];
  const pcbRemoved: PcbComponentNode[] = [];
  const pcbMoved: PcbComponentDrift[] = [];

  for (const [des, comp] of afterPcb) {
    if (!beforePcb.has(des)) pcbAdded.push(comp);
  }
  for (const [des, comp] of beforePcb) {
    const next = afterPcb.get(des);
    if (!next) {
      pcbRemoved.push(comp);
      continue;
    }
    const deltaXMil = round4(next.x - comp.x);
    const deltaYMil = round4(next.y - comp.y);
    const distanceMil = round4(Math.hypot(deltaXMil, deltaYMil));
    const deltaAngleDeg = round4(((next.angle - comp.angle + 540) % 360) - 180);
    const layerChanged = next.layerId !== comp.layerId;

    if (distanceMil > 0 || Math.abs(deltaAngleDeg) > 0 || layerChanged) {
      pcbMoved.push({
        designator: des,
        before: { x: comp.x, y: comp.y, angle: comp.angle, layerId: comp.layerId },
        after: { x: next.x, y: next.y, angle: next.angle, layerId: next.layerId },
        deltaXMil,
        deltaYMil,
        distanceMil,
        deltaAngleDeg,
        layerChanged,
      });
    }
  }

  const boardOutlineChanged = !outlinesEqual(before.boardOutlines, after.boardOutlines);

  const beforeNetNames = new Set(Object.keys(before.pcbNets));
  const afterNetNames = new Set(Object.keys(after.pcbNets));
  const netsAdded = [...afterNetNames].filter((n) => !beforeNetNames.has(n)).sort();
  const netsRemoved = [...beforeNetNames].filter((n) => !afterNetNames.has(n)).sort();
  const netsModified: NetPinDiff[] = [];

  for (const net of [...beforeNetNames].sort()) {
    if (!afterNetNames.has(net)) continue;
    const prevPins = new Set(before.pcbNets[net] ?? []);
    const nextPins = new Set(after.pcbNets[net] ?? []);
    const addedPins = [...nextPins].filter((p) => !prevPins.has(p)).sort();
    const removedPins = [...prevPins].filter((p) => !nextPins.has(p)).sort();
    if (addedPins.length > 0 || removedPins.length > 0) {
      netsModified.push({ net, addedPins, removedPins });
    }
  }

  const hasAnyChange =
    bomAdded.length > 0 ||
    bomRemoved.length > 0 ||
    bomModified.length > 0 ||
    pcbAdded.length > 0 ||
    pcbRemoved.length > 0 ||
    pcbMoved.length > 0 ||
    boardOutlineChanged ||
    netsAdded.length > 0 ||
    netsRemoved.length > 0 ||
    netsModified.length > 0;

  return {
    projectName: after.projectName || before.projectName,
    bom: {
      added: bomAdded.sort((a, b) => a.designator.localeCompare(b.designator)),
      removed: bomRemoved.sort((a, b) => a.designator.localeCompare(b.designator)),
      modified: bomModified.sort((a, b) => a.designator.localeCompare(b.designator)),
    },
    pcb: {
      added: pcbAdded.sort((a, b) => a.designator.localeCompare(b.designator)),
      removed: pcbRemoved.sort((a, b) => a.designator.localeCompare(b.designator)),
      moved: pcbMoved.sort((a, b) => a.designator.localeCompare(b.designator)),
      boardOutlineChanged,
      boardOutlinesBefore: before.boardOutlines,
      boardOutlinesAfter: after.boardOutlines,
    },
    nets: {
      added: netsAdded,
      removed: netsRemoved,
      modified: netsModified,
    },
    hasAnyChange,
  };
}
