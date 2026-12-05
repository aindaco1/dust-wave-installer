import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertConsumerPin } from '../shared/dust-wave-platform/packages/test-core/src/consumer-pin.js';

test('the installer consumes the reviewed Platform commit and exact package versions', () => {
  assertConsumerPin({
    root: fileURLToPath(new URL('../', import.meta.url)),
    expectedCommit: '2dc1b4348617b72202029ffe87e2a28b28fc7f79',
    packages: { 'node-core': '0.1.0', 'worker-core': '0.21.0' },
    lockfiles: [
      {
        path: 'package-lock.json',
        packages: {
          'shared/dust-wave-platform/packages/node-core': '0.1.0',
          'shared/dust-wave-platform/packages/worker-core': '0.21.0',
        },
      },
    ],
  });
});
