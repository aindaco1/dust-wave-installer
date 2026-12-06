import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { recipeFor, settingsFor } from './catalog.mjs';

export const jsonText = value => JSON.stringify(value, null, 2) + '\n';
export function blobSha(bytes) {
  return createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
}

// Only the maintainer's build reads upstream source. All per-owner edits stay in memory.
export async function nativeStarter(input, { legacy = false, recipe: release } = {}) {
  const settings = settingsFor(input);
  const recipe = release || await recipeFor(settings.product);
  const location = recipe.nativePackSha256
    ? '../recipes/' + recipe.id + '/releases/' + recipe.id + '-' + recipe.source.commit + '.json.gz'
    : '../native-starters/' + recipe.id + '.json.gz';
  const bytes = await readFile(new URL(location, import.meta.url));
  if (recipe.nativePackSha256 && createHash('sha256').update(bytes).digest('hex') !== recipe.nativePackSha256)
    throw new Error('The archived starter does not match the reviewed release.');
  const pack = JSON.parse(gunzipSync(bytes, { maxOutputLength: 64 * 1024 * 1024 }));
  if (pack.source !== recipe.source.commit || pack.version !== recipe.version)
    throw new Error('The packaged starter and its release information differ. Download the installer again.');
  const files = new Map(pack.entries.map(({ path, mode, data, hash }) => [
    path, mode === '160000' ? { mode, sha: hash } : { mode, bytes: Buffer.from(data, 'base64') },
  ]));
  const jekyll = files.get('_config.yml').bytes.toString();
  const overlays = recipe.configuration(settings, jekyll);
  if (!legacy) {
    if (!pack.workflow?.['.github/workflows/dust-wave-setup.yml']) throw Error('The installer is missing its reviewed setup workflow.');
    Object.assign(overlays, pack.workflow);
  }
  for (const [path, content] of Object.entries(overlays)) {
    files.set(path, { mode: '100644', bytes: Buffer.from(content) });
  }
  for (const file of files.values()) if (file.bytes) file.sha = blobSha(file.bytes);
  return { files, recipe, settings };
}

// Git sorts directory entries as if their names ended in "/", before hashing raw object IDs.
export function treeSha(files) {
  const root = new Map();
  for (const [path, file] of files) {
    let dir = root;
    const parts = path.split('/');
    const name = parts.pop();
    for (const part of parts) {
      if (!dir.has(part)) dir.set(part, new Map());
      dir = dir.get(part);
    }
    dir.set(name, file);
  }
  function hashDir(dir) {
    const rows = [...dir].map(([name, value]) => {
      const nested = value instanceof Map;
      return { name, key: Buffer.from(name + (nested ? '/' : '')), mode: nested ? '40000' : value.mode, sha: nested ? hashDir(value) : value.sha };
    }).sort((a, b) => Buffer.compare(a.key, b.key));
    const body = Buffer.concat(rows.flatMap(r => [Buffer.from(r.mode + ' ' + r.name + '\0'), Buffer.from(r.sha, 'hex')]));
    return createHash('sha1').update('tree ' + body.length + '\0').update(body).digest('hex');
  }
  return hashDir(root);
}
