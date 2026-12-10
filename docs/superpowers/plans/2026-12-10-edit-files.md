# Edit Files in the Viewer: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The file viewer pane becomes an editor: always editable, Cmd-S saves, and unsaved edits are never lost silently.

**Architecture:** Every decision rule (unsaved or not, what Escape does, what a disk change does, the discard dialog's spec, key bindings) is a pure function in `lib.js`, tested with `node --test`. `main.js` keeps a `saved` snapshot (the text last loaded or written), wires the rules to the editor, and saves with `writeTextFile(file, text, saved)`, which refuses when the disk no longer matches `saved`. The discard confirmation is Herdr's shipped `confirm` mod, opened as a modal dialog whose command is `pane.close`.

**Tech Stack:** Herdr mod (`herdr`, `gpui-kit`, `gpui-base` modules), plain ES modules, `node --test`.

**Spec:** Agreed in chat on 2026-12-10; the decisions are copied verbatim below.

1. Always editable. Edits live in memory until Cmd-S; the file on disk is untouched until then.
2. Cmd-S saves. A dot (`●`) before the file name in the header shows unsaved edits.
3. Escape: find bar open → closes the find bar (as today). No unsaved edits → closes the pane (as today). Unsaved edits → "Discard changes?" confirmation; Enter/Confirm closes the pane and drops the edits, Escape/Cancel returns to the edits.
4. "Unsaved edits" means the editor text differs from the last loaded or saved text. Typing and deleting it again is not unsaved.
5. File changes on disk while there are unsaved edits → keep the edits, show a "Changed on disk" notice. Without unsaved edits → reload as today.
6. A save refused because the file changed since it was loaded → same notice, edits kept.

## Global Constraints

- `lib.js` must not import `herdr`, `gpui-kit` or `gpui-base` (node --test loads it).
- No magic strings: commands, Escape targets and disk actions are frozen enums in `lib.js`.
- No abbreviations in names (`exception`, not `e`).
- Notice copy, exactly: `Changed on disk`. Its action link, exactly: `Reload`. Dialog title, exactly: `Discard changes?`. Dialog detail, exactly: `Your edits to <relative path> haven't been saved.`
- Run `npm test` before every commit; run `./install.sh` (ends in `herdr-app check`) before the last commit.

## Review Focus

1. **Cmd-click another file while edits are unsaved** → the edits stay; the new file waits and loads right after a successful save (or the pane is discarded). Pinned by Task 1's `isBlockedByUnsavedEdits` test and Task 4's manual check.
2. **The pane's own save triggers the watcher** → the reload sees disk === saved and must not show "Changed on disk". Pinned by Task 1's "own save is not a conflict" test.
3. **The × button in the header with unsaved edits** → asks like Escape does. Pinned by Task 4's manual check (both routes call `requestClose`).
4. **Disk changes to exactly the editor's text** (e.g. an agent applies the same fix) → no conflict; the snapshot moves to that text. Pinned by Task 1's "disk matches the edits" test.
5. **Escape while the editable editor has a selection** → the editor might consume Escape to clear the selection before our binding sees it. Pinned by Task 4's manual check; if it is consumed, bind Escape in the root `FileViewer` context only (see Task 4 Step 6).

Known limitation, not in scope: `pane.close` from elsewhere (Cmd-Shift-W, closing the tab) cannot be intercepted by a mod, so those drop unsaved edits without asking. The README says so.

---

### Task 1: Unsaved-edit and disk-change rules

**Files:**
- Modify: `lib.js` (append after `isRelevantChange`)
- Test: `lib.test.js`

**Interfaces:**
- Produces:
  - `hasUnsavedEdits(saved: string, current: string): boolean`
  - `DISK = Object.freeze({ UNCHANGED: "unchanged", RELOAD: "reload", ADOPT: "adopt", CONFLICT: "conflict" })`
  - `diskChangeAction(saved: string, current: string, disk: string): DISK value`
  - `isBlockedByUnsavedEdits(isNewRequest: boolean, saved: string | null, current: string | null): boolean`

- [ ] **Step 1: Write the failing tests**

```js
test("same text is not an unsaved edit", () => {
  assert.equal(hasUnsavedEdits("a", "a"), false);
});

test("different text is an unsaved edit", () => {
  assert.equal(hasUnsavedEdits("a", "ab"), true);
});

test("disk still matching the snapshot changes nothing", () => {
  assert.equal(diskChangeAction("a", "ab", "a"), DISK.UNCHANGED);
});

test("own save is not a conflict", () => {
  assert.equal(diskChangeAction("ab", "ab", "ab"), DISK.UNCHANGED);
});

test("disk change without edits reloads", () => {
  assert.equal(diskChangeAction("a", "a", "b"), DISK.RELOAD);
});

test("disk matching the edits adopts the disk text as saved", () => {
  assert.equal(diskChangeAction("a", "b", "b"), DISK.ADOPT);
});

test("disk change under unsaved edits is a conflict", () => {
  assert.equal(diskChangeAction("a", "b", "c"), DISK.CONFLICT);
});

test("a new request waits while edits are unsaved", () => {
  assert.equal(isBlockedByUnsavedEdits(true, "a", "b"), true);
});

test("a new request loads when there are no unsaved edits", () => {
  assert.equal(isBlockedByUnsavedEdits(true, "a", "a"), false);
});

test("a new request loads when nothing is open", () => {
  assert.equal(isBlockedByUnsavedEdits(true, null, null), false);
});
```

Add `hasUnsavedEdits, DISK, diskChangeAction, isBlockedByUnsavedEdits` to the test file's import.

- [ ] **Step 2: Run to verify they fail**

Run: `npm test`
Expected: FAIL, `hasUnsavedEdits` is not exported.

- [ ] **Step 3: Implement the three functions and `DISK` in `lib.js`**

`diskChangeAction` order: disk === saved → UNCHANGED; no unsaved edits → RELOAD; disk === current → ADOPT; else CONFLICT. `isBlockedByUnsavedEdits` is true only for a new request with a non-null snapshot and unsaved edits.

- [ ] **Step 4: Run to verify they pass**

Run: `npm test`
Expected: PASS, all tests.

- [ ] **Step 5: Commit**

```bash
git add lib.js lib.test.js
git commit -m "feat: decide what unsaved edits and disk changes mean"
```

### Task 2: Escape routing and the discard dialog

**Files:**
- Modify: `lib.js` (`ESCAPE`, `escapeTarget`)
- Test: `lib.test.js` (update the two tests at lines 272-278)

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces:
  - `ESCAPE = Object.freeze({ FIND_BAR: "find-bar", CONFIRM_DISCARD: "confirm-discard", PANE: "pane" })`
  - `escapeTarget(findBarOpen: boolean, unsavedEdits: boolean): ESCAPE value`
  - `discardDialog(pane: string, label: string): { mod: "confirm", kind: "dialog", modal: true, width: 380, height: 170, props: { title: string, detail: string, command: { name: "pane.close", args: { pane: string } } } }`

- [ ] **Step 1: Write the failing tests** (replace the two existing `escapeTarget` tests)

```js
test("escape closes the find bar first, even with unsaved edits", () => {
  assert.equal(escapeTarget(true, true), ESCAPE.FIND_BAR);
});

test("escape closes the pane when nothing is unsaved", () => {
  assert.equal(escapeTarget(false, false), ESCAPE.PANE);
});

test("escape asks before discarding unsaved edits", () => {
  assert.equal(escapeTarget(false, true), ESCAPE.CONFIRM_DISCARD);
});

test("discard dialog closes the viewer pane when confirmed", () => {
  assert.deepEqual(discardDialog("p3", "src/a.js").props.command, { name: "pane.close", args: { pane: "p3" } });
});

test("discard dialog names the file", () => {
  assert.equal(discardDialog("p3", "src/a.js").props.detail, "Your edits to src/a.js haven't been saved.");
});

test("discard dialog is a modal confirm", () => {
  const { mod, kind, modal } = discardDialog("p3", "src/a.js");
  assert.deepEqual({ mod, kind, modal }, { mod: "confirm", kind: "dialog", modal: true });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test`
Expected: FAIL, `ESCAPE.CONFIRM_DISCARD` is undefined and `discardDialog` is not exported.

- [ ] **Step 3: Implement** `escapeTarget(findBarOpen, unsavedEdits)` and `discardDialog(pane, label)` in `lib.js`. Title `Discard changes?`. Width 380 and height 170 are starting values; Task 4 checks them on screen.

- [ ] **Step 4: Run to verify they pass**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib.js lib.test.js
git commit -m "feat: route Escape to a discard confirmation when edits are unsaved"
```

### Task 3: Cmd-S binding

**Files:**
- Modify: `lib.js` (`SEARCH`, `SEARCH_KEYS`, `searchBindings`)
- Test: `lib.test.js` (lines 235-241)

**Interfaces:**
- Produces:
  - `COMMAND = Object.freeze({ OPEN: "open", NEXT: "next", PREVIOUS: "previous", CLOSE: "close", SAVE: "save" })`. It replaces `SEARCH`; rename every use in `main.js` and `lib.test.js`.
  - `viewerBindings()`, renamed from `searchBindings()`: same shape, plus `{ keystroke: "cmd-s", action: "file_viewer_save", context: "FileViewer > Input" }`.

- [ ] **Step 1: Write the failing test**, and update the count test from 4 to 5 under the new name

```js
test("cmd-s saves", () => {
  assert.ok(viewerBindings().some((binding) => binding.keystroke === "cmd-s" && binding.action === actionFor(COMMAND.SAVE)));
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test`
Expected: FAIL, `viewerBindings` is not exported.

- [ ] **Step 3: Implement** the rename and the `cmd-s` entry in `lib.js`. Update the imports and the uses in `main.js`: `SEARCH` → `COMMAND`, `searchBindings` → `viewerBindings`, `bindSearchKeys` → `bindViewerKeys`, `withSearchActions` → `withViewerActions`, `runSearchCommand` → `runCommand`. `main.js` does not handle `COMMAND.SAVE` yet; Task 4 adds that.

- [ ] **Step 4: Run to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib.js lib.test.js main.js
git commit -m "refactor: generalise search bindings into viewer bindings with cmd-s"
```

### Task 4: Wire editing into the pane

**Files:**
- Modify: `main.js`
- Modify: `README.md`

**Interfaces:**
- Consumes: `hasUnsavedEdits`, `DISK`, `diskChangeAction`, `isBlockedByUnsavedEdits` (Task 1); `ESCAPE`, `escapeTarget`, `discardDialog` (Task 2); `COMMAND.SAVE`, `viewerBindings` (Task 3); `writeTextFile`, `openOverlay` from `herdr`.
- Produces, on `FileViewer`:
  - `saved: string | null`, the text last loaded or written
  - `changedOnDisk: boolean`
  - `hasUnsavedEdits(): boolean`, `hasUnsavedEdits(this.saved ?? "", this.code?.value() ?? "")`
  - `async save(cx): Promise<void>`
  - `requestClose(): void`, used by Escape and by the × button
  - `reload(cx): void`, which drops the edits and takes the disk text

`main.js` runs only inside Herdr, so this task's checks are manual. Each step names what to see.

- [ ] **Step 1: Make the editor editable and track the snapshot.** `editorFor`: `readonly: false`. `load()`: set `saved = text` and `changedOnDisk = false` alongside `file`. Register `code.on("change", (_event, cx) => cx.notify())` in `editorFor` so the dot updates while typing.

- [ ] **Step 2: Hold new requests while edits are unsaved.** In `loadIfRequested`, return before updating `this.seq` when `isBlockedByUnsavedEdits(request.seq !== this.seq, this.saved, this.code?.value() ?? null)`. A later render, after a save or reload, loads the waiting request.

- [ ] **Step 3: Save.** `runCommand` handles `COMMAND.SAVE` by calling `save(cx)`. `save`: `await writeTextFile(this.file, text, this.saved)`. On success set `saved = text`, `changedOnDisk = false`. On rejection set `changedOnDisk = true` (the rejection is the stale-snapshot case; any other failure shows the same notice, since the edits are kept either way). `cx.notify()` in both cases.

- [ ] **Step 4: Disk changes.** In `refresh()`, replace the `text !== this.code?.value()` branch with a `switch` on `diskChangeAction(this.saved, this.code.value(), text)`: RELOAD → `replaceKeepingCursor(text)` and `saved = text`; ADOPT → `saved = text`, `changedOnDisk = false`; CONFLICT → `changedOnDisk = true`; UNCHANGED → nothing. Skip the switch when `text` is null or binary, as today.

- [ ] **Step 5: Header.** Before the file name, add a `●` in `colors.ansi3` when `hasUnsavedEdits()`. When `changedOnDisk`, add `Changed on disk` in `colors.ansi3` and a clickable `Reload` (id `file-viewer-reload`) that calls `reload(cx)`: `replaceKeepingCursor(disk text)`, `saved = disk text`, `changedOnDisk = false`. Read the disk text with `readTextFile` inside `cx.spawn`.

- [ ] **Step 6: Escape and ×.** `escape(cx)`: `switch` on `escapeTarget(this.search.open, this.hasUnsavedEdits())`: FIND_BAR → as today; PANE → `closePane()`; CONFIRM_DISCARD → `requestClose()`. `requestClose()`: find the viewer pane as `closePane` does, then either `closePane()` or `openOverlay(discardDialog(pane.pane, relativeTo(this.root, this.file)))`. Point the × button's `on_click` at `requestClose()`.

- [ ] **Step 7: Install and run the checks**

Run: `npm test && ./install.sh`
Expected: tests PASS; `herdr-app check` reports no errors for `file-viewer`.

- [ ] **Step 8: Manual check in Herdr.** Cmd-click a file path in a scratch file under `/private/tmp`, then confirm each:
  1. Typing shows `●`; deleting what you typed removes it.
  2. Cmd-S writes the file (`cat` it in the terminal); `●` goes away; no `Changed on disk` appears.
  3. Escape with no edits closes the pane.
  4. Escape with edits opens `Discard changes?`; Escape there returns to the edits; Escape then Enter closes the pane, and the file on disk is unchanged.
  5. Cmd-F, then Escape with edits, closes the find bar only.
  6. × with edits asks too.
  7. With edits, `echo x >> file` in the terminal shows `Changed on disk`; Cmd-S then keeps the edits and the notice; `Reload` takes the disk text.
  8. With edits, Cmd-click another file: the edits stay. After Cmd-S the other file loads.
  9. Select text, then press Escape: it must reach the viewer (step 4 or 3). If the editor swallows it, bind `escape` in the root `FileViewer` context only and repeat.
  10. The dialog fits its text; adjust `width`/`height` in `discardDialog` if not.

- [ ] **Step 9: README.** Replace "opens read-only" with "opens in an editable pane". Add bullets: Cmd-S saves; `●` marks unsaved edits; Escape asks before discarding them; a file changed on disk under your edits shows `Changed on disk` with `Reload`; Cmd-clicking another file waits until the edits are saved or discarded; closing the pane or tab another way (Cmd-Shift-W) drops unsaved edits without asking.

- [ ] **Step 10: Commit**

```bash
git add main.js README.md
git commit -m "feat: edit and save files in the viewer pane"
```
