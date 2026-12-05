import { readdir, mkdir, copyFile } from 'node:fs/promises';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Jekyll excludes shared sources. Only browser modules referenced by the product go into Pages.
const root = fileURLToPath(new URL('../', import.meta.url));
for (const pkg of ['site-shell', 'admin-shell']) {
  const dir = join(root, 'shared/dust-wave-platform/packages', pkg, 'src');
  async function stage(base) {
    for (const entry of await readdir(base, { withFileTypes:true })) {
      const source = join(base, entry.name);
      if (entry.isDirectory()) await stage(source);
      else if (entry.isFile() && /\.(?:js|css|txt)$/u.test(entry.name)) {
        const dest = join(root,'_site',relative(root,source));
        await mkdir(dirname(dest), { recursive:true });
        await copyFile(source,dest);
      }
    }
  }
  await stage(dir);
}
