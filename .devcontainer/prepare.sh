#!/bin/sh
set -eu

# Local dev-container runners sometimes mount the parent as root-owned.
state="$(dirname "$PWD")/.dust-wave-installer"
if [ ! -d "$state" ] && [ ! -w "$(dirname "$state")" ]; then
  sudo install -d -m 700 -o "$(id -u)" -g "$(id -g)" "$state"
fi

git submodule update --init --recursive
npm ci
