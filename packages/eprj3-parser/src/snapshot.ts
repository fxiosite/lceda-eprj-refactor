import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';

export interface DirectoryManifest {
  rootDir: string;
  files: Record<string, string>;
  rootHash: string;
}

function collectFiles(rootDir: string, currentDir: string, out: string[]): void {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    if (entry.name === '.DS_Store' || entry.name === '.git') continue;
    const full = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(rootDir, full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
}

export function hashDirectory(rootDir: string): DirectoryManifest {
  const filePaths: string[] = [];
  collectFiles(rootDir, rootDir, filePaths);
  filePaths.sort();

  const files: Record<string, string> = {};
  const rootHasher = createHash('sha256');

  for (const full of filePaths) {
    const rel = relative(rootDir, full).replaceAll('\\', '/');
    const digest = createHash('sha256').update(readFileSync(full)).digest('hex');
    files[rel] = digest;
    rootHasher.update(`${rel}:${digest}\n`);
  }

  return {
    rootDir,
    files,
    rootHash: rootHasher.digest('hex'),
  };
}

export function createSnapshot(projectDir: string, snapshotDir: string): DirectoryManifest {
  if (existsSync(snapshotDir)) {
    rmSync(snapshotDir, { recursive: true, force: true });
  }
  mkdirSync(snapshotDir, { recursive: true });
  cpSync(projectDir, snapshotDir, { recursive: true });
  return hashDirectory(projectDir);
}

export function restoreSnapshot(snapshotDir: string, projectDir: string): DirectoryManifest {
  if (existsSync(projectDir)) {
    rmSync(projectDir, { recursive: true, force: true });
  }
  mkdirSync(projectDir, { recursive: true });
  cpSync(snapshotDir, projectDir, { recursive: true });
  return hashDirectory(projectDir);
}
