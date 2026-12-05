import { readFileSync } from 'node:fs';

export interface EprjRecordHeader {
  type: string;
  ticket?: number;
  id?: string;
  [key: string]: unknown;
}

export interface EprjRecord {
  lineNumber: number;
  header: EprjRecordHeader;
  body: Record<string, unknown> | null;
  rawLine: string;
}

export interface EprjDocument {
  docType: string;
  uuid: string;
  startLine: number;
  records: EprjRecord[];
}

/**
 * Parse an .esch2 / .epcb2 / .epan2 line-record stream (`header||body|`).
 * Preserves 1-based line numbers for deterministic line-level patching.
 */
export function parseRecordStream(content: string): EprjDocument[] {
  const lines = content.split(/\r?\n/);
  const docs: EprjDocument[] = [];
  let currentDoc: EprjDocument | null = null;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (!rawLine || !rawLine.trim()) continue;

    const sepIdx = rawLine.indexOf('||');
    if (sepIdx < 0) continue;

    const headerStr = rawLine.slice(0, sepIdx);
    const bodyStr = rawLine.slice(sepIdx + 2, rawLine.endsWith('|') ? -1 : undefined);

    const header = JSON.parse(headerStr) as EprjRecordHeader;
    const body = bodyStr ? (JSON.parse(bodyStr) as Record<string, unknown>) : null;
    const record: EprjRecord = {
      lineNumber: i + 1,
      header,
      body,
      rawLine,
    };

    if (header.type === 'DOCHEAD') {
      currentDoc = {
        docType: typeof body?.docType === 'string' ? body.docType : 'UNKNOWN',
        uuid: typeof body?.uuid === 'string' ? body.uuid : '',
        startLine: i + 1,
        records: [record],
      };
      docs.push(currentDoc);
    } else if (currentDoc) {
      currentDoc.records.push(record);
    }
  }

  return docs;
}

export function parseRecordFile(filePath: string): EprjDocument[] {
  return parseRecordStream(readFileSync(filePath, 'utf8'));
}
