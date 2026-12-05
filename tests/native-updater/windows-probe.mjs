import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const probe = fileURLToPath(new URL('windows-state.ps1', import.meta.url));

// Use the same PowerShell 7 interpreter as the Windows GitHub Actions job.
export function windowsState(installDir, stop = false) {
  const output = execFileSync(
    'pwsh.exe',
    [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-File',
      probe,
      '-InstallDir',
      installDir,
      ...(stop ? ['-Stop'] : []),
    ],
    { encoding: 'utf8', timeout: 20000 },
  );
  return stop ? null : JSON.parse(output);
}

export async function servingWindowsGui(installDir) {
  for (const port of windowsState(installDir).ports) {
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) continue;
    try {
      const response = await fetch('http://127.0.0.1:' + port + '/', {
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
      });
      if (
        response.ok &&
        (await response.text()).includes('<title>Dust Wave Installer</title>')
      )
        return true;
    } catch {
      // The process can have a listening socket before its first response.
    }
  }
  return false;
}
