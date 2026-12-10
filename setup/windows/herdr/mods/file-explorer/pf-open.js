// Opens a local GDS/OASIS file in PhotonForge LiveViewer in the browser (pf_open.py).
// The same file is in gds-photonforge and file-explorer (a mod imports from its own folder only).
import { appHome, exec, home, notify, closeOverlay } from "herdr";

const PYTHON = `${home()}/AppData/Local/Programs/Python/Python312/python.exe`;
const CMD = "C:/Windows/System32/cmd.exe";

export const isLayout = (path) => /^(?:\/(?!\/)|[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+[\\/]).*\.(gds2?|oas)$/i.test(path ?? "");

export async function openInPhotonForge(path) {
  const name = path.split(/[\\/]/).pop();
  const toast = notify({ title: "Opening in PhotonForge", body: name, timeout: 30000 });
  try {
    const script = `${appHome()}/mods/gds-photonforge/pf_open.py`;
    const r = await exec(PYTHON, ["-I", "-X", "utf8", script, "open", path, `${appHome()}/data/gds-photonforge`], { timeout: 60000 });
    const lines = r.stdout.trim().split(/\r?\n/);
    const url = lines.pop(), pdk = lines.find(line => line.startsWith("PDK: "));
    if (r.code !== 0 || !/^http:\/\/localhost:\d+$/.test(url)) throw new Error(r.stderr.trim().split(/\r?\n/).pop() || "PhotonForge did not start");
    const opened = await exec(CMD, ["/d", "/c", "start", "", url], { cwd: home() });
    if (opened.code !== 0) throw new Error(opened.stderr.trim() || "The default browser did not start");
    // Which layer map named the layers (pf_open.py picks the best match from all PDKs).
    if (pdk) notify({ title: `“${name}” in PhotonForge`, body: pdk.slice(5), timeout: 8000 });
  } catch (error) {
    notify({ title: `Could not open “${name}” in PhotonForge`, body: String(error?.message ?? error), level: "error" });
  } finally {
    closeOverlay(toast);
  }
}
