# Herdr file tools (Mac, 2026-12-07 to 12-10)

Herdr can now open any file the way an editor or a layout tool does. These files are an exact copy of the
Mac's `~/.config/herdr-app` on 2026-12-10. The Mac installer (`setup/mac/setup.sh`) copies them when they are
missing; it never overwrites a file that is already there.

## What is in `setup/mac/herdr/`

| Mod | What it does | From |
|---|---|---|
| `file-explorer` | Files panel. Double-click or Enter opens a file. Office, notebook and layout files go through converters (`convert.js`); GDS/OASIS opens in PhotonForge (`pf-open.js`). | herdr-powertools (Apache-2.0), changed |
| `file-editor` | Editor pane, Markdown preview, HTML preview (`html-preview.py`, headless Chromium). | herdr-powertools |
| `editor-links` | ⌘-click a file path in a terminal: open it in the editor. | herdr-powertools |
| `git-diff` | Changes panel and diffs. Adds a global ⌘Z undo. | herdr-powertools |
| `project-search` | Search across the project (ripgrep). | herdr-powertools |
| `file-viewer` | ⌘-click a notebook or Office file (.ipynb, .pptx, .docx, .xlsx, ...) path: open a converted preview. | chalach (`herdr-file-viewer`) |
| `gds-photonforge` | ⌘-click a `.gds`/`.gds2`/`.oas` path: open it in PhotonForge LiveViewer in the browser. | chalach |
| `layouts/ck-main.json` | The `ck-main` layout with the Files and Search panels and `link_handlers: file-viewer, gds-photonforge, editor-links`. | |
| `keys.json` | Keys of file-explorer, file-editor and project-search merged in. | |

## PhotonForge GDS viewer

- `gds-photonforge/pf_open.py open <file> <state dir>` stops the previous viewer, starts a new one in the
  background (it stops itself after 4 hours), and prints `PDK: ...` and then the URL. `open.js` opens the URL in the
  browser and shows a toast with the PDK line. `file-explorer/pf-open.js` is a copy of `open.js` and must stay identical.
- **Layer names and colours.** Each file gets the layer map that names most of its layers. On a tie, the earlier
  source in this list wins:
  1. `LAYER_X = (n, d)  # comment` lines (or `X: Layer = (n, d)`) in the `.py` files in the GDS's folder, or else the
     folder above it;
  2. a KLayout `.lyp` file next to the GDS;
  3. the PhotonForge PDKs Luxtelligence LNOI400 and LTOI300, and SiEPIC EBeam Si and SiN, loaded from their source
     clones under `$PF_PDK_REPOS` (default `~/PhD_local/Device Fabrication/Photonics_Ecosystem/repos`);
  4. gdsfactory's generic `layers.lyp`.

  A layer that no map knows is shown as `n/d`.
- **Tidy3D key.** PhotonForge will not import without the Tidy3D key. Herdr starts programs without the login shell's
  settings, so `pf_open.py` reads `SIMCLOUD_APIKEY` from `zsh` (`~/.zshenv`) when it is missing. The key is never
  written anywhere.

## Programs the mods expect on a Mac

| Program | Path in the mods | Used for |
|---|---|---|
| Python with PhotonForge, gdstk, gdsfactory | `/opt/anaconda3/envs/gdsfactory/bin/python` | GDS viewer, layout previews |
| Python, Jupyter | `/opt/anaconda3/bin/python`, `/opt/anaconda3/bin/jupyter` | notebook → Markdown |
| LibreOffice | `/opt/homebrew/bin/soffice` | .pptx/.docx/.xlsx → PDF |
| ripgrep, pdfinfo, pdftoppm | `~/.local/bin/rg`, `pdfinfo`, `pdftoppm` (links to Homebrew and Anaconda) | search, PDF pages |
| Chromium | `~/.local/bin/chromium`, a wrapper that runs Puppeteer's `chrome-headless-shell` | HTML preview |

Herdr's program PATH does not include `/opt/homebrew/bin` or Anaconda. That is why the mods use full paths and the
`~/.local/bin` links. The `chromium` wrapper is:

```sh
#!/bin/sh
exec "$HOME/.cache/puppeteer/chrome-headless-shell/mac_arm-131.0.6778.204/chrome-headless-shell-mac-arm64/chrome-headless-shell" "$@"
```

Check each mod after installing: `herdr-app check ~/.config/herdr-app/mods/<mod>`.

## Porting to the Windows PC (done 2026-12-10)

The port is in `setup/windows/herdr/`; `setup/windows/herdr/INSTALL_FILE_TOOLS.md` has the install steps, the PC program paths and the key clashes. Office previews need LibreOffice (portable copy). The JavaScript is the same on both machines, but the
program paths are the Mac's. A port on the PC needs these changes:

1. Copy the seven mod folders into `%USERPROFILE%\.config\herdr-app\mods\`. Add the Files and Search blocks and the
   `link_handlers` from `setup/mac/herdr/layouts/ck-main.json` to `main-ck.json`, and merge the keys (use Ctrl
   where the Mac uses ⌘).
2. `gds-photonforge/open.js` and `file-explorer/pf-open.js`: point `PYTHON` at the PC's Python that has PhotonForge.
   Open the URL with `cmd /c start "" <url>` instead of `/usr/bin/open`. `isLayout` accepts only `/...` paths, so
   allow `C:\...` paths too.
3. `pf_open.py`: on Windows there is no `zsh`. Take `SIMCLOUD_APIKEY` from the user's environment variables, or
   PhotonForge's own config. Replace `/bin/ps` in `stop_previous` with a Windows check (`tasklist`), or skip the
   check. Set `PF_PDK_REPOS` to wherever the PDK clones are on the PC.
4. `file-explorer/convert.js` and `file-editor/html-preview.py`: soffice, jupyter, pdftoppm and Chromium paths
   for Windows.
5. Run `herdr-app check` on each mod, then open one `.gds`, one `.pptx`, one `.ipynb` and one `.html` file.
