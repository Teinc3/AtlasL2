import { existsSync } from 'node:fs';
import path from 'node:path';

export function resolveRepoRoot(startDir = process.cwd()): string {
  let current = path.resolve(startDir);

  while (!existsSync(path.join(current, 'data', 'country_metadata.json'))) {
    const parent = path.dirname(current);
    if (parent === current) {
      return path.resolve(startDir, '..');
    }
    current = parent;
  }

  return current;
}
