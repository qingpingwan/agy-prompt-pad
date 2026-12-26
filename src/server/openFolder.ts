import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function openDirectoryInFileManager(dirPath: string): { ok: boolean; path: string; error?: string } {
  const resolved = path.resolve(dirPath);
  try {
    fs.mkdirSync(resolved, { recursive: true });
    if (process.platform === 'win32') {
      const child = spawn('explorer.exe', [resolved], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      return { ok: true, path: resolved };
    }
    if (process.platform === 'darwin') {
      const child = spawn('open', [resolved], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      return { ok: true, path: resolved };
    }
    const child = spawn('xdg-open', [resolved], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return { ok: true, path: resolved };
  } catch (err) {
    return {
      ok: false,
      path: resolved,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
