import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targetDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agy-prompt-pad');

fs.mkdirSync(targetDir, { recursive: true });

for (const file of ['plugin.json', 'mcp_config.json', 'README.md']) {
  fs.copyFileSync(path.join(rootDir, file), path.join(targetDir, file));
}

for (const dir of ['assets', 'rules', 'skills', 'dist']) {
  const dest = path.join(targetDir, dir);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(path.join(rootDir, dir), dest, { recursive: true });
}

console.log(`Installed agy-prompt-pad to ${targetDir}`);
