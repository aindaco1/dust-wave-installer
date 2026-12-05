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

The Native desktop packages workflow builds and installs the x64 Windows NSIS executable and the amd64 Debian package, then starts each installed runtime without system developer tools on its search path. Each installed package also runs its own Wrangler against a synthetic local token fixture. The default Windows build is unsigned. Standard WebView2 components may be installed by NSIS on Windows. The Debian package declares the system WebKitGTK dependencies.
