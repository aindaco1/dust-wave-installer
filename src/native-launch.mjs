import { access } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { launch } from './server.mjs';

if (!process.env.DUST_WAVE_INSTALLER_HOME || !isAbsolute(process.env.DUST_WAVE_GH || '') || !process.env.GH_CONFIG_DIR)
  throw Error('Open Dust Wave Installer from its desktop icon.');
await access(process.env.DUST_WAVE_GH);
for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) delete process.env[name];
process.env.DUST_WAVE_NATIVE = '1';
process.umask(0o077);
const { server, url } = await launch({ native: true });
process.stdout.write(url + '\n');
process.stdin.resume();
process.stdin.once('end', async () => {
  const { closeNativeCloudflareLogins } = await import('./native-cloudflare.mjs');
  await closeNativeCloudflareLogins();
  server.closeAllConnections();
  server.close(() => process.exit(0));
});
