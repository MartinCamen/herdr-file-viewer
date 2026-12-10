import { test } from "node:test";
import assert from "node:assert/strict";
import { requestKey, nextRequest, isViewableText, languageFor, offsetOfLine, relativeTo, parseDiff, findViewerPane, folderOf, canOpenHere, isRelevantChange, modeForRequest, watchRootFor, findMatches, matchAtOrAfter, stepMatch, matchLabel, COMMAND, viewerBindings, actionFor, VIEWER_CONTEXT, ESCAPE, escapeTarget, linesOf, lineIndexOf, lineSegments, SEGMENT, hasUnsavedEdits, DISK, diskChangeAction, isBlockedByUnsavedEdits, discardDialog, SAVE, refusedSaveOutcome } from "./lib.js";

test("request key is scoped to the tab", () => {
  assert.equal(requestKey("t1"), "file-viewer:t1");
});

test("first request starts at seq 1", () => {
  assert.deepEqual(nextRequest(null, "/a.php", 4), { file: "/a.php", line: 4, seq: 1 });
});

test("clicking the same file again bumps seq so the view re-jumps", () => {
  assert.equal(nextRequest({ file: "/a.php", line: 4, seq: 1 }, "/a.php", 9).seq, 2);
});

test("missing file is not viewable", () => {
  assert.equal(isViewableText(null), false);
});

test("binary file is not viewable", () => {
  assert.equal(isViewableText("a\0b"), false);
});

test("text file is viewable", () => {
  assert.equal(isViewableText("<?php"), true);
});

test("php extension maps to php", () => {
  assert.equal(languageFor("/x/Foo.php"), "php");
});

test("blade templates map to php", () => {
  assert.equal(languageFor("/x/view.blade.php"), "php");
});

test("tsx extension maps to tsx", () => {
  assert.equal(languageFor("/x/a.tsx"), "tsx");
});

test("md extension maps to markdown", () => {
  assert.equal(languageFor("/x/README.md"), "markdown");
});

test("file without extension has no language", () => {
  assert.equal(languageFor("/x/Makefile"), "");
});

test("offset of line 3 is the start of the third line", () => {
  assert.equal(offsetOfLine("a\nbb\nccc", 3), 5);
});

test("no line means the top of the file", () => {
  assert.equal(offsetOfLine("a\nbb", null), 0);
});

test("line past the end clamps to the last line", () => {
  assert.equal(offsetOfLine("a\nbb", 99), 2);
});

test("path inside the repo is shown relative, spaces kept", () => {
  assert.equal(relativeTo("/repo", "/repo/app/My File.php"), "app/My File.php");
});

test("path outside the repo stays absolute", () => {
  assert.equal(relativeTo("/repo", "/other/x.php"), "/other/x.php");
});

test("sibling folder sharing a prefix is not inside the repo", () => {
  assert.equal(relativeTo("/repo", "/repo-two/x.php"), "/repo-two/x.php");
});

test("no repo root keeps the path", () => {
  assert.equal(relativeTo(null, "/x.php"), "/x.php");
});

test("empty diff has no rows", () => {
  assert.deepEqual(parseDiff(""), []);
});

test("diff rows are numbered like the Changes panel", () => {
  assert.deepEqual(parseDiff("diff --git a/x b/x\n@@ -1,2 +1,2 @@\n-old\n+new\n same"), [
    { kind: "@", text: "@@ -1,2 +1,2 @@" },
    { kind: "-", number: 1, text: "old" },
    { kind: "+", number: 1, text: "new" },
    { kind: " ", number: 2, text: "same" },
  ]);
});

test("tabs in diff lines expand to 4-column stops", () => {
  assert.equal(parseDiff("@@ -1 +1 @@\n+\tx")[1].text, "    x");
});

const PANES = [
  { pane: "p1", tab: "t1", mod: null, terminal: "x" },
  { pane: "p2", tab: "t2", mod: "file-viewer", terminal: null },
  { pane: "p3", tab: "t1", mod: "file-viewer", terminal: null },
];

test("finds the viewer pane of the clicked tab", () => {
  assert.equal(findViewerPane(PANES, "t1")?.pane, "p3");
});

test("ignores viewer panes in other tabs", () => {
  assert.equal(findViewerPane(PANES.slice(0, 2), "t1"), undefined);
});

test("no viewer pane in an empty tab", () => {
  assert.equal(findViewerPane([], "t1"), undefined);
});

test("folder of a file is its parent path", () => {
  assert.equal(folderOf("/repo/app/Foo.php"), "/repo/app");
});

test("folder of a file at the root is the root", () => {
  assert.equal(folderOf("/Foo.php"), "/");
});

const LOCAL_SOURCE = { terminal: "t1", machine: null, cwd: "/repo", pane: "p1", tab: "tab1", space: "s1" };
const FILE_LINK = { kind: "file", raw: "/repo/a.php:3", path: "/repo/a.php", line: 3 };

test("a local file click from a pane can open here", () => {
  assert.equal(canOpenHere(FILE_LINK, LOCAL_SOURCE), true);
});

test("a click from a terminal without a pane passes to the native opener", () => {
  assert.equal(canOpenHere(FILE_LINK, { ...LOCAL_SOURCE, pane: null }), false);
});

test("a click from a remote machine passes", () => {
  assert.equal(canOpenHere(FILE_LINK, { ...LOCAL_SOURCE, machine: "box" }), false);
});

test("an unresolved path passes", () => {
  assert.equal(canOpenHere({ ...FILE_LINK, path: null }, LOCAL_SOURCE), false);
});

test("a url passes", () => {
  assert.equal(canOpenHere({ kind: "url", raw: "https://x", url: "https://x" }, LOCAL_SOURCE), false);
});

test("a new click always shows the file, even when diff was shown", () => {
  assert.equal(modeForRequest("diff", true, true), "file");
});

test("a refresh keeps diff while the file still has changes", () => {
  assert.equal(modeForRequest("diff", false, true), "diff");
});

test("a refresh falls back to file when the changes are gone", () => {
  assert.equal(modeForRequest("diff", false, false), "file");
});

test("watching a repo file watches the repo root", () => {
  assert.equal(watchRootFor("/repo/app/a.php", "/repo", "/home/me"), "/repo");
});

test("watching a file outside a repo watches its folder", () => {
  assert.equal(watchRootFor("/tmp/x/a.txt", null, "/home/me"), "/tmp/x");
});

test("a file directly in the home folder is not watched", () => {
  assert.equal(watchRootFor("/home/me/.zshrc", null, "/home/me"), null);
});

test("a change to the shown file is relevant", () => {
  assert.equal(isRelevantChange(["/repo/app/a.php"], "/repo/app/a.php", "/repo"), true);
});

test("a batch containing the watched root means refresh everything", () => {
  assert.equal(isRelevantChange(["/repo"], "/repo/app/a.php", "/repo"), true);
});

test("a commit or stage is relevant to the diff", () => {
  assert.equal(isRelevantChange(["/repo/.git/index"], "/repo/app/a.php", "/repo"), true);
});

test("a branch ref move is relevant to the diff", () => {
  assert.equal(isRelevantChange(["/repo/.git/refs/heads/main"], "/repo/app/a.php", "/repo"), true);
});

test("log writes and vendor churn are not relevant", () => {
  assert.equal(isRelevantChange(["/repo/storage/logs/laravel.log", "/repo/vendor/x.php", "/repo/.git/objects/ab/cd"], "/repo/app/a.php", "/repo"), false);
});

test("search finds every match, ignoring case", () => {
  assert.deepEqual(findMatches("API api Api", "api"), [{ start: 0, end: 3 }, { start: 4, end: 7 }, { start: 8, end: 11 }]);
});

test("search treats the query as plain text, not a pattern", () => {
  assert.deepEqual(findMatches("a.b axb", "a.b"), [{ start: 0, end: 3 }]);
});

test("an empty query finds nothing", () => {
  assert.deepEqual(findMatches("anything", ""), []);
});

test("search does not overlap matches", () => {
  assert.equal(findMatches("aaaa", "aa").length, 2);
});

test("search starts at the first match from the cursor", () => {
  assert.equal(matchAtOrAfter([{ start: 2, end: 3 }, { start: 9, end: 10 }], 5), 1);
});

test("search wraps to the first match when the cursor is past the last", () => {
  assert.equal(matchAtOrAfter([{ start: 2, end: 3 }], 5), 0);
});

test("no matches gives no current match", () => {
  assert.equal(matchAtOrAfter([], 0), -1);
});

test("next match wraps from the last to the first", () => {
  assert.equal(stepMatch(2, 3, 1), 0);
});

test("previous match wraps from the first to the last", () => {
  assert.equal(stepMatch(0, 3, -1), 2);
});

test("stepping without matches stays at no match", () => {
  assert.equal(stepMatch(-1, 0, 1), -1);
});

test("match label counts from one", () => {
  assert.equal(matchLabel(1, 15), "2 of 15");
});

test("match label says when nothing matched", () => {
  assert.equal(matchLabel(-1, 0), "No results");
});

test("find keys are bound inside the viewer's text fields, over the fields' own", () => {
  assert.deepEqual(viewerBindings()[0], { keystroke: "cmd-f", action: "file_viewer_open", context: `${VIEWER_CONTEXT} > Input` });
});

test("every viewer key gets a binding", () => {
  assert.equal(viewerBindings().length, 5);
});

test("cmd-s saves", () => {
  assert.ok(viewerBindings().some((binding) => binding.keystroke === "cmd-s" && binding.action === actionFor(COMMAND.SAVE)));
});

test("lines know where they start in the file", () => {
  assert.deepEqual(linesOf("ab\ncd"), [{ start: 0, text: "ab" }, { start: 3, text: "cd" }]);
});

test("an offset belongs to the line it falls in", () => {
  assert.equal(lineIndexOf(linesOf("ab\ncd\nef"), 4), 1);
});

test("a line without matches is one plain segment", () => {
  assert.deepEqual(lineSegments({ start: 0, text: "abc" }, [], -1), [{ text: "abc", kind: SEGMENT.PLAIN }]);
});

test("a line splits around its matches, marking the current one", () => {
  const matches = [{ start: 4, end: 5 }, { start: 6, end: 7 }];
  assert.deepEqual(lineSegments({ start: 3, text: "xaya" }, matches, 1), [
    { text: "x", kind: SEGMENT.PLAIN }, { text: "a", kind: SEGMENT.MATCH }, { text: "y", kind: SEGMENT.PLAIN }, { text: "a", kind: SEGMENT.CURRENT },
  ]);
});

test("matches on other lines leave a line alone", () => {
  assert.equal(lineSegments({ start: 10, text: "abc" }, [{ start: 0, end: 2 }, { start: 20, end: 22 }], 0).length, 1);
});

test("tabs expand to the next four-column stop", () => {
  assert.deepEqual(lineSegments({ start: 0, text: "a\tb" }, [{ start: 2, end: 3 }], 0), [
    { text: "a   ", kind: SEGMENT.PLAIN }, { text: "b", kind: SEGMENT.CURRENT },
  ]);
});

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

test("a disk read from before a save is stale", () => {
  assert.equal(diskChangeAction("Bx", "Bx", "B", "B"), DISK.STALE);
});

test("a disk read with the snapshot unchanged is not stale", () => {
  assert.equal(diskChangeAction("a", "a", "b", "a"), DISK.RELOAD);
});

test("a refused save whose text is already on disk counts as saved", () => {
  assert.equal(refusedSaveOutcome("a", "b", "b"), SAVE.SAVED);
});

test("a refused save of a deleted file recreates it", () => {
  assert.equal(refusedSaveOutcome("a", "b", null), SAVE.RECREATE);
});

test("a refused save over someone else's change is a conflict", () => {
  assert.equal(refusedSaveOutcome("a", "b", "c"), SAVE.CONFLICT);
});

test("a refused save with the disk unchanged is a failure", () => {
  assert.equal(refusedSaveOutcome("a", "b", "a"), SAVE.FAILED);
});
