#!/bin/sh
# macOS and Linux counterpart of deploy.cmd: the same scripts/deploy.ps1, run by PowerShell 7 (brew install powershell).
command -v pwsh >/dev/null 2>&1 || { echo 'deploy.sh needs PowerShell 7: brew install powershell' >&2; exit 1; }
exec pwsh -NoProfile -File "$(dirname "$0")/scripts/deploy.ps1" "$@"
