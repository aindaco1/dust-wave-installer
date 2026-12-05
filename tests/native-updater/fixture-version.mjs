import assert from 'node:assert/strict';

export function previousCargoVersion(source, current, previous) {
  let replacements = 0;
  const updated = source.replace(
    /^name = "dust-wave-installer"(\r?\n)version = "([^"\r\n]+)"/gm,
    (entry, newline, found) => {
      assert.equal(
        found,
        current,
        'The fixture Cargo version differs from the release version.',
      );
      replacements++;
      return (
        'name = "dust-wave-installer"' +
        newline +
        'version = "' +
        previous +
        '"'
      );
    },
  );
  assert.equal(
    replacements,
    1,
    'Expected one Dust Wave Installer package in the Cargo file.',
  );
  return updated;
}
