// file-viewer: the pane that shows the file last Cmd-clicked in its tab.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, Input, InputState, Scrollbar, VirtualListScrollHandle, v_virtual_list } from "gpui-base";
import { props, shared, theme, settings, panes, run, exec, readTextFile, writeTextFile, openOverlay, watchFolder, home, nextCommand, focused } from "herdr";
import { requestKey, languageFor, offsetOfLine, relativeTo, folderOf, findViewerPane, parseDiff, FILE_MODE, DIFF_MODE, modeForRequest, watchRootFor, isRelevantChange, findMatches, matchAtOrAfter, stepMatch, matchLabel, COMMAND, viewerBindings, actionFor, VIEWER_CONTEXT, ESCAPE, escapeTarget, linesOf, lineIndexOf, lineSegments, SEGMENT, hasUnsavedEdits, DISK, diskChangeAction, isBlockedByUnsavedEdits, discardDialog, SAVE, refusedSaveOutcome } from "./lib.js";

const MISSING = "This file is no longer available";
const UNREADABLE = "Cannot preview this file (binary, too large, or unreadable)";
const CHANGED_ON_DISK = "Changed on disk";
const RELOAD = "Reload";
const UNSAVED_MARK = "●";
const SAVE_FAILED = "Couldn't save";
const GIT_READ_ONLY = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const DIFF = ["diff", "HEAD", "--no-color", "--no-ext-diff", "--no-textconv", "--"];
const rowHeight = (size) => Math.ceil(size * 1.8);
const GPUI_LINE_HEIGHT = 1.618;
const charWidth = (size) => size * 0.6;
const LINE_NUMBER_PADDING = 8;
const LINE_NUMBER_GAP = 24;
const MINIMUM_LINE_NUMBER_DIGITS = 2;

function editorTextStyle() {
  const { font_family: family, font_size: size } = settings();
  return { family, size, rowHeight: Math.round(size * GPUI_LINE_HEIGHT) };
}
const NO_LINES = Object.freeze({ text: null, lines: [], longest: 0 });
const CLOSED_SEARCH = Object.freeze({ open: false, matches: [], index: -1 });
const FOCUS_COMMAND = "focus";
const ROOT_BINDING_CONTEXT = VIEWER_CONTEXT;
let viewerKeysBound = false;

function bindViewerKeys(cx) {
  if (viewerKeysBound) return;
  const bindings = viewerBindings();
  cx.bind_keys([...bindings.map((binding) => ({ ...binding, context: ROOT_BINDING_CONTEXT })), ...bindings]);
  viewerKeysBound = true;
}

const saveFailure = (exception) => `${SAVE_FAILED}: ${exception?.message ?? exception}`;

function syntaxColors(colors) {
  return { keyword: colors.ansi5, string: colors.ansi2, comment: colors.dim, function: colors.ansi4, type: colors.ansi3, number: colors.ansi1, constant: colors.ansi6 };
}

async function repositoryRoot(file) {
  try {
    const result = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: folderOf(file) });
    return result.code === 0 ? result.stdout.trim() : null;
  } catch {
    return null;
  }
}

async function diffRows(root, file) {
  try {
    const result = await exec("git", [...GIT_READ_ONLY, ...DIFF, file], { cwd: root });
    return result.code === 0 ? parseDiff(result.stdout) : [];
  } catch {
    return [];
  }
}

export default class FileViewer extends View {
  init(_props, cx) {
    this.seq = 0;
    this.file = null;
    this.root = null;
    this.code = null;
    this.error = null;
    this.saved = null;
    this.changedOnDisk = false;
    this.saveError = null;
    this.saving = Promise.resolve();
    this.rows = [];
    this.mode = FILE_MODE;
    this.watch = null;
    this.closed = false;
    this.handle = cx.focus_handle();
    this.search = CLOSED_SEARCH;
    this.searchInput = InputState.new({ placeholder: "Find in file" });
    this.searchInput.on("change", (_event, cx) => { this.findFromCursor(); cx.notify(); });
    this.searchInput.on("submit", (event, cx) => this.goToMatch(event.shift ? -1 : 1, cx));
    this.focusedField = null;
    this.searchScroll = VirtualListScrollHandle.new();
    this.fileLines = NO_LINES;
    this.trackFocus(this.searchInput, "search");
    bindViewerKeys(cx);
    cx.spawn(async (cx) => this.listenForFocus(cx));
  }

  trackFocus(field, name) {
    field.on("focus", () => { this.focusedField = name; });
    field.on("blur", () => { if (this.focusedField === name) this.focusedField = null; });
  }

  async listenForFocus(cx) {
    while (!this.closed) if (await nextCommand() === FOCUS_COMMAND) this.focusContent();
  }

  focusContent() {
    if (this.search.open) this.searchInput.focus();
    else if (this.code) this.code.focus();
    else this.handle.focus();
  }

  claimFocusFromPaneHeader(cx) {
    const pane = findViewerPane(panes(), props()?.tab ?? "");
    const ownsFocus = this.focusedField !== null || this.handle.is_focused();
    if (pane && focused()?.pane === pane.pane && !ownsFocus) cx.timer.after(0, () => this.focusContent());
  }

  request() {
    return shared(requestKey(props()?.tab ?? ""));
  }

  loadIfRequested(cx) {
    const request = this.request();
    if (!request || request.seq === this.seq || isBlockedByUnsavedEdits(true, this.saved, this.code?.value() ?? null)) return;
    this.seq = request.seq;
    this.mode = modeForRequest(this.mode, true, false);
    cx.spawn(async (cx) => this.load(request, cx));
  }

  async load(request, cx) {
    const [text, root] = await Promise.all([readTextFile(request.file).catch(() => undefined), repositoryRoot(request.file)]);
    if (request.seq !== this.seq) return;
    this.code?.release();
    Object.assign(this, { file: request.file, root, code: null, error: null, saved: text ?? null, changedOnDisk: false, saveError: null, search: CLOSED_SEARCH, focusedField: this.focusedField === "code" ? null : this.focusedField });
    if (text === null) this.error = MISSING;
    else if (text === undefined || text.includes("\0")) this.error = UNREADABLE;
    else this.code = this.editorFor(request, text);
    this.rows = root && this.code ? await diffRows(root, request.file) : [];
    if (request.seq !== this.seq) return;
    cx.notify();
    if (this.code) await this.follow(request, cx);
  }

  isShowing(request) {
    return request.seq === this.seq && !this.closed;
  }

  async follow(request, cx) {
    this.watch?.cancel();
    const watchRoot = watchRootFor(request.file, this.root, home());
    while (watchRoot && this.isShowing(request)) {
      this.watch = watchFolder(watchRoot);
      const changed = await this.watch;
      if (!this.isShowing(request)) return;
      const reclaimed = changed.length === 0;
      if (reclaimed || isRelevantChange(changed, request.file, watchRoot)) await this.refresh(request, cx);
    }
  }

  async close() {
    this.closed = true;
    this.watch?.cancel();
    this.code?.release();
    this.searchInput.release();
    this.searchScroll.release();
  }

  async refresh(request, cx) {
    const savedAtRead = this.saved;
    const [text, rows] = await Promise.all([readTextFile(request.file).catch(() => null), this.root ? diffRows(this.root, request.file) : []]);
    if (!this.isShowing(request)) return;
    if (text !== null && !text.includes("\0") && this.applyDiskText(text, savedAtRead) === DISK.STALE) return this.refresh(request, cx);
    if (this.search.open) this.findFromCursor();
    this.rows = rows;
    this.mode = modeForRequest(this.mode, false, rows.length > 0);
    cx.notify();
  }

  applyDiskText(text, savedAtRead) {
    const action = diskChangeAction(this.saved, this.code.value(), text, savedAtRead);
    if (action === DISK.RELOAD) this.takeDiskText(text);
    if (action === DISK.ADOPT) this.markSaved(text);
    if (action === DISK.CONFLICT) this.changedOnDisk = true;
    return action;
  }

  takeDiskText(text) {
    this.replaceKeepingCursor(text);
    this.markSaved(text);
  }

  markSaved(text) {
    Object.assign(this, { saved: text, changedOnDisk: false, saveError: null });
  }

  async reload(cx) {
    const text = await readTextFile(this.file).catch(() => null);
    if (text === null || text.includes("\0") || !this.code) return;
    this.takeDiskText(text);
    cx.notify();
  }

  hasUnsavedEdits() {
    return Boolean(this.code) && this.saved !== null && hasUnsavedEdits(this.saved, this.code.value());
  }

  queueSave(cx) {
    this.saving = this.saving.then(() => this.save(cx));
  }

  async save(cx) {
    if (!this.code) return;
    const file = this.file, text = this.code.value();
    try {
      await writeTextFile(file, text, this.saved);
      this.markSaved(text);
    } catch (exception) {
      await this.explainRefusedSave(file, text, exception);
    }
    cx.notify();
  }

  async explainRefusedSave(file, text, exception) {
    const disk = await readTextFile(file).catch(() => null);
    switch (refusedSaveOutcome(this.saved, text, disk)) {
      case SAVE.SAVED: return this.markSaved(text);
      case SAVE.RECREATE: return this.recreate(file, text);
      case SAVE.CONFLICT: this.changedOnDisk = true; return;
      case SAVE.FAILED: this.saveError = saveFailure(exception);
    }
  }

  async recreate(file, text) {
    try {
      await writeTextFile(file, text, null);
      this.markSaved(text);
    } catch (exception) {
      this.saveError = saveFailure(exception);
    }
  }

  replaceKeepingCursor(text) {
    const cursor = Math.min(this.code.selected_range().start, text.length);
    this.code.set_value(text);
    this.code.set_selected_range({ start: cursor, end: cursor });
  }

  editorFor(request, text) {
    const code = EditorState.new({ language: languageFor(request.file), value: text, readonly: false, syntax: syntaxColors(theme()) });
    const offset = offsetOfLine(text, request.line);
    code.set_selected_range({ start: offset, end: offset });
    this.trackFocus(code, "code");
    code.on("change", (_event, cx) => cx.notify());
    return code;
  }

  withViewerActions(element) {
    return Object.values(COMMAND).reduce((target, command) =>
      target.on_action(actionFor(command), (_event, cx) => this.runCommand(command, cx)), element);
  }

  runCommand(command, cx) {
    if (command === COMMAND.CLOSE) return this.escape(cx);
    if (command === COMMAND.SAVE) return cx.spawn(async (cx) => this.queueSave(cx));
    if (!this.code || (command !== COMMAND.OPEN && !this.search.open)) return;
    if (command === COMMAND.OPEN) this.openSearch();
    else this.goToMatch(command === COMMAND.NEXT ? 1 : -1, cx);
    cx.notify();
  }

  escape(cx) {
    const target = escapeTarget(this.search.open, this.hasUnsavedEdits());
    if (target !== ESCAPE.FIND_BAR) return this.leave(target);
    this.closeSearch();
    cx.notify();
  }

  requestClose() {
    this.leave(escapeTarget(false, this.hasUnsavedEdits()));
  }

  openSearch() {
    this.mode = FILE_MODE;
    this.search = { ...this.search, open: true };
    this.searchInput.focus();
    this.searchInput.set_selected_range({ start: 0, end: this.searchInput.value().length });
    this.findFromCursor();
  }

  closeSearch() {
    this.search = CLOSED_SEARCH;
    this.code?.focus();
  }

  linesOfFile(text) {
    if (this.fileLines.text !== text) {
      const lines = linesOf(text);
      this.fileLines = { text, lines, longest: lines.reduce((longest, line) => Math.max(longest, line.text.length), 0) };
    }
    return this.fileLines.lines;
  }

  isHighlightingMatches() {
    return this.search.open && this.searchInput.value() !== "";
  }

  findFromCursor() {
    const matches = findMatches(this.code?.value() ?? "", this.searchInput.value());
    this.search = { open: true, matches, index: matchAtOrAfter(matches, this.code?.selected_range().start ?? 0) };
    this.selectCurrentMatch();
  }

  goToMatch(direction, cx) {
    this.search = { ...this.search, index: stepMatch(this.search.index, this.search.matches.length, direction) };
    this.selectCurrentMatch();
    cx.notify();
  }

  selectCurrentMatch() {
    const match = this.search.matches[this.search.index];
    if (!match) return;
    this.code.set_selected_range(match);
    this.searchScroll.scroll_to_item(lineIndexOf(this.linesOfFile(this.code.value()), match.start), "center");
  }

  leave(target) {
    const pane = findViewerPane(panes(), props()?.tab ?? "");
    if (!pane) return;
    if (target === ESCAPE.CONFIRM_DISCARD) openOverlay(discardDialog(pane.pane, relativeTo(this.root, this.file)));
    else run("pane.close", { pane: pane.pane });
  }

  header(colors) {
    return h_flex().h(32).flex_none().px(14).gap(8).items_center().text_size(12.5).border_b(1).border_color(colors.border)
      .child(this.fileLabel(colors))
      .when(this.changedOnDisk, (element) => element.child(this.diskNotice(colors)))
      .when(Boolean(this.saveError), (element) => element.child(div().flex_none().text_color(colors.ansi1).child(this.saveError ?? "")))
      .when(this.rows.length > 0, (element) => element.child(this.modeSwitch(colors)))
      .child(div().id("file-viewer-close").w(20).text_center().cursor_pointer().text_color(colors.dim).hover((style) => style.text_color(colors.foreground))
        .on_click(() => this.requestClose()).child("×"));
  }

  fileLabel(colors) {
    return h_flex().flex_1().min_w(0).gap(6).items_center()
      .when(this.hasUnsavedEdits(), (element) => element.child(div().flex_none().text_color(colors.ansi3).child(UNSAVED_MARK)))
      .child(div().min_w(0).truncate().text_color(colors.muted).child(this.file ? relativeTo(this.root, this.file) : "File viewer"));
  }

  diskNotice(colors) {
    return h_flex().flex_none().gap(6).items_center().text_color(colors.ansi3)
      .child(div().child(CHANGED_ON_DISK))
      .child(div().id("file-viewer-reload").text_decoration_1().cursor_pointer().hover((style) => style.text_color(colors.foreground))
        .on_click((_event, cx) => cx.spawn(async (cx) => this.reload(cx))).child(RELOAD));
  }

  modeSwitch(colors) {
    const option = (mode, label) => div().id(`file-viewer-${mode}`).px(8).py(2).rounded(5).cursor_pointer()
      .when(this.mode === mode, (element) => element.bg(colors.selected).text_color(colors.foreground))
      .when(this.mode !== mode, (element) => element.text_color(colors.dim).hover((style) => style.bg(colors.hover)))
      .on_click((_event, cx) => { this.mode = mode; cx.notify(); })
      .child(label);
    return h_flex().gap(2).p(2).rounded(7).border_1().border_color(colors.border).text_size(11.5)
      .child(option(FILE_MODE, "File"))
      .child(option(DIFF_MODE, "Diff"));
  }

  diffRow({ kind, number, text }, colors, size) {
    const height = rowHeight(size);
    if (kind === "@") return div().w_full().px(12).h(height).flex_none().truncate().bg(colors.raised).text_color(colors.dim).child(text);
    return h_flex().w_full().h(height).flex_none().gap(10)
      .when(kind === "+", (element) => element.bg(colors.ansi2 + "18"))
      .when(kind === "-", (element) => element.bg(colors.ansi1 + "18"))
      .child(div().w(44).flex_none().text_right().text_color(colors.dim).child(number === undefined ? "" : String(number)))
      .child(div().w(10).flex_none().text_color(kind === "+" ? colors.ansi2 : colors.ansi1).child(kind === "+" || kind === "-" ? kind : ""))
      .child(div().flex_1().min_w(0).truncate().child(text));
  }

  diffBody(colors) {
    const font = settings();
    return div().flex_1().min_h(0).relative().font_family(font.font_family).text_size(font.font_size)
      .child(v_virtual_list("file-viewer-diff", this.rows.length, rowHeight(font.font_size), (index) => String(index),
        (range) => this.rows.slice(range.start, range.end).map((row) => this.diffRow(row, colors, font.font_size))).size_full())
      .child(Scrollbar.vertical("file-viewer-diff").viewport_from_layout().absolute().inset_0());
  }

  searchBar(colors) {
    const button = (id, label, onClick) => div().id(`file-viewer-search-${id}`).w(22).h(22).flex().items_center().justify_center().rounded(5)
      .cursor_pointer().text_color(colors.dim).hover((style) => style.bg(colors.hover).text_color(colors.foreground))
      .on_click((_event, cx) => onClick(cx)).child(label);
    const hasQuery = this.searchInput.value() !== "";
    return h_flex().id("file-viewer-search").absolute().top(8).right(16).w(320).h(36).pl(10).pr(6).gap(4).items_center()
      .rounded(8).border_1().border_color(colors.border).bg(colors.popover).shadow_md().text_size(12.5)
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
      .child(div().flex_1().min_w(0).child(Input.new(this.searchInput).w_full().text_size(12.5).text_color(colors.foreground)))
      .when(hasQuery, (element) => element.child(div().flex_none().px(4).text_color(colors.dim).child(matchLabel(this.search.index, this.search.matches.length))))
      .child(button("previous", "↑", (cx) => this.goToMatch(-1, cx)))
      .child(button("next", "↓", (cx) => this.goToMatch(1, cx)))
      .child(button("close", "×", (cx) => { this.closeSearch(); cx.notify(); }));
  }

  segment({ text, kind }, colors) {
    return div().flex_none().child(text || " ")
      .when(kind === SEGMENT.MATCH, (element) => element.bg(colors.ansi3 + "40"))
      .when(kind === SEGMENT.CURRENT, (element) => element.bg(colors.ansi3).text_color(colors.background));
  }

  highlightedRow(line, index, currentLine, colors, text) {
    return h_flex().w_full().h(text.rowHeight).flex_none().items_center().gap(LINE_NUMBER_GAP).pl(LINE_NUMBER_PADDING)
      .child(div().w(text.numberWidth).flex_none().text_right().text_color(index === currentLine ? colors.foreground : colors.dim).child(String(index + 1)))
      .child(h_flex().flex_1().children(lineSegments(line, this.search.matches, this.search.index).map((segment) => this.segment(segment, colors))));
  }

  highlightedBody(colors) {
    const lines = this.linesOfFile(this.code.value()), style = editorTextStyle();
    const text = { ...style, numberWidth: Math.max(MINIMUM_LINE_NUMBER_DIGITS, String(lines.length).length) * charWidth(style.size) };
    const match = this.search.matches[this.search.index];
    const currentLine = match ? lineIndexOf(lines, match.start) : -1;
    const width = (this.fileLines.longest * charWidth(style.size)) + text.numberWidth + LINE_NUMBER_PADDING + LINE_NUMBER_GAP + 40;
    return div().size_full().relative().font_family(style.family).text_size(style.size)
      .child(div().id("file-viewer-matches-x").size_full().overflow_x_scrollbar()
        .child(div().w_full().min_w(width).h_full().child(v_virtual_list("file-viewer-matches", lines.length, text.rowHeight, (index) => String(index),
          (range) => lines.slice(range.start, range.end).map((line, offset) => this.highlightedRow(line, range.start + offset, currentLine, colors, text)))
          .track_scroll(this.searchScroll).size_full())))
      .child(Scrollbar.vertical("file-viewer-matches").viewport_from_layout().absolute().inset_0());
  }

  fileBody(colors) {
    if (this.isHighlightingMatches()) return this.highlightedBody(colors);
    const font = settings();
    return Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).size_full();
  }

  body(colors) {
    if (this.code && this.mode === DIFF_MODE) return this.diffBody(colors);
    if (!this.code) return div().p(12).text_color(colors.dim).child(this.error ?? (this.request() ? "Loading file…" : "Cmd-click a file path to show it here"));
    return div().flex_1().min_h(0).relative()
      .child(this.fileBody(colors))
      .when(this.search.open, (element) => element.child(this.searchBar(colors)));
  }

  render(cx) {
    this.loadIfRequested(cx);
    this.claimFocusFromPaneHeader(cx);
    const colors = theme();
    return this.withViewerActions(v_flex().id("file-viewer").key_context(VIEWER_CONTEXT).track_focus(this.handle)).size_full().min_h(0).overflow_hidden().bg(colors.background).text_color(colors.foreground).text_size(13)
      .child(this.header(colors))
      .child(this.body(colors));
  }
}
