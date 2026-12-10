// file-viewer: pure helpers, kept free of the "herdr" module so node --test can load them.

export const VIEWER = "file-viewer";

const LANGUAGES = {
  php: "php", js: "javascript", mjs: "javascript", cjs: "javascript", ts: "typescript", tsx: "tsx",
  jsx: "jsx", json: "json", md: "markdown", go: "go", py: "python", rb: "ruby", rs: "rust",
  sh: "bash", zsh: "bash", bash: "bash", yml: "yaml", yaml: "yaml", toml: "toml", css: "css",
  scss: "scss", html: "html", sql: "sql", swift: "swift",
};

/** @typedef {{file: string, line: number | null, seq: number}} Request */
/** @typedef {{kind: "@" | "+" | "-" | " " | "", number?: number, text: string}} DiffRow */

/** @param {string} tab */
export const requestKey = (tab) => `${VIEWER}:${tab}`;

/**
 * @param {Request | null} previous
 * @param {string} file
 * @param {number | null} line
 * @returns {Request}
 */
export const nextRequest = (previous, file, line) => ({ file, line, seq: (previous?.seq ?? 0) + 1 });

/** @param {string | null} text */
export const isViewableText = (text) => text !== null && !text.includes("\0");

/** @param {string} path */
export function languageFor(path) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "";
  const extension = name.slice(dot + 1).toLowerCase();
  return LANGUAGES[extension] ?? extension;
}

/**
 * @param {string} text
 * @param {number | null} line 1-based
 */
export function offsetOfLine(text, line) {
  let offset = 0;
  for (let current = 1; current < (line ?? 1); current++) {
    const newline = text.indexOf("\n", offset);
    if (newline < 0) break;
    offset = newline + 1;
  }
  return offset;
}

/**
 * @param {string | null} root
 * @param {string} path
 */
export function relativeTo(root, path) {
  const prefix = root?.endsWith("/") ? root : `${root}/`;
  return root && path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

const TAB_STOP = 4;

/**
 * @param {string} text
 * @param {number} column where the text starts on its line
 */
function expandTabsFrom(text, column) {
  let expanded = "";
  for (const character of text) expanded += character === "\t" ? " ".repeat(TAB_STOP - ((column + expanded.length) % TAB_STOP)) : character;
  return expanded;
}

/** @param {string} text */
const expandTabs = (text) => expandTabsFrom(text, 0);

/**
 * @param {string} stdout `git diff` output for one file
 * @returns {DiffRow[]}
 */
export function parseDiff(stdout) {
  const lines = stdout.split("\n");
  const first = lines.findIndex((line) => line.startsWith("@@"));
  if (first < 0) return [];
  let oldNumber = 0, newNumber = 0;
  return lines.slice(first).filter((line, index, all) => line !== "" || index < all.length - 1).map((line) => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (hunk) { oldNumber = +hunk[1]; newNumber = +hunk[2]; return { kind: "@", text: line }; }
    const kind = line[0], text = expandTabs(line.slice(1)) || " ";
    if (kind === "-") return { kind, number: oldNumber++, text };
    if (kind === "+") return { kind, number: newNumber++, text };
    if (kind === " ") { oldNumber++; return { kind, number: newNumber++, text }; }
    return { kind: "", text: line };
  });
}

/**
 * @param {{pane: string, tab: string, mod?: string | null}[]} panes
 * @param {string} tab
 */
export const findViewerPane = (panes, tab) => panes.find((pane) => pane.mod === VIEWER && pane.tab === tab);

/** @param {string} path */
export const folderOf = (path) => path.slice(0, path.lastIndexOf("/")) || "/";

export const FILE_MODE = "file";
export const DIFF_MODE = "diff";

const GIT_STATE = /\/\.git\/(HEAD|index|refs\/)/;

/**
 * @param {{kind: string, path?: string | null}} link
 * @param {{machine: string | null, pane: string | null, tab: string | null}} source
 */
export const canOpenHere = (link, source) =>
  link.kind === "file" && Boolean(link.path) && source.machine === null && Boolean(source.pane) && Boolean(source.tab);

/**
 * @param {string} currentMode
 * @param {boolean} isNewRequest
 * @param {boolean} hasChanges
 */
export const modeForRequest = (currentMode, isNewRequest, hasChanges) =>
  isNewRequest || !hasChanges ? FILE_MODE : currentMode;

/**
 * @param {string} file
 * @param {string | null} root
 * @param {string} home
 * @returns {string | null}
 */
export function watchRootFor(file, root, home) {
  const folder = root ?? folderOf(file);
  return folder === home ? null : folder;
}

/**
 * @param {string[]} changed
 * @param {string} file
 * @param {string} watchRoot
 */
export const isRelevantChange = (changed, file, watchRoot) =>
  changed.some((path) => path === file || path === watchRoot || GIT_STATE.test(path));

/**
 * @param {string} saved the text last loaded or written
 * @param {string} current the editor's text
 */
export const hasUnsavedEdits = (saved, current) => saved !== current;

export const DISK = Object.freeze({ UNCHANGED: "unchanged", RELOAD: "reload", ADOPT: "adopt", CONFLICT: "conflict", STALE: "stale" });

/**
 * @param {string} saved
 * @param {string} current
 * @param {string} disk
 * @param {string} savedAtRead the snapshot when the disk was read; a save since makes the read stale
 */
export function diskChangeAction(saved, current, disk, savedAtRead = saved) {
  if (savedAtRead !== saved) return DISK.STALE;
  if (disk === saved) return DISK.UNCHANGED;
  if (!hasUnsavedEdits(saved, current)) return DISK.RELOAD;
  return disk === current ? DISK.ADOPT : DISK.CONFLICT;
}

export const SAVE = Object.freeze({ SAVED: "saved", RECREATE: "recreate", CONFLICT: "conflict", FAILED: "failed" });

/**
 * @param {string} saved the snapshot the refused write expected
 * @param {string} text what the write tried to save
 * @param {string | null} disk the file as it is now, null when deleted
 */
export function refusedSaveOutcome(saved, text, disk) {
  if (disk === text) return SAVE.SAVED;
  if (disk === null) return SAVE.RECREATE;
  return disk === saved ? SAVE.FAILED : SAVE.CONFLICT;
}

/**
 * @param {boolean} isNewRequest
 * @param {string | null} saved
 * @param {string | null} current
 */
export const isBlockedByUnsavedEdits = (isNewRequest, saved, current) =>
  isNewRequest && saved !== null && current !== null && hasUnsavedEdits(saved, current);

/** @typedef {{start: number, end: number}} Match UTF-16 offsets, as the editor counts them */

export const COMMAND = Object.freeze({ OPEN: "open", NEXT: "next", PREVIOUS: "previous", CLOSE: "close", SAVE: "save" });

const VIEWER_KEYS = { "cmd-f": COMMAND.OPEN, "cmd-g": COMMAND.NEXT, "cmd-shift-g": COMMAND.PREVIOUS, escape: COMMAND.CLOSE, "cmd-s": COMMAND.SAVE };

export const VIEWER_CONTEXT = "FileViewer";

export const ESCAPE = Object.freeze({ FIND_BAR: "find-bar", CONFIRM_DISCARD: "confirm-discard", PANE: "pane" });

/**
 * @param {boolean} findBarOpen
 * @param {boolean} unsavedEdits
 */
export function escapeTarget(findBarOpen, unsavedEdits) {
  if (findBarOpen) return ESCAPE.FIND_BAR;
  return unsavedEdits ? ESCAPE.CONFIRM_DISCARD : ESCAPE.PANE;
}

const CONFIRM_MOD = "confirm";
const CLOSE_PANE = "pane.close";
const DISCARD_DIALOG_SIZE = Object.freeze({ width: 380, height: 170 });

/**
 * @param {string} pane the viewer pane to close when the person confirms
 * @param {string} label the file as the header shows it
 */
export const discardDialog = (pane, label) => ({
  mod: CONFIRM_MOD,
  kind: "dialog",
  modal: true,
  ...DISCARD_DIALOG_SIZE,
  props: { title: "Discard changes?", detail: `Your edits to ${label} haven't been saved.`, command: { name: CLOSE_PANE, args: { pane } } },
});

const TEXT_FIELD_CONTEXT = "Input";
const ACTION_PREFIX = "file_viewer_";

/** @param {string} command */
export const actionFor = (command) => `${ACTION_PREFIX}${command}`;

export const viewerBindings = () => Object.entries(VIEWER_KEYS).map(([keystroke, command]) =>
  ({ keystroke, action: actionFor(command), context: `${VIEWER_CONTEXT} > ${TEXT_FIELD_CONTEXT}` }));

/**
 * @param {string} text
 * @param {string} query
 * @returns {Match[]}
 */
export function findMatches(text, query) {
  if (!query) return [];
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  return [...text.matchAll(pattern)].map((match) => ({ start: match.index, end: match.index + match[0].length }));
}

/**
 * @param {Match[]} matches
 * @param {number} offset
 */
export function matchAtOrAfter(matches, offset) {
  if (matches.length === 0) return -1;
  const index = matches.findIndex((match) => match.start >= offset);
  return index < 0 ? 0 : index;
}

/**
 * @param {number} index
 * @param {number} count
 * @param {1 | -1} direction
 */
export const stepMatch = (index, count, direction) => (count === 0 ? -1 : (index + direction + count) % count);

/**
 * @param {number} index
 * @param {number} count
 */
export const matchLabel = (index, count) => (count === 0 ? "No results" : `${index + 1} of ${count}`);

/** @typedef {{start: number, text: string}} Line */

export const SEGMENT = Object.freeze({ PLAIN: "plain", MATCH: "match", CURRENT: "current" });

/**
 * @param {string} text
 * @returns {Line[]}
 */
export function linesOf(text) {
  let start = 0;
  return text.split("\n").map((line) => {
    const entry = { start, text: line };
    start += line.length + 1;
    return entry;
  });
}

/**
 * @param {Line[]} lines
 * @param {number} offset
 */
export function lineIndexOf(lines, offset) {
  let low = 0, high = lines.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (lines[middle].start <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * @param {Match[]} matches sorted
 * @param {number} offset
 */
function firstMatchEndingAfter(matches, offset) {
  let low = 0, high = matches.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (matches[middle].end <= offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * @param {Line} line
 * @param {Match[]} matches sorted
 * @param {number} currentIndex
 * @returns {{text: string, kind: string}[]}
 */
export function lineSegments(line, matches, currentIndex) {
  const end = line.start + line.text.length;
  const segments = [];
  let column = 0, cursor = line.start;
  const push = (to, kind) => {
    const text = expandTabsFrom(line.text.slice(cursor - line.start, to - line.start), column);
    if (text) segments.push({ text, kind });
    column += text.length;
    cursor = to;
  };
  for (let index = firstMatchEndingAfter(matches, line.start); index < matches.length && matches[index].start < end; index++) {
    push(Math.max(cursor, matches[index].start), SEGMENT.PLAIN);
    push(Math.min(end, matches[index].end), index === currentIndex ? SEGMENT.CURRENT : SEGMENT.MATCH);
  }
  push(end, SEGMENT.PLAIN);
  return segments.length > 0 ? segments : [{ text: "", kind: SEGMENT.PLAIN }];
}
