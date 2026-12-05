import { copyFile, mkdir, lstat, writeFile as write } from 'node:fs/promises';
import path from 'node:path';

function inside(root, relative) {
  const dest = path.resolve(root, relative);
  if (
    !dest.startsWith(path.resolve(root) + path.sep) ||
    relative.split(/[\\/]/).includes('.git')
  ) {
    throw new Error('Invalid starter file path.');
  }
  return dest;
}

export async function copyFiles(sourceDir, targetDir, relativePaths) {
  for (const file of relativePaths) {
    const from = inside(sourceDir, file);
    const dest = inside(targetDir, file);
    if (!(await lstat(from)).isFile())
      throw new Error('Expected a regular starter file: ' + file);
    await mkdir(path.dirname(dest), { recursive: true });
    await copyFile(from, dest);
  }
}

export async function writeFile(targetDir, relativePath, contents) {
  const dest = inside(targetDir, relativePath);
  await mkdir(path.dirname(dest), { recursive: true });
  await write(dest, contents);
}
