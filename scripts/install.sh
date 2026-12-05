#!/usr/bin/env bash
set -euo pipefail

echo "Installing NexusCode CLI..."
REPO_DIR="${NEXUS_INSTALL_DIR:-$HOME/.nexuscode/repo}"
mkdir -p "$(dirname "$REPO_DIR")"

if [ -d "$REPO_DIR/.git" ]; then
  git -C "$REPO_DIR" pull --ff-only
else
  git clone --depth 1 https://github.com/yjj1147774015/nexus-code.git "$REPO_DIR"
fi

cd "$REPO_DIR"
pnpm install --frozen-lockfile
pnpm build

mkdir -p "$HOME/.local/bin"
cat > "$HOME/.local/bin/nexus" << EOF
#!/usr/bin/env bash
exec node "$REPO_DIR/apps/server/dist/cli.js" "\$@"
EOF
chmod +x "$HOME/.local/bin/nexus"

echo "NexusCode CLI installed to $HOME/.local/bin/nexus"
echo "Run: nexus doctor   or   nexus start"
