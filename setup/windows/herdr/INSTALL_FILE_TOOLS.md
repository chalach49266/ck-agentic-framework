# Install the Herdr file tools on this PC

CK can run this block from WSL after approving the port. It saves the current layout, keys, and any existing copies of the incoming mods before copying the port. The existing `mods/files` folder stays installed.

```bash
set -euo pipefail

port="$HOME/PhD_local/ck-agentic-framework/setup/windows/herdr"
live="$(wslpath "$(cmd.exe /c 'echo %USERPROFILE%' 2>/dev/null | tr -d '\r')")/.config/herdr-app"
backup="$live/file-tools-backups"
suffix=".bak-2026-12-10"
mods=(file-explorer file-editor editor-links git-diff project-search file-viewer gds-photonforge panels-fix-ck)

mkdir -p -- "$backup/mods"
for config in layouts/main-ck.json keys.json; do
  if [[ -e "$live/$config" && ! -e "$live/$config$suffix" ]]; then
    cp -a -- "$live/$config" "$live/$config$suffix"
  fi
done
for mod in "${mods[@]}"; do
  if [[ -d "$live/mods/$mod" && ! -e "$backup/mods/$mod$suffix" ]]; then
    cp -a -- "$live/mods/$mod" "$backup/mods/$mod$suffix"
  fi
done

for mod in "${mods[@]}"; do
  mkdir -p -- "$live/mods/$mod"
  cp -a -- "$port/mods/$mod/." "$live/mods/$mod/"
done
cp -- "$port/layouts/main-ck.json" "$live/layouts/main-ck.json"
cp -- "$port/keys.json" "$live/keys.json"
```

Select `main-ck` in Herdr. It loads Files, the Project Search panel, and the file link handlers. The first backup is kept if the block is run again.

## Files and Changes buttons in the tab bar

Herdr's first-run welcome has a page "Choose your panels". If no panel is turned on there, it saves an empty
`workspace.panels` list and the tab bar shows no Files or Changes button (project-search later adds only `search`).
Herdr keeps this list in memory and writes it back, so editing `shared.json` does not stick. The `panels-fix-ck` mod
sets it from inside Herdr: copy `mods/panels-fix-ck`, then, with the Herdr window open, run

```
herdr-app do mod.open --name panels-fix-ck
herdr-app do mod.open --name panels-fix-ck
```

The first call turns on Files and Changes (other panels stay) and shows the old and new list; the second closes it.
`setup/windows/setup.cmd` does both steps.

## Programs

- The port uses the user-local Python and its Jupyter launcher under `AppData/Local/Programs/Python/Python312`. It uses Git for Windows for shell file operations and the existing Windows Chrome for HTML snapshots.
- The Poppler paths are together at the top of `mods/file-editor/preview.js`. They point to the WinGet package directory installed on this PC.
- PowerPoint and other Office previews require `soffice.com`. WinGet returned “No applicable installer found” at user scope. The configured location is the user-local `AppData/Local/Programs/LibreOffice/program/soffice.com`. If CK installs LibreOffice in a different approved location, update the `SOFFICE` constant in both converter copies before copying them.
- The layout viewer inherits `SIMCLOUD_APIKEY` from the Windows process when supplied. Tidy3D resolves its own config. A Windows app launched from WSL can inherit that variable through a `SIMCLOUD_APIKEY/w` entry in `WSLENV`. The default `PF_PDK_REPOS` path points to the Device Fabrication PDK folder.

## Shortcut clashes

| Key | Windows behavior |
| --- | --- |
| Ctrl+Shift+F | Project Search in the layout. Terminal find takes precedence inside a terminal. Ctrl+Alt+Shift+F opens Project Search from a terminal. |
| Ctrl+Shift+V | Preview in File Editor. Paste in the terminal. |
| Ctrl+Shift+X | Strikethrough in File Editor. Close pane outside the editor. |
| Alt+Up / Alt+Down | Search history in Project Search and move lines in File Editor. Select agents outside those mods. |
| Ctrl+Z | Undo in Files. Ctrl+Alt+Z is the global Files undo, which keeps plain Ctrl+Z available to the editor and terminal. |

The Mac aliases for editor close and preview each map to a single Ctrl binding.
