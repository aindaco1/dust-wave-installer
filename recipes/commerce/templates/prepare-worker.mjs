import { access } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
function runRuby(file) {
  execFileSync('ruby',[file],{ cwd:root, stdio:'inherit' });
}
runRuby('scripts/sync-worker-config.rb');
const snapshot = new URL('../scripts/generate-catalog-snapshot.rb',import.meta.url);
if (await access(snapshot).then(() => true, () => false)) runRuby('scripts/generate-catalog-snapshot.rb');
