import { panes, run, setShared } from "herdr";
import { convert, reportPreviewError } from "./convert.js";

/** @type {import("herdr").HandleLink} */
export async function handleLink({ link, source }) {
  if (link.kind !== "file" || !link.path || source.machine || !source.tab) return "pass";
  const tab = source.tab;
  if (!panes().some(pane => pane.tab === tab)) return "pass";

  try {
    const path = await convert(link.path);
    if (!path) return "pass";

    const here = panes().filter(pane => pane.tab === tab);
    const editor = here.find(pane => pane.mod === "file-editor");
    const beside = here.find(pane => pane.pane === source.pane) ?? here[0];
    if (!beside) return "handled";

    setShared("file-editor.open", { tab, path, on: null, at: Date.now(), select: null });
    if (editor) run("pane.focus", { pane: editor.pane });
    else run("pane.split", { pane: beside.pane, direction: "right", mod: "file-editor", props: { tab } });
  } catch (error) {
    reportPreviewError(link.path, error);
  }
  return "handled";
}
