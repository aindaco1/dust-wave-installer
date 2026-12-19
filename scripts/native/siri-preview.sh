#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
platform="${PLATFORM:-$PWD/shared/dust-wave-platform}"
stage="$(node "$platform/scripts/build-mac-intent-object.mjs" InstallerSetup 13.5 \
    src-tauri/siri/SetupIntent.swift src-tauri/siri/Host.h ShowSetupIntent ShowInstallerBlockerIntent ShowDeploymentStatusIntent)"
echo "Siri development stage $stage"
# The caller may reuse an isolated cache. Never touch production bundle output.
export CARGO_TARGET_DIR="${INSTALLER_PREVIEW_CACHE:-$stage/cargo}"
export MACOSX_DEPLOYMENT_TARGET=13.5
export TAURI_CONFIG='{"identifier":"xyz.dustwave.installer.siripilot","productName":"InstallerPilot"}'
cargo rustc --locked --manifest-path src-tauri/Cargo.toml --bin dust-wave-installer \
    --features tauri/custom-protocol -- --cfg dustwave_siri_preview \
    -C "link-arg=$stage/Intents.o" -L "native=$(cat "$stage/swift-library-path.txt")" \
    -L native=/usr/lib/swift -C link-arg=-Wl,-rpath,/usr/lib/swift
npm exec --yes --package=@tauri-apps/cli@2.13.0 -- tauri bundle --debug --bundles app \
    --no-sign --config "$TAURI_CONFIG"
app="$CARGO_TARGET_DIR/debug/bundle/macos/InstallerPilot.app"
ditto --norsrc --noextattr "$stage/Metadata.appintents" "$app/Contents/Resources/Metadata.appintents"
node "$platform/scripts/check-siri-preview.mjs" --new "$app" 13.5 ShowSetupIntent ShowInstallerBlockerIntent ShowDeploymentStatusIntent
echo "$app"
