#!/bin/sh
# The release build fills in the version and SHA-256 of each packaged binary.
set -eu

install_vibediff() {
  umask 077
  version='@VERSION@'
  case "$(uname -s)" in
    Linux) os=linux ;;
    Darwin) os=darwin ;;
    *) echo "VibeDiff supports Linux and macOS." >&2; exit 1 ;;
  esac
  case "$(uname -m)" in
    x86_64|amd64) arch=x64 ;;
    arm64|aarch64) arch=arm64 ;;
    *) echo "VibeDiff requires x64 or arm64." >&2; exit 1 ;;
  esac
  platform="$os-$arch"
  case "$platform" in
    # @DIGESTS@
    *) echo "No VibeDiff build for $platform." >&2; exit 1 ;;
  esac

  prefix="$HOME/.local/share/vibediff"
  mkdir -p "$prefix"
  stage=$(mktemp -d "$prefix/.setup-XXXXXXXX")
  trap 'rm -rf "$stage"' EXIT
  trap 'exit 1' HUP INT TERM
  archive="$stage/release.tar.gz"
  url="https://github.com/kimpers/vibediff/releases/download/v$version/vibediff-$platform.tar.gz"
  curl -fsSL --retry 2 --max-time 180 -o "$archive" "$url"
  if command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum < "$archive")
  else
    actual=$(shasum -a 256 < "$archive")
  fi
  if [ "${actual%% *}" != "$expected" ]; then
    echo "VibeDiff package checksum mismatch. Nothing was installed." >&2
    exit 1
  fi
  tar -xzf "$archive" -C "$stage"
  "$stage/vibediff" install --digest "sha256:$expected" "$@"
}

install_vibediff "$@"
