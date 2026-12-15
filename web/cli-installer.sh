#!/usr/bin/env bash
set -euo pipefail
umask 077

BUNDLE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_DIR="${VEYRA_INSTALL_DIR:-$HOME/.local/share/veyra-client}"
BIN_DIR="${VEYRA_BIN_DIR:-$HOME/.local/bin}"
BIN_NAME="${VEYRA_BIN_NAME:-veyra-client}"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Node.js 22+ and npm are required. Install Node.js, then run this installer again." >&2
  exit 1
fi
NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Node.js 22+ is required (found $(node -v))." >&2
  exit 1
fi
if [ ! -f "$BUNDLE_DIR/package.json" ] || [ ! -f "$BUNDLE_DIR/.env" ]; then
  echo "This installer must be run from the extracted VEYRA download." >&2
  exit 1
fi
if [ -e "$INSTALL_DIR" ]; then
  echo "Refusing to overwrite the existing installation at $INSTALL_DIR." >&2
  echo "Choose a new VEYRA_INSTALL_DIR or safely back up and move the old directory first." >&2
  exit 1
fi
if [ -e "$BIN_DIR/$BIN_NAME" ] && [ ! -L "$BIN_DIR/$BIN_NAME" ]; then
  echo "Refusing to replace the existing command $BIN_DIR/$BIN_NAME." >&2
  echo "Choose another name with VEYRA_BIN_NAME, such as veyra-client." >&2
  exit 1
fi

created_install=0
cleanup_on_error() {
  status=$?
  if [ "$status" -ne 0 ] && [ "$created_install" -eq 1 ]; then
    rm -rf "$INSTALL_DIR"
  fi
  exit "$status"
}
trap cleanup_on_error EXIT

mkdir -p "$(dirname "$INSTALL_DIR")" "$INSTALL_DIR"
created_install=1
cp -R "$BUNDLE_DIR"/. "$INSTALL_DIR"/
chmod 700 "$INSTALL_DIR"
chmod 600 "$INSTALL_DIR/.env"
chmod +x "$INSTALL_DIR/bin/veyra.js" "$INSTALL_DIR/install.sh"

printf 'Installing VEYRA dependencies from the lockfile…\n'
(cd "$INSTALL_DIR" && npm ci --no-audit --no-fund)

mkdir -p "$BIN_DIR"
if [ -L "$BIN_DIR/$BIN_NAME" ]; then
  existing_target="$(readlink "$BIN_DIR/$BIN_NAME")"
  if [ "$existing_target" != "$INSTALL_DIR/bin/veyra.js" ]; then
    echo "Refusing to replace the existing symlink $BIN_DIR/$BIN_NAME -> $existing_target." >&2
    echo "Choose another command name with VEYRA_BIN_NAME." >&2
    exit 1
  fi
else
  ln -s "$INSTALL_DIR/bin/veyra.js" "$BIN_DIR/$BIN_NAME"
fi

created_install=0
trap - EXIT
printf '\nVEYRA CLI installed at %s\n' "$INSTALL_DIR"
printf 'Run: %s/%s\n' "$BIN_DIR" "$BIN_NAME"
printf 'The downloaded provider key is stored in %s/.env (permissions 600). Keep it private.\n' "$INSTALL_DIR"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) printf 'Add %s to your PATH to use %s from any terminal.\n' "$BIN_DIR" "$BIN_NAME" ;;
esac
