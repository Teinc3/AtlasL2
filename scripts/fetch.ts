import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';

export async function ensureDownloaded(
  url: string,
  destPath: string,
  label: string,
  refresh: boolean,
): Promise<void> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  if (!refresh && fs.existsSync(destPath) && fs.statSync(destPath).size > 0) {
    console.log(`Using cached ${label}: ${destPath}`);
    return;
  }

  console.log(`Downloading ${url} ...`);
  const res = await fetch(url);
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download ${label}: HTTP ${res.status}`);
  }

  const partPath = `${destPath}.part`;
  try {
    await pipeline(
      Readable.fromWeb(res.body as unknown as WebReadableStream),
      fs.createWriteStream(partPath),
    );
    if (fs.statSync(partPath).size === 0) {
      throw new Error(`Downloaded empty file for ${label}: ${url}`);
    }
    fs.renameSync(partPath, destPath);
  } catch (err) {
    fs.rmSync(partPath, { force: true });
    throw err;
  }
}
