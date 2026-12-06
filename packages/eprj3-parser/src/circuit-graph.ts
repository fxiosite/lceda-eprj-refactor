import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { parseRecordFile } from './record-stream.ts';

export interface SchComponentNode {
  id: string;
  lineNumber: number;
  sheet: string;
  designator: string;
  name: string;
  uniqueId: string;
  supplierPart: string;
  footprint: string;
  partId: string;
  x: number;
  y: number;
  rotation: number;
  isMirror: boolean;
  addIntoBom: boolean;
  attrs: Record<string, string>;
}

export interface PcbComponentNode {
  id: string;
  lineNumber: number;
  pcb: string;
  designator: string;
  name: string;
  uniqueId: string;
  footprint: string;
  layerId: number;
  x: number;
  y: number;
  angle: number;
  locked: boolean;
  attrs: Record<string, string>;
}

export interface BoardOutlineNode {
  id: string;
  lineNumber: number;
  pcb: string;
  layerId: number;
  width: number;
  path: unknown[];
  locked: boolean;
}

export interface CircuitGraph {
  projectName: string;
  projectDir: string;
  eprj3File: string;
  schematics: string[];
  pcbs: string[];
  schComponents: SchComponentNode[];
  bomComponents: SchComponentNode[];
  pcbComponents: PcbComponentNode[];
  boardOutlines: BoardOutlineNode[];
  pcbNets: Record<string, string[]>;
}

function findFilesWithExt(dir: string, ext: string): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findFilesWithExt(full, ext));
    } else if (entry.isFile() && entry.name.endsWith(ext)) {
      results.push(full);
    }
  }
  return results.sort();
}

export function loadEprj3Project(projectDir: string): CircuitGraph {
  const rootEntries = readdirSync(projectDir);
  const eprj3Name = rootEntries.find((f) => f.endsWith('.eprj3'));
  if (!eprj3Name) {
    throw new Error(`No .eprj3 index file found in ${projectDir}`);
  }
  const eprj3File = join(projectDir, eprj3Name);
  const indexJson = JSON.parse(readFileSync(eprj3File, 'utf8')) as { name?: string };
  const projectName = indexJson.name || basename(eprj3Name, '.eprj3');

  const schFiles = findFilesWithExt(join(projectDir, 'sch'), '.esch2');
  const pcbFiles = findFilesWithExt(join(projectDir, 'pcb'), '.epcb2');

  const schComponents: SchComponentNode[] = [];
  for (const schFile of schFiles) {
    const sheetName = basename(schFile, '.esch2');
    const docs = parseRecordFile(schFile);

    // Collect DEVICE META attributes so KiCad-imported components inherit Add into BOM / Footprint / Value
    const deviceAttrMap = new Map<string, Record<string, string>>();
    for (const doc of docs) {
      if (doc.docType !== 'DEVICE' || !doc.uuid) continue;
      for (const rec of doc.records) {
        if (rec.header.type !== 'META' || !rec.body) continue;
        const rawAttrs = rec.body.attributes as Record<string, unknown> | undefined;
        if (!rawAttrs || typeof rawAttrs !== 'object') continue;
        const bucket: Record<string, string> = {};
        for (const [k, v] of Object.entries(rawAttrs)) {
          if (v !== undefined && v !== null) bucket[k] = String(v);
        }
        deviceAttrMap.set(doc.uuid, bucket);
      }
    }

    for (const doc of docs) {
      if (doc.docType !== 'SCH_PAGE') continue;

      const attrMap = new Map<string, Record<string, string>>();
      for (const rec of doc.records) {
        if (rec.header.type !== 'ATTR' || !rec.body) continue;
        const parentId = String(rec.body.parentId ?? '');
        const key = String(rec.body.key ?? '');
        if (!parentId || !key) continue;
        let bucket = attrMap.get(parentId);
        if (!bucket) {
          bucket = {};
          attrMap.set(parentId, bucket);
        }
        bucket[key] = String(rec.body.value ?? '');
      }

      for (const rec of doc.records) {
        if (rec.header.type !== 'COMPONENT' || !rec.body) continue;
        const id = String(rec.header.id ?? '');
        const instanceAttrs = attrMap.get(id) ?? {};
        const deviceUuid = instanceAttrs['Device'] ?? '';
        const deviceAttrs = deviceUuid ? (deviceAttrMap.get(deviceUuid) ?? {}) : {};
        const attrs: Record<string, string> = { ...deviceAttrs };
        for (const [key, value] of Object.entries(instanceAttrs)) {
          // Empty instance values (KiCad import writes null/"" for Footprint/Value) must not shadow DEVICE META
          if (value === '' && (attrs[key] ?? '') !== '') continue;
          attrs[key] = value;
        }
        const designator = instanceAttrs['Designator'] ?? '';
        const isPowerOrFrame = !designator || designator === '?' || designator.startsWith('#');
        const addIntoBom = !isPowerOrFrame && (attrs['Add into BOM'] ?? '').toLowerCase() === 'yes';

        schComponents.push({
          id,
          lineNumber: rec.lineNumber,
          sheet: sheetName,
          designator,
          name: attrs['Value'] || attrs['Name'] || '',
          uniqueId: attrs['Unique ID'] ?? '',
          supplierPart: attrs['Supplier Part'] ?? '',
          footprint: attrs['Footprint'] ?? '',
          partId: String(rec.body.partId ?? ''),
          x: Number(rec.body.x ?? 0),
          y: Number(rec.body.y ?? 0),
          rotation: Number(rec.body.rotation ?? 0),
          isMirror: Boolean(rec.body.isMirror),
          addIntoBom,
          attrs,
        });
      }
    }
  }

  const pcbComponents: PcbComponentNode[] = [];
  const boardOutlines: BoardOutlineNode[] = [];
  const pcbNets: Record<string, Set<string>> = {};

  for (const pcbFile of pcbFiles) {
    const pcbName = basename(pcbFile, '.epcb2');
    const docs = parseRecordFile(pcbFile);
    for (const doc of docs) {
      if (doc.docType !== 'PCB') continue;

      const attrMap = new Map<string, Record<string, string>>();
      for (const rec of doc.records) {
        if (rec.header.type !== 'ATTR' || !rec.body) continue;
        const parentId = String(rec.body.parentId ?? '');
        const key = String(rec.body.key ?? '');
        if (!parentId || !key) continue;
        let bucket = attrMap.get(parentId);
        if (!bucket) {
          bucket = {};
          attrMap.set(parentId, bucket);
        }
        bucket[key] = String(rec.body.value ?? '');
      }

      const idToDesignator = new Map<string, string>();
      for (const rec of doc.records) {
        if (rec.header.type === 'COMPONENT' && rec.body) {
          const id = String(rec.header.id ?? '');
          const attrs = attrMap.get(id) ?? {};
          const bodyAttrs = (rec.body.attrs ?? {}) as Record<string, unknown>;
          const designator = attrs['Designator'] ?? String(bodyAttrs['Designator'] ?? '');
          idToDesignator.set(id, designator);

          pcbComponents.push({
            id,
            lineNumber: rec.lineNumber,
            pcb: pcbName,
            designator,
            name: String(bodyAttrs['Name'] ?? attrs['Name'] ?? ''),
            uniqueId: String(bodyAttrs['Unique ID'] ?? attrs['Unique ID'] ?? ''),
            footprint: attrs['Footprint'] ?? '',
            layerId: Number(rec.body.layerId ?? 1),
            x: Number(rec.body.x ?? 0),
            y: Number(rec.body.y ?? 0),
            angle: Number(rec.body.angle ?? 0),
            locked: Boolean(rec.body.locked),
            attrs,
          });
        } else if (rec.header.type === 'POLY' && rec.body && Number(rec.body.layerId) === 11) {
          boardOutlines.push({
            id: String(rec.header.id ?? ''),
            lineNumber: rec.lineNumber,
            pcb: pcbName,
            layerId: 11,
            width: Number(rec.body.width ?? 0),
            path: Array.isArray(rec.body.path) ? rec.body.path : [],
            locked: Boolean(rec.body.locked),
          });
        }
      }

      for (const rec of doc.records) {
        if (rec.header.type !== 'PAD_NET' || !rec.body) continue;
        const netName = String(rec.body.padNet ?? '').trim();
        if (!netName) continue;
        const rawId = String(rec.header.id ?? '');
        let compId = '';
        let padNum = '';
        try {
          const parsed = JSON.parse(rawId) as unknown[];
          if (Array.isArray(parsed) && parsed.length >= 3) {
            compId = String(parsed[1]);
            padNum = String(parsed[2]);
          }
        } catch {
          continue;
        }
        const des = idToDesignator.get(compId) || compId;
        if (!pcbNets[netName]) pcbNets[netName] = new Set<string>();
        pcbNets[netName].add(`${des}.${padNum}`);
      }
    }
  }

  const normalizedNets: Record<string, string[]> = {};
  for (const [net, pins] of Object.entries(pcbNets).sort(([a], [b]) => a.localeCompare(b))) {
    normalizedNets[net] = [...pins].sort();
  }

  const bomComponents = schComponents.filter((c) => c.addIntoBom && c.designator);

  return {
    projectName,
    projectDir,
    eprj3File,
    schematics: schFiles.map((f) => basename(f)),
    pcbs: pcbFiles.map((f) => basename(f)),
    schComponents,
    bomComponents,
    pcbComponents,
    boardOutlines,
    pcbNets: normalizedNets,
  };
}
