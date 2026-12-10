import { appHome, checking, closeOverlay, exec, home, notify } from "herdr";
import { createHash } from "crypto";
import { mkdir } from "fs/promises";
import { sh } from "./sh.js";

const PYTHON_HOME = `${home()}/AppData/Local/Programs/Python/Python312`;
const PYTHON = `${PYTHON_HOME}/python.exe`;
const JUPYTER = `${PYTHON_HOME}/Scripts/jupyter.exe`;
const SOFFICE = `${home()}/AppData/Local/Programs/LibreOffice/program/soffice.com`;

const SUPPORTED = /\.(ipynb|pptx|ppt|docx|doc|xlsx|xls|odp|odt|ods)$/i;
const WINDOWS_ABSOLUTE = /^(?:[a-z]:\/|\/\/[^/]+\/[^/]+\/)/i;
// Leave time for cleanup and pane routing before Herdr's link handler deadline.
const CONVERSION_LIMIT = 25_000;
const CLEANUP_LIMIT = 2_000;

const STAMP = `[ -f "$1" ] || exit 0
exec stat -L -c '%s %y %z' -- "$1"`;

const PRUNE_CACHE = String.raw`
[ ! -L "$1" ] && [ ! -L "$(dirname "$1")" ] || exit 0
cd -P -- "$1" 2>/dev/null || exit 0
exec find -P . -regextype posix-extended -mindepth 1 -maxdepth 1 -type d \
  \( -regex '\./[0-9a-f]{64}' -mtime +30 -o -name '.convert.*' -mtime +1 \) \
  -exec chmod -R u+w '{}' ';' -exec rm -rf -- '{}' ';'
`;

const basename = path => path.split(/[\\/]/).pop();
const files = (args, options) => sh(["-c", 'exec "$@"', "file-viewer", ...args], options);

function cacheRoot() {
  return `${appHome().replaceAll("\\", "/")}/data/file-viewer`;
}

const cachePruned = checking() ? Promise.resolve() : sh(
  ["-c", PRUNE_CACHE, "file-viewer-prune", cacheRoot()],
  { timeout: CLEANUP_LIMIT },
).catch(() => {});

// nbconvert uses notebook-supplied names when writing extracted media. Let it name
// output images itself, and require attachment names to stay inside its output directory.
const STAGE_NOTEBOOK = String.raw`
import re
import sys
from pathlib import PureWindowsPath
import nbformat

source, destination = sys.argv[1:]
notebook = nbformat.read(source, as_version=4)
for cell in notebook.cells:
    for output in cell.get("outputs", []):
        output.get("metadata", {}).pop("filename", None)
    for name in cell.get("attachments", {}):
        if not name or name.endswith((".", " ")) or PureWindowsPath(name).is_reserved() or re.search(r'[<>:"/\\|?*\x00-\x1f]', name):
            raise ValueError("A notebook attachment has an invalid filename")
nbformat.write(notebook, destination)
`;

/** @param {string} path */
export function canConvert(path) {
  return SUPPORTED.test(path);
}

/** @param {string} path @param {unknown} error */
export function reportPreviewError(path, error) {
  notify({
    title: `Could not preview “${basename(path)}”`,
    body: error instanceof Error ? error.message : String(error),
    level: "error",
  });
}

/** Convert a local regular file. Unsupported or missing paths return null. @param {string} path */
export async function convert(path) {
  path = path.replaceAll("\\", "/");
  const match = SUPPORTED.exec(path);
  if (!match || !WINDOWS_ABSOLUTE.test(path)) return null;

  const deadline = Date.now() + CONVERSION_LIMIT;
  const options = cwd => {
    const timeout = deadline - Date.now();
    if (timeout <= 0) throw new Error("Preview conversion timed out");
    return { cwd, timeout };
  };
  const checked = async (promise, command) => {
    const result = await promise;
    if (result.code !== 0) {
      const detail = result.stderr.trim().split(/\r?\n/).pop();
      throw new Error(detail || `${basename(command)} exited with status ${result.code}`);
    }
    return result.stdout.trim();
  };

  const fileOp = (command, ...args) => files([command, ...args], options());
  const fsChecked = (command, ...args) => checked(fileOp(command, ...args), command);
  const stamp = () => checked(sh(["-c", STAMP, "file-viewer-stat", path], options()), "stat");
  const original = await stamp();
  if (!original) return null;

  const notebook = match[1].toLowerCase() === "ipynb";
  const name = basename(path).slice(0, -match[0].length) + (notebook ? ".md" : ".pdf");
  const root = cacheRoot();
  const key = String(createHash("sha256").update(JSON.stringify([path, original])).digest("hex"));
  const cached = `${root}/${key}`;
  const preview = `${cached}/${name}`;
  /** @param {string} file */
  const exists = async file => (await fileOp("test", notebook ? "-f" : "-s", file)).code === 0;
  await cachePruned;
  if (await exists(preview)) return preview;

  const tools = notebook ? [JUPYTER, PYTHON] : [SOFFICE];
  for (const tool of tools) {
    if ((await fileOp("test", "-x", tool)).code !== 0) {
      throw new Error(`Required converter is missing or cannot run at ${tool}`);
    }
  }

  await mkdir(root, { recursive: true });
  const work = await fsChecked("mktemp", "-d", `${root}/.convert.XXXXXXXX`);
  const out = `${work}/${key}`;
  const built = `${out}/${name}`;
  const tempEnv = [`TEMP=${work}`, `TMP=${work}`, `TMPDIR=${work}`];
  const toast = notify({ title: "Converting for File Editor", body: basename(path), timeout: CONVERSION_LIMIT });

  try {
    await fsChecked("mkdir", "--", out);
    if (notebook) {
      await checked(exec(PYTHON, ["-I", "-B", "-X", "utf8", "-c", STAGE_NOTEBOOK, path, `${work}/notebook.ipynb`], options()), PYTHON);
      await checked(files(["env", ...tempEnv, "JUPYTER_NO_CONFIG=1", "PYTHONDONTWRITEBYTECODE=1",
        JUPYTER, "nbconvert", "--to", "markdown", "--output", "preview", "--output-dir", out,
        "--ExecutePreprocessor.enabled=False", "--ExtractAttachmentsPreprocessor.use_separate_dir=True",
        "notebook.ipynb"], options(work)), JUPYTER);
      if (name !== "preview.md") await fsChecked("mv", "--", `${out}/preview.md`, built);
    } else {
      // Keep LibreOffice's working copy and profile away from the original document.
      const document = `${work}/${basename(path)}`;
      await fsChecked("cp", "--", path, document);
      const profile = `${work}/profile`.split("/").map((part, i) => i ? encodeURIComponent(part) : part).join("/");
      const profileUrl = profile.startsWith("//") ? `file:${profile}` : `file:///${profile}`;
      await checked(files(["env", ...tempEnv, SOFFICE, `-env:UserInstallation=${profileUrl}`,
        "--headless", "--convert-to", "pdf", "--outdir", out, document], options(work)), SOFFICE);
    }

    if (!await exists(built)) throw new Error("The converter did not produce a preview");
    if (await stamp() !== original) throw new Error("The source changed during conversion. Open it again.");

    // Publish the whole directory. Another click can win the same key.
    const publish = await fileOp("mv", "-T", "-n", "--", out, cached);
    if (!await exists(preview)) throw new Error(publish.stderr.trim() || "Could not save the preview in the cache");
    return preview;
  } finally {
    closeOverlay(toast);
    await files(["rm", "-rf", "--", work], { timeout: CLEANUP_LIMIT }).catch(() => {});
  }
}
