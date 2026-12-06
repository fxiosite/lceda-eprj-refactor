import { readFileSync } from 'node:fs';
import { parseRecordFile } from '../../eprj3-parser/src/index.ts';

const MM_TO_MIL = 1 / 0.0254;

export interface CopperPoint {
  x: number;
  y: number;
}

export interface CopperSegment {
  net: string;
  layerId: number;
  widthMil: number;
  start: CopperPoint;
  end: CopperPoint;
}

export interface CopperVia {
  net: string;
  x: number;
  y: number;
  diameterMil: number;
  holeMil: number;
}

export interface KicadCopper {
  segments: CopperSegment[];
  vias: CopperVia[];
  skippedSegments: number;
  unnamedVias: number;
}

export interface CopperAuditOptions {
  endpointToleranceMil?: number;
  viaToleranceMil?: number;
  widthToleranceMil?: number;
}

export interface WidthMismatch {
  net: string;
  layerId: number;
  sourceWidthMil: number;
  boardWidthMil: number;
  deltaMil: number;
  start: CopperPoint;
}

export interface CopperAuditResult {
  source: { segments: number; vias: number; skippedSegments: number };
  board: { segments: number; vias: number };
  missingSegments: CopperSegment[];
  extraSegments: CopperSegment[];
  widthMismatches: WidthMismatch[];
  missingVias: CopperVia[];
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function milFromMm(value: number): number {
  return round4(value * MM_TO_MIL);
}

function layerIdFromName(name: string): number | undefined {
  const clean = name.replace(/"/g, '');
  if (clean === 'F.Cu') return 1;
  if (clean === 'B.Cu') return 2;
  const inner = /^In(\d+)\.Cu$/.exec(clean);
  if (inner) return 2 + Number(inner[1]);
  return undefined;
}

function parseKicadNetNames(text: string): Map<number, string> {
  const nets = new Map<number, string>();
  const netRe = /^\s*\(net\s+(\d+)\s+(?:"([^"]*)"|([^\s()]+))\s*\)/gm;
  for (const match of text.matchAll(netRe)) {
    nets.set(Number(match[1]), (match[2] ?? match[3] ?? '').trim());
  }
  return nets;
}

export function parseKicadPcbCopper(kicadPcbPath: string): KicadCopper {
  const text = readFileSync(kicadPcbPath, 'utf8');
  const nets = parseKicadNetNames(text);
  const segments: CopperSegment[] = [];
  const vias: CopperVia[] = [];
  let skippedSegments = 0;
  let unnamedVias = 0;

  const segmentRe =
    /^\s*\(segment\s+\(start\s+(-?[\d.]+)\s+(-?[\d.]+)\)\s+\(end\s+(-?[\d.]+)\s+(-?[\d.]+)\)\s+\(width\s+(-?[\d.]+)\)\s+\(layer\s+"?([^")]+)"?\)\s+\(net\s+(\d+)\)/gm;
  for (const match of text.matchAll(segmentRe)) {
    const layerId = layerIdFromName(match[6]);
    const net = nets.get(Number(match[7])) ?? '';
    if (layerId === undefined || !net) {
      skippedSegments += 1;
      continue;
    }
    segments.push({
      net,
      layerId,
      widthMil: milFromMm(Number(match[5])),
      start: { x: milFromMm(Number(match[1])), y: milFromMm(-Number(match[2])) },
      end: { x: milFromMm(Number(match[3])), y: milFromMm(-Number(match[4])) },
    });
  }

  const viaRe =
    /^\s*\(via\s+\(at\s+(-?[\d.]+)\s+(-?[\d.]+)\)\s+\(size\s+(-?[\d.]+)\)\s+\(drill\s+(-?[\d.]+)\)[^\n]*?\(net\s+(\d+)\)/gm;
  for (const match of text.matchAll(viaRe)) {
    const net = nets.get(Number(match[5])) ?? '';
    if (!net) {
      unnamedVias += 1;
      continue;
    }
    vias.push({
      net,
      x: milFromMm(Number(match[1])),
      y: milFromMm(-Number(match[2])),
      diameterMil: milFromMm(Number(match[3])),
      holeMil: milFromMm(Number(match[4])),
    });
  }

  return { segments, vias, skippedSegments, unnamedVias };
}

export function parseEpcb2Copper(epcb2Path: string): { segments: CopperSegment[]; vias: CopperVia[] } {
  const segments: CopperSegment[] = [];
  const vias: CopperVia[] = [];

  for (const doc of parseRecordFile(epcb2Path)) {
    if (doc.docType !== 'PCB') continue;
    for (const rec of doc.records) {
      if (!rec.body) continue;
      const net = String(rec.body.netName ?? '').trim();
      if (rec.header.type === 'LINE') {
        const layerId = Number(rec.body.layerId);
        if ((layerId !== 1 && layerId !== 2) || !net) continue;
        segments.push({
          net,
          layerId,
          widthMil: round4(Number(rec.body.width ?? 0)),
          start: { x: round4(Number(rec.body.startX ?? 0)), y: round4(Number(rec.body.startY ?? 0)) },
          end: { x: round4(Number(rec.body.endX ?? 0)), y: round4(Number(rec.body.endY ?? 0)) },
        });
      } else if (rec.header.type === 'VIA') {
        if (!net) continue;
        vias.push({
          net,
          x: round4(Number(rec.body.centerX ?? 0)),
          y: round4(Number(rec.body.centerY ?? 0)),
          diameterMil: round4(Number(rec.body.viaDiameter ?? 0)),
          holeMil: round4(Number(rec.body.holeDiameter ?? 0)),
        });
      }
    }
  }

  return { segments, vias };
}

function distance(a: CopperPoint, b: CopperPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function sameEndpoints(source: CopperSegment, board: CopperSegment, tolerance: number): boolean {
  const forward = distance(source.start, board.start) <= tolerance && distance(source.end, board.end) <= tolerance;
  const reversed = distance(source.start, board.end) <= tolerance && distance(source.end, board.start) <= tolerance;
  return forward || reversed;
}

function keyOf(net: string, layerId: number): string {
  return `${net}\u0000${layerId}`;
}

export function auditCopper(
  kicadPcbPath: string,
  epcb2Path: string,
  options: CopperAuditOptions = {},
): CopperAuditResult {
  const endpointToleranceMil = options.endpointToleranceMil ?? 1;
  const viaToleranceMil = options.viaToleranceMil ?? 1;
  const widthToleranceMil = options.widthToleranceMil ?? 0.5;

  const source = parseKicadPcbCopper(kicadPcbPath);
  const board = parseEpcb2Copper(epcb2Path);

  const boardByKey = new Map<string, CopperSegment[]>();
  for (const segment of board.segments) {
    const key = keyOf(segment.net, segment.layerId);
    const list = boardByKey.get(key) ?? [];
    list.push(segment);
    boardByKey.set(key, list);
  }

  const usedBoard = new Set<CopperSegment>();
  const missingSegments: CopperSegment[] = [];
  const widthMismatches: WidthMismatch[] = [];

  for (const segment of source.segments) {
    const candidates = boardByKey.get(keyOf(segment.net, segment.layerId)) ?? [];
    let matched: CopperSegment | undefined;
    let matchedByWidth: CopperSegment | undefined;
    for (const candidate of candidates) {
      if (usedBoard.has(candidate)) continue;
      if (!sameEndpoints(segment, candidate, endpointToleranceMil)) continue;
      if (matchedByWidth === undefined) matchedByWidth = candidate;
      if (Math.abs(candidate.widthMil - segment.widthMil) <= widthToleranceMil) {
        matched = candidate;
        break;
      }
    }
    const chosen = matched ?? matchedByWidth;
    if (!chosen) {
      missingSegments.push(segment);
      continue;
    }
    usedBoard.add(chosen);
    const delta = round4(chosen.widthMil - segment.widthMil);
    if (Math.abs(delta) > widthToleranceMil) {
      widthMismatches.push({
        net: segment.net,
        layerId: segment.layerId,
        sourceWidthMil: segment.widthMil,
        boardWidthMil: chosen.widthMil,
        deltaMil: delta,
        start: segment.start,
      });
    }
  }

  const extraSegments = board.segments.filter((segment) => !usedBoard.has(segment));

  const boardViasByNet = new Map<string, CopperVia[]>();
  for (const via of board.vias) {
    const list = boardViasByNet.get(via.net) ?? [];
    list.push(via);
    boardViasByNet.set(via.net, list);
  }
  const usedVias = new Set<CopperVia>();
  const missingVias: CopperVia[] = [];
  for (const via of source.vias) {
    const candidates = boardViasByNet.get(via.net) ?? [];
    const chosen = candidates.find(
      (candidate) =>
        !usedVias.has(candidate) &&
        Math.abs(candidate.x - via.x) <= viaToleranceMil &&
        Math.abs(candidate.y - via.y) <= viaToleranceMil,
    );
    if (chosen) usedVias.add(chosen);
    else missingVias.push(via);
  }

  return {
    source: {
      segments: source.segments.length,
      vias: source.vias.length,
      skippedSegments: source.skippedSegments,
    },
    board: { segments: board.segments.length, vias: board.vias.length },
    missingSegments,
    extraSegments,
    widthMismatches,
    missingVias,
  };
}
