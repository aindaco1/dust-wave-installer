import assert from 'node:assert/strict';
import { test } from 'node:test';
import { previousCargoVersion } from './native-updater/fixture-version.mjs';

for (const [label, newline] of [
  ['Windows', '\r\n'],
  ['Unix', '\n'],
]) {
  test(
    'the previous-version updater fixture preserves ' +
      label +
      ' Cargo line endings and other package versions',
    () => {
      const packages = (v) =>
        [
          '[[package]]',
          'name = "fixture-dependency"',
          'version = "0.5.0"',
          '',
          '[[package]]',
          'name = "dust-wave-installer"',
          'version = "' + v + '"',
          '',
        ].join(newline);
      assert.equal(
        previousCargoVersion(packages('0.5.0'), '0.5.0', '0.0.1'),
        packages('0.0.1'),
      );
      assert.throws(() =>
        previousCargoVersion(packages('0.4.0'), '0.5.0', '0.0.1'),
      );
      assert.throws(() =>
        previousCargoVersion(
          packages('0.5.0').replace('dust-wave-installer', 'other-name'),
          '0.5.0',
          '0.0.1',
        ),
      );
    },
  );
}
