// file-viewer: Cmd-clicked file paths open in a pane to the right of the terminal.
import { readTextFile, shared, setShared, panes, run } from "herdr";
import { VIEWER, requestKey, nextRequest, isViewableText, findViewerPane, canOpenHere } from "./lib.js";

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
  if (!canOpenHere(link, source) || !(await readViewable(link.path))) return "pass";
  const key = requestKey(source.tab);
  setShared(key, nextRequest(shared(key), link.path, link.line ?? null));
  return showViewer(source) ? "handled" : "pass";
}

function showViewer(source) {
  const sourcePane = panes().find((pane) => pane.pane === source.pane);
  if (findViewerPane(panes(), source.tab)) {
    if (sourcePane?.zoomed) run("pane.zoom", { pane: source.pane });
    return true;
  }
  run("pane.split", { direction: "right", pane: source.pane, mod: VIEWER, props: { tab: source.tab } });
  return Boolean(findViewerPane(panes(), source.tab));
}
