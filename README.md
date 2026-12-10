# file-viewer

A Herdr mod: Cmd-click a file path in a terminal and it opens read-only in a pane to the
right, at the clicked line. When git has uncommitted changes for the file, the pane's
**File | Diff** switch shows them (`git diff HEAD`).

- **Cmd-F** finds text in the file: Enter or Cmd-G for the next match, Shift-Enter or
  Cmd-Shift-G for the previous one, Escape closes. The current match is selected.
- One viewer per tab: the next click replaces the file.
- The view follows the file: edits and diff refresh while it is shown.
- Binary files, files over 1 MiB, folders, URLs and remote terminals open the usual way.

## Install

```sh
./install.sh
```

Copies the mod to `~/.config/herdr-app/mods/file-viewer`, adds its keys (Cmd-F and friends,
under `mod:file-viewer`) to `~/.config/herdr-app/keys.json` without replacing any you set, and runs
`herdr-app check`.
Herdr adds it to your layout's `link_handlers` the first time it sees it.

## Remove

Delete `"file-viewer"` from `link_handlers` in `~/.config/herdr-app/layouts/<layout>.json`,
then `rm -rf ~/.config/herdr-app/mods/file-viewer`.

## Develop

```sh
npm test
```

`lib.js` holds the pure helpers (tested with `node --test`); `link.js` handles clicks;
`main.js` is the pane.
// test
