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

/** @param {string} text */
const expandTabs = (text) => text.replace(/[^\t]*\t/g, (chunk) => {
  const width = chunk.length - 1;
  return chunk.slice(0, -1).padEnd(width - (width % 4) + 4);
});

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

/** @typedef {{start: number, end: number}} Match UTF-16 offsets, as the editor counts them */

export const SEARCH = Object.freeze({ OPEN: "open", NEXT: "next", PREVIOUS: "previous", CLOSE: "close" });

const SEARCH_KEYS = { "cmd-f": SEARCH.OPEN, "cmd-g": SEARCH.NEXT, "cmd-shift-g": SEARCH.PREVIOUS, escape: SEARCH.CLOSE };

export const VIEWER_CONTEXT = "FileViewer";

const TEXT_FIELD_CONTEXT = "Input";
const ACTION_PREFIX = "file_viewer_";

/** @param {string} command */
export const actionFor = (command) => `${ACTION_PREFIX}${command}`;

export const searchBindings = () => Object.entries(SEARCH_KEYS).map(([keystroke, command]) =>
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
