# Native packages

Use the supported Node version from the installer repository, Rust 1.96 or later, the platform's Tauri 2 build tools, and an initialized Platform submodule. Run these commands from the repository root.

```sh
npm ci
node scripts/prepare-native-starters.mjs
node scripts/native/prepare.mjs
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

The preparation step checks the official Node and GitHub CLI archive digests pinned in `prepare.mjs`, extracts their two binaries and licenses, and copies the installer's reviewed runtime files and product packs. The same step copies the pinned Wrangler CLI and the JavaScript packages it loads from the integrity-locked npm install. Wrangler resolves its matching workerd binary on startup, including for device sign-in. The installer runs Wrangler in a separate temporary profile with keyring, logs and telemetry disabled. Each OS builds its own package. Git's index supplies the source allowlist. Newly added runtime files must be staged before packaging.

On macOS, build the app and provide an installed Developer ID Application identity and notarization credentials. The signing script selects a sole available Developer ID identity, or accepts `APPLE_SIGNING_IDENTITY`. Set `APPLE_NOTARY_PROFILE` to a local notarytool keychain profile, or set `APPLE_API_KEY_PATH` and `APPLE_API_ISSUER` to use an App Store Connect API key. Keep key files outside the checkout.

```sh
npm exec --yes --package=@tauri-apps/cli@2.13.0 -- tauri build --bundles app --no-sign -- --locked
node scripts/native/macos.mjs "src-tauri/target/release/bundle/macos/Dust Wave Installer.app"
```

If you set `CARGO_TARGET_DIR`, use its `release/bundle/macos` path. The signing script signs the nested workerd binary, both helpers and the app, submits the app and disk image separately to Apple, staples both tickets, and tests the read-only mounted package. The app, drag-to-Applications DMG, checksum and Apple submission IDs are written to `dist/native`.

## Siri development preview on Mac

“Find the setup problem in Dust Wave Installer” opens the first failed
step in the focused installation, or the first provider needing follow-up.
“Show deployment status in Dust Wave Installer” takes you to the current
deployment receipt. These actions only show existing page state. They
never submit a form, follow a link, refresh checks or start an update.
Try `node --test src-tauri/siri/Review.test.mjs` without an account.

After preparing the runtime above, set `PLATFORM` to a local Dust Wave Platform checkout containing the Mac intent tools. Run `./scripts/native/siri-preview.sh` on Apple silicon with Xcode 27.3. The script creates a separate unsigned Debug bundle in temporary storage. It checks all three actions, weak imports and the macOS 13.5 executable minimum. Ordinary builds omit them. Use an isolated directory for the optional `INSTALLER_PREVIEW_CACHE`.

For live testing, sign the nested runtime as described above with Apple Development, preserving the Node helper's entitlements. Embed the matching profile before signing the app. Follow Platform's `tools/macos-development/README.md` and run `node scripts/native/check-runtime.mjs "$APP"`. Use synthetic setup data on a dedicated Mac. Verify that a request reveals the existing window at the current step. Test launch, repeated requests, missing service, a closed window and an update in progress. No action should initiate login, deployment or changes to a site. Keep this bundle out of distribution.

The Native desktop packages workflow builds and installs the x64 Windows NSIS executable and the amd64 Debian package, then starts each installed runtime without system developer tools on its search path. Each installed package also runs its own Wrangler against a synthetic local token fixture. The default Windows build is unsigned. Standard WebView2 components may be installed by NSIS on Windows. The Debian package declares the system WebKitGTK dependencies.

## Signed desktop updates

The desktop updater uses the existing Windows NSIS installer, Debian package, and an archive of the notarized Mac application. The Linux system package manager may request the owner's password. The release directory also includes the drag-to-Applications disk image.

1. Build and notarize the Mac package from the clean release commit. The signing script mounts the final disk image and creates the updater archive from its stapled app. It verifies the extracted archive with Gatekeeper, codesign and stapler.
2. Wait for the **Native desktop packages** GitHub Actions workflow on the same commit. Each runner exercises the updater using an isolated test key, checks its installable package, and records the checked package's digest.
3. On the release Mac, install Minisign and keep the product-specific Tauri key at `~/Library/Application Support/Dust Wave Installer Release/updater.key`. The directory and key should be accessible only to the releasing user. Keep a secure backup of this key. The public half is in the Tauri configuration. Release signing uses Tauri CLI 2.13.0.
4. Run `node scripts/native/updater.mjs prepare RUN_ID dist/native/VERSION RELEASE_NOTES.md`. The destination should be new. This retrieves the tested Windows and Linux files from that successful source build, signs three update artifacts with the target version, verifies their detached signatures and assembles `latest.json` using Platform release-core. Write the changes for owners in the release notes file. Preparation appends the **Included app versions** table from the bundled recipes and writes `SHA256SUMS.txt` for the complete set.
5. Use `node scripts/native/updater.mjs verify dist/native/VERSION VERSION` on the prepared set and on a fresh download. Verification checks all assets, each signed filename and version, the public release URLs, checksums and all platform entries. Publish the complete set in [this repository's releases](https://github.com/aindaco1/dust-wave-installer/releases).

For a previous-version macOS rehearsal, `node scripts/native/updater.mjs sign-mac` signs the verified local archive before Windows and Linux are available. Build a local previous-version candidate using a Tauri configuration override for the loopback test feed. Isolate the test installation from the owner's installed app. The release build uses the pinned public GitHub HTTPS feed.

Keep the release commit checked out and run `node scripts/native/publish.mjs <release-directory>`. This command creates or resumes a GitHub draft, compares every uploaded asset with the local checksum and publishes the notes from the verified update manifest. The publisher targets the checked-out commit for a new `vVERSION` tag. Keep the signed update archive, platform installers, signatures and `latest.json` in the same release. To check the public result, download the assets to a fresh directory and run `node scripts/native/updater.mjs verify <download-directory> <version>`.

Reserve `vVERSION` for native releases. The optional source launcher uses `launcher-vVERSION` and creates a separate prerelease draft. Only a signed desktop release with a complete update feed should be marked latest.

## Source for earlier releases

The original download tags below point to the installation guide that accompanied each release. Use these commits to check out the corresponding installer source.

| Release | Source commit |
| --- | --- |
| 0.5.3 | [ae99942](https://github.com/aindaco1/dust-wave-installer/commit/ae99942a8967a7a2d9f72a64dd72c90698682e56) |
| 0.5.2 | [622a4fa](https://github.com/aindaco1/dust-wave-installer/commit/622a4fa5884eda2b9ffe76212882f6fb11881356) |
| 0.5.1 | [5bc2c1d](https://github.com/aindaco1/dust-wave-installer/commit/5bc2c1dea3378257360a1b0ee7701e782817d3d6) |
| 0.5.0 | [c76f5a3](https://github.com/aindaco1/dust-wave-installer/commit/c76f5a39e98f26e90fc679f454b62e40523d7a0c) |
| 0.3.1 | [84d027e](https://github.com/aindaco1/dust-wave-installer/commit/84d027e2e917699cfb78c9f69104a5bf62d401ac) |
| 0.3.0 | [ece2942](https://github.com/aindaco1/dust-wave-installer/commit/ece2942fa2bf366ac1c688a8673f42a43c27d71a) |

Versions 0.5.0 through 0.5.3 check the original `aindaco1/dust-wave-installer-releases` URL. Leave that repository name unused so GitHub keeps redirecting the update feed and existing asset links. Check both paths after publishing.

```sh
curl -fsSL https://github.com/aindaco1/dust-wave-installer/releases/latest/download/latest.json -o current.json
curl -fsSL https://github.com/aindaco1/dust-wave-installer-releases/releases/latest/download/latest.json -o previous.json
cmp current.json previous.json
```
