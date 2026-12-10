import { appHome, checking, closeOverlay, exec, notify } from "herdr";
import { createHash } from "crypto";
import { basename, join } from "path";

const SUPPORTED = /\.(ipynb|pptx|ppt|docx|doc|xlsx|xls|odp|odt|ods)$/i;
const SOFFICE = "/opt/homebrew/bin/soffice";
const JUPYTER = "/opt/anaconda3/bin/jupyter";
const PYTHON = "/opt/anaconda3/bin/python";
// Leave time for cleanup and pane routing before Herdr's link handler deadline.
const CONVERSION_LIMIT = 25_000;
const CLEANUP_LIMIT = 2_000;

const STAMP = `[ -f "$1" ] || exit 0
exec /usr/bin/stat -L -f '%z %.9Fm' "$1"`;

const PRUNE_CACHE = String.raw`
[ ! -L "$1" ] && [ ! -L "$(/usr/bin/dirname "$1")" ] || exit 0
cd -P -- "$1" 2>/dev/null || exit 0
exec /usr/bin/find -E -P . -mindepth 1 -maxdepth 1 -type d \
  \( -regex '\./[0-9a-f]{64}' -mtime +30 -o -name '.convert.*' -mtime +1 \) \
  -exec /bin/chmod -R -P u+w '{}' ';' -exec /bin/rm -rf -- '{}' ';'
`;

function cacheRoot() {
  return join(appHome(), "data", "file-viewer");
}

const cachePruned = checking() ? Promise.resolve() : exec(
  "/bin/sh",
  ["-c", PRUNE_CACHE, "file-viewer-prune", cacheRoot()],
  { timeout: CLEANUP_LIMIT },
).catch(() => {});

// nbconvert uses notebook-supplied names when writing extracted media. Let it name
// output images itself, and require attachment names to stay inside its output directory.
const STAGE_NOTEBOOK = String.raw`
import sys
import nbformat

source, destination = sys.argv[1:]
notebook = nbformat.read(source, as_version=4)
for cell in notebook.cells:
    for output in cell.get("outputs", []):
        output.get("metadata", {}).pop("filename", None)
    for name in cell.get("attachments", {}):
        if name in {"", ".", ".."} or "/" in name or "\\" in name:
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
  const match = SUPPORTED.exec(path);
  if (!match || !path.startsWith("/")) return null;

  const deadline = Date.now() + CONVERSION_LIMIT;
  /** @param {string} command @param {string[]} args @param {string} [cwd] */
  const run = (command, args, cwd) => {
    const timeout = deadline - Date.now();
    if (timeout <= 0) throw new Error("Preview conversion timed out");
    return exec(command, args, { cwd, timeout });
  };
  /** @param {string} command @param {string[]} args @param {string} [cwd] @param {string[]} [env] */
  const checked = async (command, args, cwd, env) => {
    const result = env ? await run("/usr/bin/env", [...env, command, ...args], cwd) : await run(command, args, cwd);
    if (result.code !== 0) {
      const detail = result.stderr.trim().split("\n").pop();
      throw new Error(detail || `${basename(command)} exited with status ${result.code}`);
    }
    return result.stdout.trim();
  };

  const stamp = () => checked("/bin/sh", ["-c", STAMP, "file-viewer-stat", path]);
  const original = await stamp();
  if (!original) return null;

  const notebook = match[1].toLowerCase() === "ipynb";
  const name = basename(path).slice(0, -match[0].length) + (notebook ? ".md" : ".pdf");
  const root = cacheRoot();
  const key = String(createHash("sha256").update(JSON.stringify([path, original])).digest("hex"));
  const cached = join(root, key);
  const preview = join(cached, name);
  /** @param {string} file */
  const exists = async file => (await run("/bin/test", [notebook ? "-f" : "-s", file])).code === 0;
  await cachePruned;
  if (await exists(preview)) return preview;

  const tools = notebook ? [JUPYTER, PYTHON] : [SOFFICE];
  for (const tool of tools) {
    if ((await run("/bin/test", ["-x", tool])).code !== 0) {
      throw new Error(`Required converter is missing or cannot run at ${tool}`);
    }
  }

  await checked("/bin/mkdir", ["-p", root]);
  const work = await checked("/usr/bin/mktemp", ["-d", join(root, ".convert.XXXXXXXX")]);
  const out = join(work, key);
  const built = join(out, name);
  const toast = notify({ title: "Converting for File Editor", body: basename(path), timeout: CONVERSION_LIMIT });

  try {
    await checked("/bin/mkdir", [out]);
    if (notebook) {
      await checked(PYTHON, ["-I", "-B", "-c", STAGE_NOTEBOOK, path, join(work, "notebook.ipynb")]);
      await checked(JUPYTER, ["nbconvert", "--to", "markdown", "--output", "preview", "--output-dir", out,
        "--ExecutePreprocessor.enabled=False", "--ExtractAttachmentsPreprocessor.use_separate_dir=True",
        "notebook.ipynb"], work, [`TMPDIR=${work}`, "JUPYTER_NO_CONFIG=1", "PYTHONDONTWRITEBYTECODE=1"]);
      if (name !== "preview.md") await checked("/bin/mv", [join(out, "preview.md"), built]);
    } else {
      // Keep LibreOffice's working copy and profile away from the original document.
      const document = join(work, basename(path));
      await checked("/bin/cp", [path, document]);
      const profile = join(work, "profile").split("/").map(encodeURIComponent).join("/");
      await checked(SOFFICE, [`-env:UserInstallation=file://${profile}`,
        "--headless", "--convert-to", "pdf", "--outdir", out, document], work, [`TMPDIR=${work}`]);
    }

    if (!await exists(built)) throw new Error("The converter did not produce a preview");
    if (await stamp() !== original) throw new Error("The source changed during conversion. Open it again.");

    await checked("/bin/chmod", ["a-w", built]);
    // Move the completed directory into the cache root. Another click can win the same key.
    const publish = await run("/bin/mv", ["-n", out, `${root}/`]);
    if (!await exists(preview)) throw new Error(publish.stderr.trim() || "Could not save the preview in the cache");
    // The move needs a writable directory on macOS. Lock it afterward to block atomic saves.
    await checked("/bin/chmod", ["a-w", cached]);
    return preview;
  } finally {
    closeOverlay(toast);
    await exec("/bin/rm", ["-rf", "--", work], { timeout: CLEANUP_LIMIT }).catch(() => {});
  }
}
