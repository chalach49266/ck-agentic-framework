// One-time fix (CK, 2026-12-13): the PC's welcome left "workspace.panels" empty, so the
// tab bar had no Files or Changes button. Opening this mod once turns both on, keeps
// any other panel (search), and shows the result. Open it with: mod.open {name: "panels-fix-ck"}.

import { View, div } from "gpui-kit";
import { shared, setShared, theme } from "herdr";

export default class PanelsFix extends View {
  init(_props, cx) {
    const now = shared("workspace.panels");
    const list = Array.isArray(now) ? now : [];
    const next = ["files", "changes", ...list.filter((x) => x !== "files" && x !== "changes")];
    setShared("workspace.panels", next);
    this.msg = `panels: ${JSON.stringify(list)} -> ${JSON.stringify(next)}`;
  }

  render(cx) {
    const t = theme();
    return div().id("panels-fix-ck").size_full().p(12).bg(t.popover).text_color(t.foreground).child(this.msg ?? "");
  }
}
