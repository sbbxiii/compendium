# Compendium

> *Notes, docs, and wiki, all in one synced space.*

A standalone, zero-dependency Docs & Wiki plugin for [Super Productivity](https://super-productivity.com).

![Compendium Dark Theme](assets/rich-dark.png)

- **Plugin ID:** `compendium` · **Version:** `2.2.2`
- **Package:** [`dist/compendium.zip`](https://github.com/sbbxiii/compendium/releases/tag/v2.2.2) (`95,670` bytes; bundled `index.html` = `90.95 KB`, under SP's `100 KB` limit)
- **Zero tasks required**, zero external servers, zero network permissions (`permissions: []`, `dataSharing: []`).
- **Syncs natively** across every Super Productivity device via `persistDataSynced()` / `loadSyncedData()` / `PERSISTED_DATA_CHANGED`.

## Screenshots

| Dynamic Table Picker | Light Paper Theme |
| --- | --- |
| ![Dynamic Table Picker](assets/table-picker.png) | ![Light Paper Theme](assets/light-paper.png) |

## Install

1. Download `compendium.zip` from the [**v2.2.2 release**](https://github.com/sbbxiii/compendium/releases/tag/v2.2.2) (or use `dist/compendium.zip`).
2. Open **Settings → Plugins → Community → Install from file**.
3. Select `compendium.zip`.
4. Repeat on each device you want to view or edit your wiki on (your pages sync automatically).

- **Full-page view:** click **Compendium** in the left sidebar (or bind the **Open Compendium** keyboard shortcut).
- **Right-hand side panel:** click the top-right **Compendium** button to toggle the quick pane without leaving your task list.

## Features

- **Unified `Rich` mode (default)** + **`Split`** + **`Markdown`** — drag-highlight smoothly across the whole page, semantic clean-paste (keeps bold/italic/code/safe links, strips messy website styles), `Cmd/Ctrl+S`, `Cmd/Ctrl+B`, `Cmd/Ctrl+I`, `Cmd/Ctrl+Click` on `[[wiki links]]` & `#tags`.
- **Dynamic Table Picker** — 8×6 hover grid, numeric **Rows × Columns** inputs, header-label toggle, inserts right at your cursor, vertical column dividers, **`+ Row` / `+ Col`** controls, and `Tab` / `Shift+Tab` cell navigation (auto-adds a new row at the last cell).
- **Nested folders & pages** — collapsible tree, drag-and-drop move/nest, Move modal, search across titles/content/`#tags`, pinned section, and automatic **Linked from** backlinks.
- **Templates & `/` slash menu** — Meeting Notes, Technical Spec, Daily Log, Checklist/Runbook, plus `[[` wiki-link autocomplete.
- **Zero-leak long-term storage** — deleted items shrink to minimal `~95B` tombstones and automatically recycle after a 24-hour multi-device sync safety window, so total synced keys stay bounded by your active pages. Includes a **Compact deleted slots** button inside Export / Import.
- **Export / Import** — single-page `.md` download or full `.zip` backup (`~/Downloads/compendium-backup-YYYY-MM-DD.zip`). Backwards-compatible import for `.md`, `.zip`, `_compendium-meta.json`, and legacy `_sp-wiki-meta.json`.
- **Native SP Dark + Light Paper theme** with frosted-glass topbar and one-click toggle.
- **Offline safe Markdown engine** — headings, bold/italic/strike, nested lists, checklists (shared global indices across callouts), callouts (`> [!NOTE]`, `> [!TIP]`, `> [!WARNING]`, `> [!IMPORTANT]`), fenced code blocks, balanced-paren Wikipedia URLs, escaped pipes (`\|`), code-span pipes (`` `a || b` ``), 1-column tables, hex-color-aware `#tags`, and HTML/URL XSS sanitization.

## Compatibility

- Tested against **Super Productivity `v18.9.1`** (hybrid `index` + per-key LWW) and **`v21.0.0+`** (auto-activates `listSyncedDataKeys` reconciliation and `triggerSync()`).

## Build & Test

```bash
node tests/smoke.mjs
node scripts/pack.mjs
```
