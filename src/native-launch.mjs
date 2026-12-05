import { createInterface } from 'node:readline';
import { access } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { launch } from './server.mjs';

if (!process.env.DUST_WAVE_INSTALLER_HOME || !isAbsolute(process.env.DUST_WAVE_GH || '') || !process.env.GH_CONFIG_DIR)
  throw Error('Open Dust Wave Installer from its desktop icon.');
await access(process.env.DUST_WAVE_GH);
for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) delete process.env[name];
process.env.DUST_WAVE_NATIVE = '1';
process.umask(0o077);
const { server, url, reserveUpdate, cancelUpdate } = await launch({ native: true });
process.stdout.write(url + '\n');
// Only the native parent owns these pipes. The webview has no updater command.
createInterface({input:process.stdin}).on('line', line => {
  if (line === 'resume') { cancelUpdate(); return; }
  const request = /^prepare-update ([0-9]{1,20})$/.exec(line);
  if (request) process.stdout.write('update-' + (reserveUpdate() ? 'ready ' : 'busy ') + request[1] + '\n');
});
process.stdin.once('end', async () => {
  const { closeNativeCloudflareLogins } = await import('./native-cloudflare.mjs');
  await closeNativeCloudflareLogins();
  server.closeAllConnections();
  server.close(() => process.exit(0));
});
