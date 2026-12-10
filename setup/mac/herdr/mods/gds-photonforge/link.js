// ⌘-click a GDS/OASIS path in a terminal: open it in PhotonForge LiveViewer (browser).
import { isLayout, openInPhotonForge } from "./open.js";

export async function handleLink({ link, source }) {
  if (link.kind !== "file" || source?.machine || !isLayout(link.path)) return "pass";
  openInPhotonForge(link.path);
  return "handled";
}
