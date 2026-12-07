# file-viewer — design

## Intent

Cmd-clicking a file path in a Herdr terminal shows the file inside Herdr, in a pane to the
right, instead of handing it to Xcode or BBEdit. The same pane shows the file's git diff.
Staying in one app keeps focus on the agent session.

## Goals

- Cmd-click on a file link (`path`, `path:42`, `path:42:7`, `#L42`) opens it in a right-hand
  pane, scrolled to the line.
- Repeated clicks reuse that pane: one viewer per tab, the newest file replaces the old one.
- A **File | Diff** switch in the pane header. Diff is offered when git reports the file as changed.
- Read-only, syntax highlighted, themed like the rest of Herdr.

## Non-goals

- Editing files.
- URLs (they keep opening in the browser).
- Remote machines (`link.path` is null there): passed on to Herdr's default.

## Anti-goals

- Breaking the existing click: anything the viewer cannot show (binary, over 1 MiB, missing,
  folders) returns `"pass"` so the native opener still runs.
- Depending on the shipped Files/Changes mods' internals, or cloning them.

## Approaches

1. **Own mod: link handler + pane viewer (picked).** Uses Herdr's documented `link.js` hook,
   `pane.split {direction: "right", mod, props}`, `Editor` for code and `exec("git", …)` for
   diffs, the same call the shipped Changes mod makes. Survives Herdr updates.
2. Clone Files + Changes and add "open this file": native look, but clones stop receiving
   Herdr's updates. Rejected.
3. Overlay window (`openOverlay kind: "window"`) instead of a pane: Martin said either is fine;
   a pane is what Herdr's docs recommend for viewers ("A viewer opens beside the shell as a
   pane"), stays with its tab, and needs no window management. Rejected in favour of the pane.

## How it works

- `mod.json`: `{"place": "none", "link_handlers": [{"kind": "file", "pattern": "."}]}`.
  Herdr adds the mod to the personal layout's `link_handlers` on first sight.
- `link.js` `handleLink(click)`:
  1. Pass on remote/unresolved paths, folders, binaries and files over 1 MiB.
  2. Write `setShared("file-viewer:" + tab, {file, line, cwd, seq})`.
  3. If no pane in that tab has `mod === "file-viewer"`, run
     `pane.split {direction: "right", pane: source.pane, mod: "file-viewer", props: {tab}}`.
  4. Return `"handled"`.
- `main.js` view: reads `shared("file-viewer:" + props().tab)` on render; when `seq` changes it
  loads the file (`readTextFile`), builds a readonly `EditorState` with the language from the
  extension and `theme()` syntax colours, and places the cursor on the line.
- Diff: `git diff HEAD --no-color --no-ext-diff -- <file>` from the file's repo root (read-only
  flags as in the Changes mod). Rows coloured added/removed/context. **Martin's call pending →
  my call:** uncommitted changes vs HEAD, matching the Changes panel he referenced. Branch
  diff vs `main` can be a later toggle.
- Header: file path (relative to repo root), File | Diff switch, close button (`pane.close`).

## Constraints

- Herdr 0.9.5 mod runtime (gpui-kit JS). `herdr-app check` must pass.
- Source lives in `herdr-addons/file-viewer` (own git repo); installed by copying into
  `~/.config/herdr-app/mods/file-viewer`, like herdr-screenshots.
- Pure helpers (link → decision, language from extension, diff parsing) live in `lib.js` and
  are unit-tested with `node --test`; the view and link wiring are verified live.

## Left to the builder

- Whether `set_selected_range` scrolls the editor to the cursor; if not, find the scroll API or
  fall back to opening at the top. Verify early.
- Exact header styling, mirroring the shipped Changes mod.
