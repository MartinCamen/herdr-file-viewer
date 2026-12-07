// file-viewer: Cmd-clicked file paths open in a pane to the right of the terminal.
import { readTextFile, shared, setShared, panes, run } from "herdr";
import { VIEWER, requestKey, nextRequest, isViewableText, findViewerPane } from "./lib.js";

async function readViewable(path) {
  try {
    const text = await readTextFile(path);
    return isViewableText(text);
  } catch {
    return false;
  }
}

/** @param {import("herdr").LinkClick} click */
export async function handleLink({ link, source }) {
  const local = link.kind === "file" && link.path && source.machine === null && source.tab;
  if (!local || !(await readViewable(link.path))) return "pass";
  const key = requestKey(source.tab);
  setShared(key, nextRequest(shared(key), link.path, link.line ?? null));
  if (!findViewerPane(panes(), source.tab)) {
    run("pane.split", { direction: "right", pane: source.pane, mod: VIEWER, props: { tab: source.tab } });
  }
  return "handled";
}
