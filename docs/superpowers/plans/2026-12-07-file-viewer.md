# file-viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cmd-clicking a file path in a Herdr terminal opens it read-only in a right-hand pane, at the line, with a File | Diff switch.

**Architecture:** A Herdr mod with three files: `lib.js` (pure helpers, no `"herdr"` import, unit-tested with `node --test`), `link.js` (the `handleLink` terminal link hook: decides, writes the shared request, splits a pane if none exists), `main.js` (the pane view: reads the shared request for its tab, shows an `Editor` or diff rows).

**Tech Stack:** Herdr 0.9.5 mod runtime (gpui-kit, gpui-base, herdr modules, ES2022), Node 22 `node:test` for `lib.js`.

**Spec:** `docs/superpowers/specs/2026-12-07-file-viewer-design.md`

## Global Constraints

- Mod name / folder: `file-viewer`; installed at `~/.config/herdr-app/mods/file-viewer` by `install.sh` (copy, like herdr-screenshots).
- `mod.json`: `{"place": "none", "title": "File viewer", "link_handlers": [{"kind": "file", "pattern": "."}]}`.
- Shared request key: `file-viewer:<tab>`; value `{file: string, line: number | null, seq: number}`.
- Anything not viewable returns `"pass"`: `link.kind !== "file"`, `link.path === null`, `source.machine !== null`, folder, missing, binary (contains `\0`), unreadable/over 1 MiB (`readTextFile` rejects or returns null).
- Git reads use the Changes mod's read-only flags: `--no-optional-locks -c core.fsmonitor=false -c diff.autoRefreshIndex=false`, plus `diff HEAD --no-color --no-ext-diff --no-textconv -- <file>`.
- Theme colours only from `theme()`; font from `settings().font_family`.
- `herdr-app check ~/.config/herdr-app/mods/file-viewer` passes after every task that touches mod files.
- No comments where a name would do; no abbreviations in names.

## Review Focus

- Clicking a second file while the viewer is open must replace the file, not open a second pane → test in Task 2 (`findViewerPane`).
- Clicking the same file twice (e.g. different line) must re-jump: the view keys on `seq`, not path → test in Task 1 (`nextRequest` increments seq).
- A path with spaces or unicode must open → test in Task 1 (`relativeTo`), live check in Task 5.
- A file outside any git repo: Diff button hidden, no error → test in Task 1 (`parseDiff("")` → `[]`), live check in Task 5.
- Line beyond end of file: cursor clamps to the last line, no throw → test in Task 1 (`offsetOfLine`).

---

### Task 1: Pure helpers (`lib.js`)

**Files:**
- Create: `file-viewer/lib.js`, `file-viewer/lib.test.js`, `file-viewer/package.json` (`{"type": "module", "scripts": {"test": "node --test"}}`)

**Interfaces — Produces:**
- `VIEWER = "file-viewer"`
- `requestKey(tab: string): string` → `"file-viewer:" + tab`
- `nextRequest(previous: Request | null, file: string, line: number | null): Request` → `{file, line, seq: (previous?.seq ?? 0) + 1}`
- `isViewableText(text: string | null): boolean` → non-null and no `\0`
- `languageFor(path: string): string` → by extension: php, js, mjs/cjs→javascript, ts, tsx, jsx, json, md→markdown, go, py→python, rb→ruby, rs→rust, sh/zsh/bash→bash, yml/yaml→yaml, toml, css, scss, html, blade.php→php, sql, swift; otherwise the bare extension
- `offsetOfLine(text: string, line: number | null): number` → UTF-16 offset of the start of 1-based `line`; null/≤1 → 0; beyond end → start of the last line
- `relativeTo(root: string | null, path: string): string` → path relative to root when inside it, else path
- `parseDiff(stdout: string): DiffRow[]` → drops everything before the first `@@`; rows `{kind: "@" | "+" | "-" | " ", number?: number, text: string}` with numbering identical to the Changes mod's `diffRows`, tabs expanded to 4-column stops

- [ ] **Step 1: Write failing tests** in `lib.test.js` (one assertion each):
  - `requestKey("t1") === "file-viewer:t1"`
  - `nextRequest(null, "/a.php", 4)` deep-equals `{file: "/a.php", line: 4, seq: 1}`; `nextRequest({file: "/a.php", line: 4, seq: 1}, "/a.php", 9).seq === 2`
  - `isViewableText(null) === false`, `isViewableText("a\0b") === false`, `isViewableText("<?php") === true`
  - `languageFor("/x/Foo.php") === "php"`, `languageFor("/x/view.blade.php") === "php"`, `languageFor("/x/a.tsx") === "tsx"`, `languageFor("/x/README.md") === "markdown"`, `languageFor("/x/Makefile") === ""`
  - `offsetOfLine("a\nbb\nccc", 3) === 5`, `offsetOfLine("a\nbb", null) === 0`, `offsetOfLine("a\nbb", 99) === 2`
  - `relativeTo("/repo", "/repo/app/My File.php") === "app/My File.php"`, `relativeTo("/repo", "/other/x.php") === "/other/x.php"`, `relativeTo(null, "/x.php") === "/x.php"`
  - `parseDiff("")` deep-equals `[]`
  - `parseDiff("diff --git a/x b/x\n@@ -1,2 +1,2 @@\n-old\n+new\n same")` deep-equals `[{kind:"@",text:"@@ -1,2 +1,2 @@"},{kind:"-",number:1,text:"old"},{kind:"+",number:1,text:"new"},{kind:" ",number:2,text:"same"}]`
- [ ] **Step 2:** `cd file-viewer && npm test` → FAIL (module not found)
- [ ] **Step 3:** Implement `lib.js` with the signatures above.
- [ ] **Step 4:** `npm test` → all pass
- [ ] **Step 5:** `git add lib.js lib.test.js package.json && git commit -m "feat: file-viewer pure helpers"`

### Task 2: Link handler + install

**Files:**
- Create: `file-viewer/mod.json`, `file-viewer/link.js`, `file-viewer/install.sh`, placeholder `file-viewer/main.js` (a View rendering the requested path as text)
- Modify: `file-viewer/lib.js`, `file-viewer/lib.test.js`

**Interfaces:**
- Consumes: `VIEWER`, `requestKey`, `nextRequest`, `isViewableText` (Task 1)
- Produces (lib.js): `findViewerPane(panes: PaneInfo[], tab: string): PaneInfo | undefined` → first with `mod === VIEWER && tab === tab`
- Produces (link.js): `export async function handleLink(click): Promise<"handled" | "pass">`
- Pane props contract: `{tab: string}`

- [ ] **Step 1: Failing tests** for `findViewerPane`: returns the viewer pane of the given tab; ignores a viewer pane in another tab; returns `undefined` when none.
- [ ] **Step 2:** `npm test` → FAIL; implement; `npm test` → PASS.
- [ ] **Step 3:** Write `link.js`: pass-conditions from Global Constraints (`readTextFile(path)` in try/catch → `isViewableText`); then `setShared(requestKey(tab), nextRequest(shared(...), path, line ?? null))`; if `findViewerPane(panes(), tab)` is undefined, `run("pane.split", {direction: "right", pane: source.pane, mod: VIEWER, props: {tab}})`; return `"handled"`.
- [ ] **Step 4:** `install.sh`: `rsync -a --delete --exclude .git --exclude docs --exclude '*.test.js' --exclude package.json ./ ~/.config/herdr-app/mods/file-viewer/`, then `herdr-app check` on it.
- [ ] **Step 5:** `./install.sh` → check passes, and `grep -c file-viewer ~/.config/herdr-app/layouts/martin.json` ≥ 1 after the app reloads (Herdr adds it to `link_handlers`).
- [ ] **Step 6:** Live: in a Herdr terminal `echo $PWD/lib.js:3`, Cmd-click → a right pane shows the path; click again → no second pane; Cmd-click a folder path → Finder/default behaviour.
- [ ] **Step 7:** Commit `feat: route file link clicks to a viewer pane`.

### Task 3: File view

**Files:** Modify `file-viewer/main.js`

**Interfaces — Consumes:** `requestKey`, `languageFor`, `offsetOfLine`, `relativeTo` (Task 1)

- [ ] **Step 1: Spike the line jump first.** Build `EditorState.new({language, value, readonly: true, font_family: settings().font_family, syntax: {...theme colours...}})`, call `set_selected_range({start: offset, end: offset})`. Check live that `lib.js:40` scrolls to line 40. If it does not, search `gpui-kit.d.ts` for an editor scroll/reveal API; if none exists, open at the top and note it for the final report.
- [ ] **Step 2:** On render, read `shared(requestKey(props().tab))`; when `seq` differs from the loaded one, `cx.spawn` a load: `readTextFile`, git root via `exec("git", ["rev-parse", "--show-toplevel"], {cwd: dirname(file)})` (null on non-zero), release the previous `EditorState`, build the new one, place the cursor.
- [ ] **Step 3:** Header row (28px, `t.chrome` background, mirroring Changes): `relativeTo(root, file)`, and a close button running `pane.close {pane: props().pane ?? focused pane}`.
- [ ] **Step 4:** `./install.sh` → check passes; live: PHP and Markdown files highlight; clicking `file:12` then the same file `:80` jumps both times.
- [ ] **Step 5:** Commit `feat: show clicked file with syntax highlighting`.

### Task 4: Diff view

**Files:** Modify `file-viewer/main.js`

**Interfaces — Consumes:** `parseDiff` (Task 1)

- [ ] **Step 1:** After each file load with a git root, run the git diff from Global Constraints with `cwd: root`; store `parseDiff(stdout)`; `[]` (no changes, untracked, no repo) hides the Diff button and forces mode back to File.
- [ ] **Step 2:** File | Diff segmented switch in the header; Diff renders rows with `v_virtual_list` like Changes: `+` rows on a green tint (`theme().done` at low alpha), `-` rows on a red tint (`theme().blocked`), `@` rows dim; gutter shows `number`.
- [ ] **Step 3:** Re-run the diff when the folder changes: `watchFolder(dirname(file))` loop tied to the current `seq`, ended when a new request arrives.
- [ ] **Step 4:** `./install.sh` → check passes; live: edit a tracked file, click it, Diff shows the change; an unchanged file shows no Diff button; a file in `/tmp` shows no Diff button.
- [ ] **Step 5:** Commit `feat: diff view for changed files`.

### Task 5: Finish

- [ ] **Step 1:** `npm test` all pass; `herdr-app check` passes; `herdr-app status` shows no file-viewer errors.
- [ ] **Step 2:** Live Review Focus pass: path with a space, a line past EOF, a remote/URL link still opening the browser.
- [ ] **Step 3:** `README.md`: what it does, `./install.sh`, how to remove it from `link_handlers`.
- [ ] **Step 4:** Commit `docs: file-viewer readme`.
