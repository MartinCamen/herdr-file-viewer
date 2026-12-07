// file-viewer: the pane that shows the file last Cmd-clicked in its tab.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState } from "gpui-base";
import { props, shared, theme, settings, panes, run, exec, readTextFile } from "herdr";
import { requestKey, languageFor, offsetOfLine, relativeTo, folderOf, findViewerPane } from "./lib.js";

const MISSING = "This file is no longer available";
const UNREADABLE = "Cannot preview this file (binary, too large, or unreadable)";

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

export default class FileViewer extends View {
  init() {
    this.seq = 0;
    this.file = null;
    this.root = null;
    this.code = null;
    this.error = null;
  }

  request() {
    return shared(requestKey(props()?.tab ?? ""));
  }

  loadIfRequested(cx) {
    const request = this.request();
    if (!request || request.seq === this.seq) return;
    this.seq = request.seq;
    cx.spawn(async (cx) => this.load(request, cx));
  }

  async load(request, cx) {
    const [text, root] = await Promise.all([readTextFile(request.file).catch(() => undefined), repositoryRoot(request.file)]);
    if (request.seq !== this.seq) return;
    this.code?.release();
    Object.assign(this, { file: request.file, root, code: null, error: null });
    if (text === null) this.error = MISSING;
    else if (text === undefined || text.includes("\0")) this.error = UNREADABLE;
    else this.code = this.editorFor(request, text);
    cx.notify();
  }

  editorFor(request, text) {
    const code = EditorState.new({ language: languageFor(request.file), value: text, readonly: true, syntax: syntaxColors(theme()) });
    const offset = offsetOfLine(text, request.line);
    code.set_selected_range({ start: offset, end: offset });
    return code;
  }

  close() {
    const pane = findViewerPane(panes(), props()?.tab ?? "");
    if (pane) run("pane.close", { pane: pane.pane });
  }

  header(colors) {
    return h_flex().h(32).flex_none().px(14).gap(8).items_center().text_size(12.5).border_b(1).border_color(colors.border)
      .child(div().flex_1().min_w(0).truncate().text_color(colors.muted).child(this.file ? relativeTo(this.root, this.file) : "File viewer"))
      .child(div().id("file-viewer-close").w(20).text_center().cursor_pointer().text_color(colors.dim).hover((style) => style.text_color(colors.foreground))
        .on_click(() => this.close()).child("×"));
  }

  body(colors) {
    if (!this.code) return div().p(12).text_color(colors.dim).child(this.error ?? (this.request() ? "Loading file…" : "Cmd-click a file path to show it here"));
    const font = settings();
    return Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0);
  }

  render(cx) {
    this.loadIfRequested(cx);
    const colors = theme();
    return v_flex().id("file-viewer").size_full().min_h(0).overflow_hidden().bg(colors.background).text_color(colors.foreground).text_size(13)
      .child(this.header(colors))
      .child(this.body(colors));
  }
}
