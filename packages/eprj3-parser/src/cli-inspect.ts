import { resolve } from 'node:path';
import { loadEprj3Project } from './circuit-graph.ts';
import { hashDirectory } from './snapshot.ts';

const target = process.argv[2];
if (!target) {
  console.error('Usage: node cli-inspect.ts <eprj3-project-dir>');
  process.exit(1);
}

const projectDir = resolve(target);
const graph = loadEprj3Project(projectDir);
const manifest = hashDirectory(projectDir);

console.log(
  JSON.stringify(
    {
      projectName: graph.projectName,
      rootSha256: manifest.rootHash,
      schematics: graph.schematics,
      pcbs: graph.pcbs,
      schComponentCount: graph.schComponents.length,
      bomComponentCount: graph.bomComponents.length,
      pcbComponentCount: graph.pcbComponents.length,
      pcbNetCount: Object.keys(graph.pcbNets).length,
      boardOutlines: graph.boardOutlines,
      sampleBomComponents: graph.bomComponents.slice(0, 5).map((c) => ({
        designator: c.designator,
        name: c.name,
        supplierPart: c.supplierPart,
        lineNumber: c.lineNumber,
      })),
    },
    null,
    2,
  ),
);
