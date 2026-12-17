import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertConsumerPin } from '../shared/dust-wave-platform/packages/test-core/src/consumer-pin.js';

test('the installer consumes the reviewed Platform commit and exact package versions', () => {
  assertConsumerPin({
    root: fileURLToPath(new URL('../', import.meta.url)),
    expectedCommit: '1052735303650a97137dfba6f9d95376f1a56f27',
    packages: { 'node-core': '0.1.0', 'worker-core': '0.23.0', 'release-core': '0.7.2', 'test-core': '0.9.0' },
    lockfiles: [
      {
        path: 'package-lock.json',
        packages: {
          'shared/dust-wave-platform/packages/release-core': '0.7.2',
          'shared/dust-wave-platform/packages/node-core': '0.1.0',
          'shared/dust-wave-platform/packages/worker-core': '0.23.0',
        },
      },
    ],
  });
});
