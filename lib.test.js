import { test } from "node:test";
import assert from "node:assert/strict";
import { requestKey, nextRequest, isViewableText, languageFor, offsetOfLine, relativeTo, parseDiff, findViewerPane, folderOf } from "./lib.js";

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
