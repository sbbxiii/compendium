/* SP Wiki — Main UI Controller */
(function () {
  'use strict';

  var MD = window.SPWikiMarkdown;
  var ZIP = window.SPWikiZip;
  var StoreMod = window.SPWikiStore;

  var TEMPLATES = [
    {
      id: 'meeting',
      name: 'Meeting Notes',
      desc: 'Date, attendees, agenda, decisions & action items',
      content:
        '# Meeting Title\n\n' +
        '**Date:** ' + new Date().toISOString().slice(0, 10) + '\n' +
        '**Attendees:** \n' +
        '**Tags:** #meeting\n\n' +
        '## Agenda\n- \n\n' +
        '## Notes\n- \n\n' +
        '## Decisions\n> [!IMPORTANT] Key decision\n> \n\n' +
        '## Action Items\n- [ ] \n',
    },
    {
      id: 'spec',
      name: 'Technical Spec',
      desc: 'Goal, context, architecture, risks & checklist',
      content:
        '# Feature / System Spec\n\n#spec\n\n' +
        '## Goal\n\n\n' +
        '## Context & Links\n- Related: [[\n\n' +
        '## Design\n\n\n' +
        '## Trade-offs\n| Option | Pros | Cons |\n| --- | --- | --- |\n| A | | |\n| B | | |\n\n' +
        '## Rollout Checklist\n- [ ] Draft reviewed\n- [ ] Tested\n- [ ] Shipped\n',
    },
    {
      id: 'daily',
      name: 'Daily Log',
      desc: 'Focus, notes, wins & tomorrow’s priorities',
      content:
        '# ' + new Date().toISOString().slice(0, 10) + '\n\n#daily\n\n' +
        '## Focus Today\n- [ ] \n\n' +
        '## Notes\n\n\n' +
        '## Wins\n- \n\n' +
        '## Tomorrow\n- \n',
    },
    {
      id: 'checklist',
      name: 'Checklist / Runbook',
      desc: 'Step-by-step repeatable procedure with callouts',
      content:
        '# Runbook Title\n\n#runbook\n\n' +
        '> [!TIP] Prerequisites\n> List anything needed before starting.\n\n' +
        '## Steps\n- [ ] Step 1\n- [ ] Step 2\n- [ ] Step 3\n\n' +
        '## Verification\n- [ ] Everything confirmed working\n',
    },
  ];

  var SLASH_COMMANDS = [
    { label: 'Heading 2', hint: '##', insert: '## ' },
    { label: 'Heading 3', hint: '###', insert: '### ' },
    { label: 'Checklist item', hint: '- [ ]', insert: '- [ ] ' },
    { label: 'Callout: Note', hint: '[!NOTE]', insert: '> [!NOTE] Note\n> ' },
    { label: 'Callout: Tip', hint: '[!TIP]', insert: '> [!TIP] Tip\n> ' },
    { label: 'Callout: Warning', hint: '[!WARNING]', insert: '> [!WARNING] Warning\n> ' },
    { label: 'Code block', hint: '```', insert: '```\n\n```' },
    { label: 'Table', hint: '3 cols', insert: '| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n| | | |\n' },
    { label: 'Divider', hint: '---', insert: '\n---\n' },
    { label: 'Wiki link', hint: '[[]]', insert: '[[' },
  ];

  // State (adapter & store initialized asynchronously after waiting for window.PluginAPI)
  var adapter = null;
  var store = null;
  var activePageId = null;
  var expandedFolders = new Set();
  var activeTagFilter = null;
  var searchQuery = '';
  var saveTimer = null;
  var localDirty = false;
  var lastKnownRemoteUpdatedAt = 0;
  var pendingRemoteConflictPage = null;
  var dragPayload = null;
  var autocompleteState = null;

  // DOM refs
  var $ = function (id) { return document.getElementById(id); };
  var els = {
    app: $('app'),
    compatBanner: $('compat-banner'),
    sidebar: $('sidebar'),
    sidebarBackdrop: $('sidebar-backdrop'),
    btnToggleSidebar: $('btn-toggle-sidebar'),
    btnHome: $('btn-home'),
    breadcrumbs: $('breadcrumbs'),
    saveStatus: $('save-status'),
    btnSync: $('btn-sync'),
    btnExport: $('btn-export'),
    btnTheme: $('btn-theme'),
    btnHideKb: $('btn-hide-kb'),
    searchInput: $('search-input'),
    btnClearSearch: $('btn-clear-search'),
    btnNewPage: $('btn-new-page'),
    btnNewFolder: $('btn-new-folder'),
    btnTemplates: $('btn-templates'),
    tagFilters: $('tag-filters'),
    searchResults: $('search-results'),
    treeContainer: $('tree-container'),
    pinnedSection: $('pinned-section'),
    pinnedList: $('pinned-list'),
    rootDropzone: $('root-dropzone'),
    treeRoot: $('tree-root'),
    statsLabel: $('stats-label'),
    syncModeLabel: $('sync-mode-label'),
    emptyState: $('empty-state'),
    btnEmptyNewPage: $('btn-empty-new-page'),
    btnEmptyTemplate: $('btn-empty-template'),
    pageView: $('page-view'),
    conflictBanner: $('conflict-banner'),
    btnConflictKeep: $('btn-conflict-keep'),
    btnConflictLoad: $('btn-conflict-load'),
    pageTitle: $('page-title'),
    btnPinPage: $('btn-pin-page'),
    btnMovePage: $('btn-move-page'),
    btnExportPage: $('btn-export-page'),
    btnDeletePage: $('btn-delete-page'),
    pageTagsBar: $('page-tags-bar'),
    editor: $('editor'),
    preview: $('preview'),
    backlinksPanel: $('backlinks-panel'),
    backlinksList: $('backlinks-list'),
    autocomplete: $('autocomplete-popup'),
    modalOverlay: $('modal-overlay'),
    modalTitle: $('modal-title'),
    modalBody: $('modal-body'),
    modalFooter: $('modal-footer'),
    modalClose: $('modal-close'),
    importFileInput: $('import-file-input'),
    toastContainer: $('toast-container'),
  };

  function toast(msg, ms) {
    var el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    els.toastContainer.appendChild(el);
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, ms || 2600);
  }

  function isNarrow() {
    return window.innerWidth <= 680;
  }

  function setSidebarOpen(open) {
    if (open) {
      els.app.classList.remove('sidebar-collapsed');
      if (isNarrow()) els.sidebarBackdrop.classList.remove('hidden');
    } else {
      els.app.classList.add('sidebar-collapsed');
      els.sidebarBackdrop.classList.add('hidden');
    }
  }

  var activeViewMode = 'rich';
  var syncFromRichTimer = null;
  var richUpdating = false;
  var savedRichRange = null;
  var activeTableCell = null;

  function flushRichSync() {
    if (syncFromRichTimer) {
      clearTimeout(syncFromRichTimer);
      syncFromRichTimer = null;
    }
    if (activeViewMode === 'rich' && activePageId && !richUpdating) {
      var md = MD.htmlToMarkdown(els.preview);
      if (md !== els.editor.value) {
        els.editor.value = md;
      }
    }
  }

  function setViewMode(mode) {
    if (mode === 'preview') mode = 'rich';
    // Flush any pending Rich edits BEFORE leaving Rich mode so zero keystrokes are lost
    if (activeViewMode === 'rich' && mode !== 'rich') {
      flushRichSync();
    }
    activeViewMode = mode;
    els.app.setAttribute('data-view', mode);
    document.querySelectorAll('.mode-btn').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-mode') === mode);
    });
    if (mode === 'rich') {
      if (activePageId) {
        requestAnimationFrame(function () {
          if (activeViewMode === 'rich' && activePageId) {
            els.preview.setAttribute('contenteditable', 'true');
          }
        });
      } else {
        els.preview.removeAttribute('contenteditable');
      }
      renderPreview();
    } else {
      els.preview.removeAttribute('contenteditable');
      if (mode === 'split') renderPreview();
    }
  }

  function toggleTheme() {
    var root = document.documentElement;
    var current = root.getAttribute('data-theme');
    var next = current === 'light' ? 'dark' : 'light';
    root.setAttribute('data-theme', next);
    try {
      localStorage.setItem('compendium-theme', next);
    } catch (_) {}
  }

  function applySavedTheme() {
    try {
      var saved = localStorage.getItem('compendium-theme');
      if (saved === 'light' || saved === 'dark') {
        document.documentElement.setAttribute('data-theme', saved);
      }
    } catch (_) {}
  }

  function dismissKeyboard() {
    flushSave();
    var ae = document.activeElement;
    if (ae && typeof ae.blur === 'function') ae.blur();
    if (els.preview && typeof els.preview.blur === 'function') els.preview.blur();
    if (els.editor && typeof els.editor.blur === 'function') els.editor.blur();
    if (els.pageTitle && typeof els.pageTitle.blur === 'function') els.pageTitle.blur();
    // Force iOS WKWebView to detach a hooked keyboard from contenteditable
    if (isNarrow() && activeViewMode === 'rich' && els.preview && els.preview.getAttribute('contenteditable') === 'true') {
      els.preview.setAttribute('contenteditable', 'false');
      setTimeout(function () {
        if (activeViewMode === 'rich' && els.preview) els.preview.setAttribute('contenteditable', 'true');
      }, 60);
    }
    var sel = window.getSelection();
    if (sel && sel.removeAllRanges) sel.removeAllRanges();
    if (els.app) els.app.style.height = '';
  }

  function showModal(opts) {
    // On mobile, dismiss the soft keyboard so modals stay centered & never trigger iOS black-frame bugs
    if (isNarrow()) {
      dismissKeyboard();
    }
    els.modalTitle.textContent = opts.title || '';
    els.modalBody.innerHTML = '';
    els.modalFooter.innerHTML = '';
    if (opts.content instanceof Node) {
      els.modalBody.appendChild(opts.content);
    } else if (typeof opts.content === 'string') {
      els.modalBody.innerHTML = opts.content;
    }
    (opts.buttons || []).forEach(function (b) {
      var btn = document.createElement('button');
      btn.className = 'btn ' + (b.className || 'btn-ghost');
      btn.textContent = b.label;
      btn.onclick = function () {
        if (b.onClick) {
          var res = b.onClick();
          if (res === false) return;
        }
        closeModal();
      };
      els.modalFooter.appendChild(btn);
    });
    els.modalOverlay.classList.remove('hidden');
  }

  function closeModal() {
    els.modalOverlay.classList.add('hidden');
    savedRichRange = null;
  }

  function promptText(title, label, defaultValue, onSubmit) {
    var wrap = document.createElement('div');
    var lbl = document.createElement('label');
    lbl.className = 'field-label';
    lbl.textContent = label;
    var input = document.createElement('input');
    input.className = 'field-input';
    input.type = 'text';
    input.value = defaultValue || '';
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        var v = input.value.trim();
        if (!v) return;
        closeModal();
        onSubmit(v);
      }
    });
    wrap.appendChild(lbl);
    wrap.appendChild(input);
    showModal({
      title: title,
      content: wrap,
      buttons: [
        { label: 'Cancel', className: 'btn-ghost' },
        {
          label: 'Save',
          className: 'btn-primary',
          onClick: function () {
            var v = input.value.trim();
            if (!v) return false;
            onSubmit(v);
          },
        },
      ],
    });
    setTimeout(function () { input.focus(); input.select(); }, 30);
  }

  function findPageByTitle(title) {
    var key = String(title || '').trim().toLowerCase();
    return store.getPages().find(function (p) {
      return p.title.trim().toLowerCase() === key;
    }) || null;
  }

  function getFolderPath(folderId) {
    var parts = [];
    var curr = folderId ? store.getFolder(folderId) : null;
    var guard = 0;
    while (curr && guard++ < 20) {
      parts.unshift(curr);
      curr = curr.parentId ? store.getFolder(curr.parentId) : null;
    }
    return parts;
  }

  function isDescendantFolder(folderId, possibleParentId) {
    var curr = possibleParentId ? store.getFolder(possibleParentId) : null;
    var guard = 0;
    while (curr && guard++ < 20) {
      if (curr.id === folderId) return true;
      curr = curr.parentId ? store.getFolder(curr.parentId) : null;
    }
    return false;
  }

  function getAllTags() {
    var counts = Object.create(null);
    store.getPages().forEach(function (p) {
      (p.tags || []).forEach(function (t) {
        counts[t] = (counts[t] || 0) + 1;
      });
    });
    return Object.keys(counts).sort().map(function (t) { return { tag: t, count: counts[t] }; });
  }

  function renderTagFilters() {
    var tags = getAllTags();
    if (tags.length === 0) {
      els.tagFilters.classList.add('hidden');
      els.tagFilters.innerHTML = '';
      return;
    }
    els.tagFilters.classList.remove('hidden');
    els.tagFilters.innerHTML = '';
    tags.slice(0, 12).forEach(function (item) {
      var chip = document.createElement('button');
      chip.className = 'tag-chip' + (activeTagFilter === item.tag ? ' active' : '');
      chip.textContent = '#' + item.tag;
      chip.title = item.count + ' page(s)';
      chip.onclick = function () {
        activeTagFilter = activeTagFilter === item.tag ? null : item.tag;
        renderSidebar();
      };
      els.tagFilters.appendChild(chip);
    });
  }

  function renderBreadcrumbs(page) {
    if (!page) {
      els.breadcrumbs.textContent = '';
      return;
    }
    var chain = getFolderPath(page.folderId).map(function (f) { return f.name; });
    chain.push(page.title);
    els.breadcrumbs.textContent = chain.join(' / ');
  }

  function renderPageTags(page) {
    els.pageTagsBar.innerHTML = '';
    if (!page || !page.tags || page.tags.length === 0) return;
    page.tags.forEach(function (t) {
      var pill = document.createElement('span');
      pill.className = 'tag-pill';
      pill.textContent = '#' + t;
      pill.onclick = function () {
        activeTagFilter = t;
        renderSidebar();
        setSidebarOpen(true);
      };
      els.pageTagsBar.appendChild(pill);
    });
  }

  function renderTreeNodeFolder(folder, foldersByParent, pagesByFolder) {
    var wrap = document.createElement('div');
    var isOpen = expandedFolders.has(folder.id);

    var row = document.createElement('div');
    row.className = 'tree-node';
    row.draggable = true;
    row.dataset.type = 'folder';
    row.dataset.id = folder.id;

    var caret = document.createElement('span');
    caret.className = 'tree-caret' + (isOpen ? ' open' : '');
    caret.textContent = '▸';

    var icon = document.createElement('span');
    icon.className = 'tree-icon';
    icon.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';

    var label = document.createElement('span');
    label.className = 'tree-node-label';
    label.textContent = folder.name;

    var actions = document.createElement('span');
    actions.className = 'tree-actions';
    actions.innerHTML =
      '<button class="tree-action-btn" data-act="add-page" title="New page inside">+</button>' +
      '<button class="tree-action-btn" data-act="rename" title="Rename">✎</button>' +
      '<button class="tree-action-btn" data-act="delete" title="Delete folder">×</button>';

    actions.addEventListener('click', function (e) {
      e.stopPropagation();
      var act = e.target.getAttribute('data-act');
      if (act === 'add-page') {
        expandedFolders.add(folder.id);
        createPage({ folderId: folder.id });
      } else if (act === 'rename') {
        promptText('Rename Folder', 'Folder name', folder.name, async function (name) {
          await store.saveFolder(Object.assign({}, folder, { name: name }));
          renderSidebar();
          if (activePageId) renderBreadcrumbs(store.getPage(activePageId));
        });
      } else if (act === 'delete') {
        showModal({
          title: 'Delete Folder?',
          content: '<p style="margin:0;color:var(--text-muted)">Folder <strong>' + MD.escapeHtml(folder.name) + '</strong> will be deleted. Pages inside will safely move up to its parent.</p>',
          buttons: [
            { label: 'Cancel', className: 'btn-ghost' },
            {
              label: 'Delete',
              className: 'btn-danger',
              onClick: async function () {
                await store.deleteFolder(folder.id);
                renderSidebar();
                if (activePageId) renderBreadcrumbs(store.getPage(activePageId));
                toast('Folder deleted');
              },
            },
          ],
        });
      }
    });

    row.onclick = function () {
      if (expandedFolders.has(folder.id)) expandedFolders.delete(folder.id);
      else expandedFolders.add(folder.id);
      renderSidebar();
    };

    // Drag & Drop
    row.addEventListener('dragstart', function (e) {
      dragPayload = { type: 'folder', id: folder.id };
      e.dataTransfer.effectAllowed = 'move';
    });
    row.addEventListener('dragover', function (e) {
      if (!dragPayload) return;
      if (dragPayload.type === 'folder' && (dragPayload.id === folder.id || isDescendantFolder(dragPayload.id, folder.id))) return;
      e.preventDefault();
      row.classList.add('drop-target');
    });
    row.addEventListener('dragleave', function () {
      row.classList.remove('drop-target');
    });
    row.addEventListener('drop', async function (e) {
      e.preventDefault();
      e.stopPropagation();
      row.classList.remove('drop-target');
      if (!dragPayload) return;
      if (dragPayload.type === 'page') {
        var p = store.getPage(dragPayload.id);
        if (p && p.folderId !== folder.id) {
          expandedFolders.add(folder.id);
          await store.savePage(Object.assign({}, p, { folderId: folder.id }));
          renderSidebar();
          if (activePageId === p.id) renderBreadcrumbs(store.getPage(p.id));
        }
      } else if (dragPayload.type === 'folder') {
        var f = store.getFolder(dragPayload.id);
        if (f && f.id !== folder.id && !isDescendantFolder(f.id, folder.id)) {
          expandedFolders.add(folder.id);
          await store.saveFolder(Object.assign({}, f, { parentId: folder.id }));
          renderSidebar();
        }
      }
      dragPayload = null;
    });

    row.appendChild(caret);
    row.appendChild(icon);
    row.appendChild(label);
    row.appendChild(actions);
    wrap.appendChild(row);

    if (isOpen) {
      var children = document.createElement('div');
      children.className = 'tree-children';
      (foldersByParent[folder.id] || []).forEach(function (cf) {
        children.appendChild(renderTreeNodeFolder(cf, foldersByParent, pagesByFolder));
      });
      (pagesByFolder[folder.id] || []).forEach(function (cp) {
        children.appendChild(renderTreeNodePage(cp));
      });
      wrap.appendChild(children);
    }

    return wrap;
  }

  function renderTreeNodePage(page) {
    var row = document.createElement('div');
    row.className = 'tree-node' + (activePageId === page.id ? ' active' : '');
    row.draggable = true;
    row.dataset.type = 'page';
    row.dataset.id = page.id;

    var spacer = document.createElement('span');
    spacer.className = 'tree-caret';
    spacer.textContent = page.pinned ? '★' : '';
    spacer.style.color = page.pinned ? 'var(--accent)' : '';

    var icon = document.createElement('span');
    icon.className = 'tree-icon';
    icon.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';

    var label = document.createElement('span');
    label.className = 'tree-node-label';
    label.textContent = page.title;

    row.onclick = function () {
      openPage(page.id);
      if (isNarrow()) setSidebarOpen(false);
    };

    row.addEventListener('dragstart', function (e) {
      dragPayload = { type: 'page', id: page.id };
      e.dataTransfer.effectAllowed = 'move';
    });

    row.appendChild(spacer);
    row.appendChild(icon);
    row.appendChild(label);
    return row;
  }

  function renderSearchResults() {
    var q = searchQuery.trim().toLowerCase();
    var pages = store.getPages();
    var matches = pages.filter(function (p) {
      if (q.startsWith('#')) {
        var t = q.slice(1);
        return (p.tags || []).some(function (tag) { return tag.includes(t); });
      }
      return (
        p.title.toLowerCase().includes(q) ||
        (p.content || '').toLowerCase().includes(q) ||
        (p.tags || []).some(function (tag) { return tag.includes(q); })
      );
    });

    els.searchResults.innerHTML = '';
    if (matches.length === 0) {
      els.searchResults.innerHTML = '<div style="padding:12px 8px;color:var(--text-faint);font-size:12.5px">No matching pages.</div>';
      return;
    }

    matches.forEach(function (p) {
      var item = document.createElement('div');
      item.className = 'search-result-item';
      var title = document.createElement('div');
      title.className = 'search-result-title';
      title.textContent = p.title;
      var snip = document.createElement('div');
      snip.className = 'search-result-snippet';
      var content = (p.content || '').replace(/\s+/g, ' ').trim();
      var idx = content.toLowerCase().indexOf(q);
      snip.textContent = idx > 20 ? '…' + content.slice(idx - 15, idx + 70) : content.slice(0, 85);
      item.appendChild(title);
      item.appendChild(snip);
      item.onclick = function () {
        openPage(p.id);
        if (isNarrow()) setSidebarOpen(false);
      };
      els.searchResults.appendChild(item);
    });
  }

  function renderSidebar() {
    renderTagFilters();

    var allPages = store.getPages();
    var filteredPages = activeTagFilter
      ? allPages.filter(function (p) { return (p.tags || []).includes(activeTagFilter); })
      : allPages;

    els.statsLabel.textContent = allPages.length + (allPages.length === 1 ? ' page' : ' pages');

    if (searchQuery.trim()) {
      els.searchResults.classList.remove('hidden');
      els.treeContainer.classList.add('hidden');
      renderSearchResults();
      return;
    }

    els.searchResults.classList.add('hidden');
    els.treeContainer.classList.remove('hidden');

    // Pinned section
    var pinned = filteredPages.filter(function (p) { return p.pinned; });
    if (pinned.length > 0) {
      els.pinnedSection.classList.remove('hidden');
      els.pinnedList.innerHTML = '';
      pinned.forEach(function (p) {
        els.pinnedList.appendChild(renderTreeNodePage(p));
      });
    } else {
      els.pinnedSection.classList.add('hidden');
    }

    // Group folders & pages
    var folders = store.getFolders();
    var foldersByParent = Object.create(null);
    folders.forEach(function (f) {
      var pid = f.parentId && store.getFolder(f.parentId) ? f.parentId : '__root__';
      (foldersByParent[pid] = foldersByParent[pid] || []).push(f);
    });

    var pagesByFolder = Object.create(null);
    filteredPages.forEach(function (p) {
      var fid = p.folderId && store.getFolder(p.folderId) ? p.folderId : '__root__';
      (pagesByFolder[fid] = pagesByFolder[fid] || []).push(p);
    });

    els.treeRoot.innerHTML = '';
    if (!activeTagFilter) {
      (foldersByParent.__root__ || []).forEach(function (f) {
        els.treeRoot.appendChild(renderTreeNodeFolder(f, foldersByParent, pagesByFolder));
      });
      (pagesByFolder.__root__ || []).forEach(function (p) {
        els.treeRoot.appendChild(renderTreeNodePage(p));
      });
    } else {
      filteredPages.forEach(function (p) {
        els.treeRoot.appendChild(renderTreeNodePage(p));
      });
    }

    if (els.treeRoot.children.length === 0) {
      els.treeRoot.innerHTML = activeTagFilter
        ? '<div style="padding:10px 8px;color:var(--text-faint);font-size:12px">No pages match <strong>#' + MD.escapeHtml(activeTagFilter) + '</strong>. Click the tag chip above to clear.</div>'
        : '<div style="padding:10px 8px;color:var(--text-faint);font-size:12px">No pages yet. Click <strong>+ Page</strong> to start.</div>';
    }
  }

  function ensureTableScrollBox(wrap) {
    var tbl = wrap.querySelector('table');
    if (!tbl || (tbl.parentElement && tbl.parentElement.classList.contains('table-scroll'))) return tbl;
    var scroller = document.createElement('div');
    scroller.className = 'table-scroll';
    wrap.insertBefore(scroller, tbl);
    scroller.appendChild(tbl);
    return tbl;
  }

  function ensureEscapeParagraphs(wrap) {
    // Always keep a tappable paragraph right above (if first child) and below (if last child or touching another table)
    if (!wrap || wrap.parentNode !== els.preview) return;
    if (!wrap.previousSibling || (wrap.previousSibling.classList && wrap.previousSibling.classList.contains('table-wrap'))) {
      var prevP = document.createElement('p');
      prevP.appendChild(document.createElement('br'));
      wrap.before(prevP);
    }
    if (!wrap.nextSibling || (wrap.nextSibling.classList && wrap.nextSibling.classList.contains('table-wrap'))) {
      var nextP = document.createElement('p');
      nextP.appendChild(document.createElement('br'));
      wrap.after(nextP);
    }
  }

  function deleteTableWrap(wrap) {
    if (!wrap || !wrap.parentNode) return;
    var target = wrap.nextElementSibling && wrap.nextElementSibling.tagName === 'P'
      ? wrap.nextElementSibling
      : (wrap.previousElementSibling && wrap.previousElementSibling.tagName === 'P' ? wrap.previousElementSibling : null);
    wrap.remove();
    activeTableCell = null;
    if (!els.preview.children.length) {
      var p = document.createElement('p');
      p.appendChild(document.createElement('br'));
      els.preview.appendChild(p);
      target = p;
    }
    if (target) {
      var r = document.createRange();
      r.selectNodeContents(target);
      r.collapse(true);
      var s = window.getSelection();
      if (s) {
        s.removeAllRanges();
        s.addRange(r);
      }
    }
    syncRichToMarkdown();
    toast('Table deleted');
  }

  function attachTableControls(wrap) {
    if (!wrap) return;
    var tbl = ensureTableScrollBox(wrap);
    if (!tbl) return;
    ensureEscapeParagraphs(wrap);
    if (wrap.querySelector('.table-controls')) return;

    var bar = document.createElement('div');
    bar.className = 'table-controls';
    bar.setAttribute('contenteditable', 'false');

    var makeBtn = function (label, cls, title, onClick) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'tbl-add-btn' + (cls ? ' ' + cls : '');
      b.textContent = label;
      b.title = title;
      b.onmousedown = function (e) { e.preventDefault(); };
      b.onclick = function (e) {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      };
      return b;
    };

    var getFocusedCell = function () {
      var sel = window.getSelection();
      if (sel && sel.anchorNode) {
        var c = sel.anchorNode.nodeType === 1
          ? sel.anchorNode.closest('td,th')
          : (sel.anchorNode.parentElement && sel.anchorNode.parentElement.closest('td,th'));
        if (c && tbl.contains(c)) return c;
      }
      return activeTableCell && tbl.contains(activeTableCell) ? activeTableCell : null;
    };

    var addRow = makeBtn('+ Row', '', 'Add row', function () {
      var cols = (tbl.rows[0] && tbl.rows[0].cells.length) || 1;
      var tr = tbl.insertRow(-1);
      for (var c = 0; c < cols; c++) tr.insertCell(-1);
      syncRichToMarkdown();
    });

    var delRow = makeBtn('− Row', '', 'Remove current or last row', function () {
      if (tbl.rows.length <= 1) {
        deleteTableWrap(wrap);
        return;
      }
      var cell = getFocusedCell();
      var rIdx = cell && cell.parentElement ? cell.parentElement.rowIndex : tbl.rows.length - 1;
      // If deleting the header row (0) and body rows exist, promote next row into <thead>
      if (rIdx === 0 && tbl.rows.length > 1) {
        var headerTr = tbl.rows[0];
        var nextTr = tbl.rows[1];
        for (var ci = 0; ci < headerTr.cells.length; ci++) {
          headerTr.cells[ci].innerHTML = nextTr.cells[ci] ? nextTr.cells[ci].innerHTML : '';
        }
        nextTr.remove();
      } else {
        tbl.deleteRow(rIdx);
      }
      activeTableCell = null;
      syncRichToMarkdown();
    });

    var addCol = makeBtn('+ Col', '', 'Add column', function () {
      Array.from(tbl.rows).forEach(function (r, ri) {
        var cell = document.createElement(ri === 0 ? 'th' : 'td');
        cell.textContent = ri === 0 ? 'Column ' + (r.cells.length + 1) : '';
        r.appendChild(cell);
      });
      syncRichToMarkdown();
    });

    var delCol = makeBtn('− Col', '', 'Remove current or last column', function () {
      var colCount = (tbl.rows[0] && tbl.rows[0].cells.length) || 0;
      if (colCount <= 1) {
        deleteTableWrap(wrap);
        return;
      }
      var cell = getFocusedCell();
      var cIdx = cell ? cell.cellIndex : colCount - 1;
      Array.from(tbl.rows).forEach(function (r) {
        if (r.cells[cIdx]) r.deleteCell(cIdx);
      });
      activeTableCell = null;
      syncRichToMarkdown();
    });

    var delTable = makeBtn('Delete', 'tbl-del-btn', 'Delete table', function () {
      deleteTableWrap(wrap);
    });

    bar.appendChild(addRow);
    bar.appendChild(delRow);
    bar.appendChild(addCol);
    bar.appendChild(delCol);
    bar.appendChild(delTable);
    wrap.appendChild(bar);
  }

  function renderPreview() {
    var page = activePageId ? store.getPage(activePageId) : null;
    if (!page) {
      els.preview.innerHTML = '';
      els.backlinksPanel.classList.add('hidden');
      return;
    }

    var content = els.editor.value;
    els.preview.innerHTML = MD.renderMarkdown(content, {
      resolveWikiLink: function (target) {
        return { exists: !!findPageByTitle(target) };
      },
    });

    // Clickable wiki links (in Rich mode, require Cmd/Ctrl+Click so regular clicks edit text!)
    els.preview.querySelectorAll('.wiki-link').forEach(function (el) {
      if (activeViewMode === 'rich') {
        el.title = 'Cmd/Ctrl+Click to open "' + el.getAttribute('data-wiki-target') + '"';
      }
      el.addEventListener('click', function (e) {
        if (activeViewMode === 'rich' && !(e.metaKey || e.ctrlKey)) return;
        e.preventDefault();
        var target = el.getAttribute('data-wiki-target');
        var existing = findPageByTitle(target);
        if (existing) {
          openPage(existing.id);
        } else {
          createPage({ title: target, content: '# ' + target + '\n\n' });
        }
      });
    });

    // Clickable #tags (in Rich mode, require Cmd/Ctrl+Click so regular clicks edit text!)
    els.preview.querySelectorAll('.md-tag').forEach(function (el) {
      el.addEventListener('click', function (e) {
        if (activeViewMode === 'rich' && !(e.metaKey || e.ctrlKey)) return;
        activeTagFilter = el.getAttribute('data-tag');
        renderSidebar();
        setSidebarOpen(true);
      });
    });

    // Interactive checkboxes (mark contenteditable=false so WebKit never traps cursor)
    els.preview.querySelectorAll('.md-checkbox').forEach(function (cb) {
      cb.setAttribute('contenteditable', 'false');
    });

    // Inline + Row / - Row / + Col / - Col / Delete controls on tables in Rich mode
    // (always keep a scrollable container and tappable paragraphs above/below!)
    if (activeViewMode === 'rich') {
      els.preview.querySelectorAll('.table-wrap').forEach(attachTableControls);
      var lastEl = els.preview.lastElementChild;
      if (lastEl && lastEl.classList && lastEl.classList.contains('table-wrap')) {
        var tailP = document.createElement('p');
        tailP.appendChild(document.createElement('br'));
        els.preview.appendChild(tailP);
      }
    } else {
      els.preview.querySelectorAll('.table-wrap').forEach(ensureTableScrollBox);
    }

    // Backlinks
    var targetKey = page.title.trim().toLowerCase();
    var backlinks = store.getPages().filter(function (p) {
      if (p.id === page.id) return false;
      return MD.extractWikiLinks(p.content || '').some(function (lnk) {
        return lnk.trim().toLowerCase() === targetKey;
      });
    });

    if (backlinks.length > 0) {
      els.backlinksPanel.classList.remove('hidden');
      els.backlinksList.innerHTML = '';
      backlinks.forEach(function (bp) {
        var chip = document.createElement('button');
        chip.className = 'backlink-chip';
        chip.textContent = bp.title;
        chip.onclick = function () { openPage(bp.id); };
        els.backlinksList.appendChild(chip);
      });
    } else {
      els.backlinksPanel.classList.add('hidden');
    }
  }

  function toggleMarkdownCheckbox(targetIdx, checked) {
    if (activeViewMode === 'rich') {
      // Flush any pending text edits first and update in-place without destroying Rich cursor
      syncRichToMarkdown();
      return;
    }
    var lines = els.editor.value.split('\n');
    var seen = 0;
    var inFence = false;
    for (var i = 0; i < lines.length; i++) {
      if (/^(`{3,}|~{3,})/.test(lines[i])) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      var m = lines[i].match(/^(\s*[-*+]\s+)\[( |x|X)\](\s+.*)$/);
      if (m) {
        if (seen === targetIdx) {
          lines[i] = m[1] + '[' + (checked ? 'x' : ' ') + ']' + m[3];
          els.editor.value = lines.join('\n');
          scheduleSave();
          renderPreview();
          return;
        }
        seen++;
      }
    }
  }

  function openPage(id) {
    var page = store.getPage(id);
    if (!page) {
      if (activePageId && (saveTimer || syncFromRichTimer)) {
        flushSave();
      }
      activePageId = null;
      localDirty = false;
      els.preview.removeAttribute('contenteditable');
      els.saveStatus.textContent = '';
      els.emptyState.classList.remove('hidden');
      els.pageView.classList.add('hidden');
      renderBreadcrumbs(null);
      renderSidebar();
      return;
    }

    if (activePageId && activePageId !== id && (saveTimer || syncFromRichTimer)) {
      flushSave();
    }

    activePageId = id;
    localDirty = false;
    pendingRemoteConflictPage = null;
    lastKnownRemoteUpdatedAt = page.updatedAt || 0;
    els.conflictBanner.classList.add('hidden');
    els.emptyState.classList.add('hidden');
    els.pageView.classList.remove('hidden');

    els.pageTitle.value = page.title;
    els.editor.value = page.content || '';
    els.btnPinPage.classList.toggle('active', !!page.pinned);
    els.btnPinPage.title = page.pinned ? 'Unpin page' : 'Pin page';
    els.saveStatus.textContent = 'Saved';

    renderBreadcrumbs(page);
    renderPageTags(page);
    renderPreview();
    renderSidebar();
    if (activeViewMode === 'rich') {
      requestAnimationFrame(function () {
        if (activeViewMode === 'rich' && activePageId === id) {
          els.preview.setAttribute('contenteditable', 'true');
        }
      });
    }
  }

  async function createPage(opts) {
    opts = opts || {};
    var page = await store.savePage({
      title: opts.title || 'Untitled Page',
      content: opts.content !== undefined ? opts.content : '',
      folderId: opts.folderId || null,
      tags: MD.extractTags(opts.content || ''),
    });
    if (page.folderId) expandedFolders.add(page.folderId);
    // Don't hide a freshly created page behind an active tag filter
    if (activeTagFilter && !(page.tags || []).includes(activeTagFilter)) {
      activeTagFilter = null;
    }
    // Always close the mobile drawer BEFORE opening/focusing so iOS never hooks the keyboard behind the sidebar
    if (isNarrow()) {
      setSidebarOpen(false);
    }
    openPage(page.id);
    if (!isNarrow()) {
      els.pageTitle.focus();
      els.pageTitle.select();
    }
  }

  function scheduleSave() {
    if (!activePageId) return;
    localDirty = true;
    els.saveStatus.textContent = 'Saving…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 450);
  }

  async function flushSave() {
    flushRichSync();
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!activePageId) return;
    var savingPageId = activePageId;
    var existing = store.getPage(savingPageId);
    if (!existing) return;

    var title = els.pageTitle.value.trim() || 'Untitled';
    var content = els.editor.value;
    var tags = MD.extractTags(content);

    var saved;
    try {
      saved = await store.savePage({
        id: existing.id,
        title: title,
        content: content,
        folderId: existing.folderId,
        order: existing.order,
        pinned: existing.pinned,
        tags: tags,
      });
    } catch (err) {
      if (activePageId === savingPageId) {
        localDirty = true;
        els.saveStatus.textContent = 'Save failed';
      }
      toast('Save failed: ' + (err && err.message ? err.message : 'storage error'), 3500);
      return;
    }
    // Guard against page switch while save was in-flight
    if (activePageId === savingPageId) {
      localDirty = false;
      lastKnownRemoteUpdatedAt = saved.updatedAt || Date.now();
      els.saveStatus.textContent = 'Saved';
      renderBreadcrumbs(saved);
      renderPageTags(saved);
    }
    renderSidebar();
  }

  function syncRichToMarkdown() {
    if (richUpdating || !activePageId) return;
    els.editor.value = MD.htmlToMarkdown(els.preview);
    scheduleSave();
  }

  function openTablePickerModal() {
    // Save cursor position BEFORE modal steals focus so table inserts right where you were typing
    savedRichRange = null;
    if (activeViewMode === 'rich') {
      var sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        var r0 = sel.getRangeAt(0);
        if (els.preview.contains(r0.startContainer)) {
          savedRichRange = r0.cloneRange();
        }
      }
    }
    var rows = 3, cols = 3;
    var wrap = document.createElement('div');
    wrap.className = 'tbl-grid-wrap';
    var dim = document.createElement('div');
    dim.className = 'tbl-dim';
    dim.textContent = '3 × 3 table';
    var grid = document.createElement('div');
    grid.className = 'tbl-grid';
    var cells = [];
    for (var r = 1; r <= 6; r++) {
      for (var c = 1; c <= 8; c++) {
        (function (rr, cc) {
          var cell = document.createElement('div');
          cell.className = 'tbl-cell' + (rr <= rows && cc <= cols ? ' lit' : '');
          cell.onmouseenter = function () {
            rows = rr; cols = cc;
            rInput.value = rr; cInput.value = cc;
            dim.textContent = rr + ' × ' + cc + ' table';
            paint();
          };
          cell.onclick = function () {
            rows = rr; cols = cc;
            var r = savedRichRange;
            savedRichRange = null;
            closeModal();
            insertTableAtCursor(rr, cc, hdrCheck.checked, r);
          };
          grid.appendChild(cell);
          cells.push({ el: cell, r: rr, c: cc });
        })(r, c);
      }
    }
    var inputs = document.createElement('div');
    inputs.className = 'tbl-inputs';
    var rInput = document.createElement('input');
    rInput.type = 'number'; rInput.min = 1; rInput.max = 50; rInput.value = 3; rInput.className = 'field-input'; rInput.placeholder = 'Rows';
    var cInput = document.createElement('input');
    cInput.type = 'number'; cInput.min = 1; cInput.max = 20; cInput.value = 3; cInput.className = 'field-input'; cInput.placeholder = 'Cols';
    var hdrLbl = document.createElement('label');
    hdrLbl.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-muted);width:100%;';
    var hdrCheck = document.createElement('input');
    hdrCheck.type = 'checkbox'; hdrCheck.checked = true;
    hdrLbl.appendChild(hdrCheck);
    hdrLbl.appendChild(document.createTextNode('Fill header labels (Column 1, 2…)'));
    function paint() {
      cells.forEach(function (it) { it.el.classList.toggle('lit', it.r <= rows && it.c <= cols); });
    }
    rInput.oninput = function () { rows = Math.max(1, Math.min(50, Number(rInput.value) || 1)); dim.textContent = rows + ' × ' + cols + ' table'; paint(); };
    cInput.oninput = function () { cols = Math.max(1, Math.min(20, Number(cInput.value) || 1)); dim.textContent = rows + ' × ' + cols + ' table'; paint(); };
    var rl = document.createElement('div'); rl.innerHTML = '<span class="field-label">Rows</span>'; rl.appendChild(rInput);
    var cl = document.createElement('div'); cl.innerHTML = '<span class="field-label">Columns</span>'; cl.appendChild(cInput);
    inputs.appendChild(rl); inputs.appendChild(cl);
    wrap.appendChild(dim); wrap.appendChild(grid); wrap.appendChild(inputs); wrap.appendChild(hdrLbl);
    showModal({
      title: 'Insert Table',
      content: wrap,
      buttons: [
        { label: 'Cancel', className: 'btn-ghost' },
        { label: 'Insert', className: 'btn-primary', onClick: function () { insertTableAtCursor(rows, cols, hdrCheck.checked); } },
      ],
    });
  }

  function insertTableAtCursor(rows, cols, withHeader, rangeOverride) {
    var mdTable = MD.buildMarkdownTable(rows, cols, withHeader);
    var activeRange = rangeOverride !== undefined ? rangeOverride : savedRichRange;
    savedRichRange = null;
    if (activeViewMode === 'rich') {
      var holder = document.createElement('div');
      holder.innerHTML = MD.renderMarkdown(mdTable);
      var tableWrap = holder.querySelector('.table-wrap');
      if (tableWrap) {
        var anchor = null;
        if (activeRange && els.preview.contains(activeRange.startContainer)) {
          var node = activeRange.startContainer;
          while (node && node !== els.preview && node.parentNode !== els.preview) {
            node = node.parentNode;
          }
          if (node && node.parentNode === els.preview) anchor = node;
        }
        var afterP = document.createElement('p');
        afterP.appendChild(document.createElement('br'));
        if (anchor) {
          anchor.after(tableWrap, afterP);
        } else {
          els.preview.appendChild(tableWrap);
          els.preview.appendChild(afterP);
        }
        attachTableControls(tableWrap);
        var firstCell = tableWrap.querySelector('th,td');
        if (firstCell) {
          // Defer focus until after the modal overlay finishes hiding.
          // On narrow/iOS screens, collapse instead of selectNodeContents to avoid WKWebView iframe blanking.
          setTimeout(function () {
            els.preview.focus();
            var sel = window.getSelection();
            var range = document.createRange();
            range.selectNodeContents(firstCell);
            if (isNarrow()) range.collapse(false);
            sel.removeAllRanges();
            sel.addRange(range);
            if (isNarrow() && typeof tableWrap.scrollIntoView === 'function') {
              tableWrap.scrollIntoView({ block: 'nearest' });
            }
          }, 40);
        }
        syncRichToMarkdown();
      }
    } else {
      var ta = els.editor;
      ta.setRangeText('\n' + mdTable + '\n', ta.selectionStart, ta.selectionEnd, 'end');
      ta.focus();
      scheduleSave();
      renderPreview();
    }
  }

  function insertMarkdown(kind) {
    if (kind === 'table') {
      openTablePickerModal();
      return;
    }
    if (activeViewMode === 'rich') {
      els.preview.focus();
      if (kind === 'bold') document.execCommand('bold');
      else if (kind === 'italic') document.execCommand('italic');
      else if (kind === 'strike') document.execCommand('strikeThrough');
      else if (kind === 'ul') document.execCommand('insertUnorderedList');
      else if (kind === 'ol') document.execCommand('insertOrderedList');
      else if (kind === 'h2') document.execCommand('formatBlock', false, 'h2');
      else if (kind === 'quote') document.execCommand('formatBlock', false, 'blockquote');
      else if (kind === 'code') {
        var sel = String(window.getSelection());
        document.execCommand('insertHTML', false, '<code>' + MD.escapeHtml(sel || 'code') + '</code>');
      } else if (kind === 'check') {
        document.execCommand('insertHTML', false, '<ul class="md-list"><li class="task-item"><input type="checkbox" class="md-checkbox" /><span>Task</span></li></ul>');
        // WebKit's execCommand('insertHTML') strips contenteditable="false" — re-apply it explicitly!
        els.preview.querySelectorAll('.md-checkbox').forEach(function (cb) {
          cb.setAttribute('contenteditable', 'false');
        });
      } else if (kind === 'link') {
        var linkRange = null;
        var lSel = window.getSelection();
        if (lSel && lSel.rangeCount > 0 && els.preview.contains(lSel.getRangeAt(0).startContainer)) {
          linkRange = lSel.getRangeAt(0).cloneRange();
        }
        promptText('Insert Link', 'URL', 'https://', function (url) {
          var safe = MD.sanitizeUrl(url, false);
          if (!safe) {
            toast('Invalid URL (use http://, https://, or mailto:)');
            return;
          }
          setTimeout(function () {
            els.preview.focus();
            var s = window.getSelection();
            if (linkRange) {
              s.removeAllRanges();
              s.addRange(linkRange);
            }
            if (s && !s.isCollapsed) {
              document.execCommand('createLink', false, safe);
            } else {
              document.execCommand('insertHTML', false, '<a href="' + MD.escapeHtml(safe) + '" target="_blank" rel="noopener noreferrer">' + MD.escapeHtml(safe) + '</a>');
            }
            syncRichToMarkdown();
          }, 0);
        });
        return;
      } else if (kind === 'wikilink') {
        document.execCommand('insertText', false, '[[]]');
        var ws = window.getSelection();
        if (ws && ws.rangeCount > 0) {
          var wr = ws.getRangeAt(0);
          if (wr.startContainer.nodeType === 3 && wr.startOffset >= 2) {
            wr.setStart(wr.startContainer, wr.startOffset - 2);
            wr.collapse(true);
            ws.removeAllRanges();
            ws.addRange(wr);
          }
        }
      } else if (kind === 'codeblock') {
        document.execCommand('insertHTML', false, '<div class="code-block"><pre><code></code></pre></div>');
      }
      syncRichToMarkdown();
      return;
    }
    var ta = els.editor;
    var start = ta.selectionStart;
    var end = ta.selectionEnd;
    var sel = ta.value.slice(start, end);
    var rep = sel;
    var cursorOffset = null;

    switch (kind) {
      case 'h2': rep = '## ' + (sel || 'Heading'); break;
      case 'bold': rep = '**' + (sel || 'bold') + '**'; break;
      case 'italic': rep = '*' + (sel || 'italic') + '*'; break;
      case 'strike': rep = '~~' + (sel || 'text') + '~~'; break;
      case 'code': rep = '`' + (sel || 'code') + '`'; break;
      case 'ul': rep = '- ' + (sel || 'Item'); break;
      case 'ol': rep = '1. ' + (sel || 'Item'); break;
      case 'check': rep = '- [ ] ' + (sel || 'Task'); break;
      case 'quote': rep = '> ' + (sel || 'Quote'); break;
      case 'link': rep = '[' + (sel || 'text') + '](https://)'; break;
      case 'wikilink': rep = '[[' + (sel || '') + ']]'; cursorOffset = start + 2 + sel.length; break;
      case 'codeblock': rep = '```\n' + (sel || '') + '\n```'; cursorOffset = start + 4; break;
    }

    ta.setRangeText(rep, start, end, 'end');
    if (cursorOffset !== null) ta.setSelectionRange(cursorOffset, cursorOffset);
    ta.focus();
    scheduleSave();
    renderPreview();
  }

  // Autocomplete for / slash menu & [[ wiki links
  function closeAutocomplete() {
    autocompleteState = null;
    els.autocomplete.classList.add('hidden');
    els.autocomplete.innerHTML = '';
  }

  function handleAutocomplete() {
    var ta = els.editor;
    var pos = ta.selectionStart;
    var before = ta.value.slice(0, pos);

    // Wiki link trigger [[...
    var wikiMatch = before.match(/\[\[([^\]\n]*)$/);
    if (wikiMatch) {
      var query = wikiMatch[1].toLowerCase();
      var items = store.getPages()
        .filter(function (p) { return p.id !== activePageId && p.title.toLowerCase().includes(query); })
        .slice(0, 8)
        .map(function (p) {
          return { label: p.title, hint: 'Page', insert: p.title + ']]' };
        });
      if (items.length > 0) {
        showAutocomplete('wiki', pos - wikiMatch[1].length, pos, items);
        return;
      }
    }

    // Slash command trigger at start of line
    var slashMatch = before.match(/(?:^|\n)\/([a-zA-Z0-9 ]*)$/);
    if (slashMatch) {
      var sq = slashMatch[1].toLowerCase();
      var sItems = SLASH_COMMANDS.filter(function (c) {
        return c.label.toLowerCase().includes(sq);
      });
      if (sItems.length > 0) {
        showAutocomplete('slash', pos - slashMatch[1].length - 1, pos, sItems);
        return;
      }
    }

    closeAutocomplete();
  }

  function showAutocomplete(kind, start, end, items) {
    autocompleteState = { kind: kind, start: start, end: end, items: items, activeIdx: 0 };
    renderAutocomplete();
  }

  function renderAutocomplete() {
    if (!autocompleteState) return;
    els.autocomplete.classList.remove('hidden');
    els.autocomplete.innerHTML = '';
    autocompleteState.items.forEach(function (item, idx) {
      var row = document.createElement('div');
      row.className = 'ac-item' + (idx === autocompleteState.activeIdx ? ' active' : '');
      row.innerHTML = '<span>' + MD.escapeHtml(item.label) + '</span><span class="ac-hint">' + MD.escapeHtml(item.hint || '') + '</span>';
      row.onmousedown = function (e) {
        e.preventDefault();
        applyAutocompleteItem(idx);
      };
      els.autocomplete.appendChild(row);
    });
  }

  function applyAutocompleteItem(idx) {
    if (!autocompleteState) return;
    var item = autocompleteState.items[idx];
    if (!item) return;
    els.editor.setRangeText(item.insert, autocompleteState.start, autocompleteState.end, 'end');
    closeAutocomplete();
    els.editor.focus();
    scheduleSave();
    renderPreview();
  }

  // Templates Modal
  function openTemplatesModal() {
    var list = document.createElement('div');
    list.className = 'template-list';
    TEMPLATES.forEach(function (tpl) {
      var card = document.createElement('button');
      card.className = 'template-card';
      card.innerHTML = '<strong>' + MD.escapeHtml(tpl.name) + '</strong><span>' + MD.escapeHtml(tpl.desc) + '</span>';
      card.onclick = function () {
        closeModal();
        createPage({ title: tpl.name, content: tpl.content });
      };
      list.appendChild(card);
    });
    showModal({
      title: 'New Page from Template',
      content: list,
      buttons: [{ label: 'Cancel', className: 'btn-ghost' }],
    });
  }

  // Move Page Modal
  function openMovePageModal() {
    var page = activePageId ? store.getPage(activePageId) : null;
    if (!page) return;
    var wrap = document.createElement('div');
    var lbl = document.createElement('label');
    lbl.className = 'field-label';
    lbl.textContent = 'Destination folder';
    var sel = document.createElement('select');
    sel.className = 'field-select';
    var rootOpt = document.createElement('option');
    rootOpt.value = '';
    rootOpt.textContent = '/ (Root)';
    sel.appendChild(rootOpt);
    store.getFolders().forEach(function (f) {
      var opt = document.createElement('option');
      opt.value = f.id;
      opt.textContent = getFolderPath(f.id).map(function (x) { return x.name; }).join(' / ');
      if (page.folderId === f.id) opt.selected = true;
      sel.appendChild(opt);
    });
    wrap.appendChild(lbl);
    wrap.appendChild(sel);
    showModal({
      title: 'Move "' + page.title + '"',
      content: wrap,
      buttons: [
        { label: 'Cancel', className: 'btn-ghost' },
        {
          label: 'Move',
          className: 'btn-primary',
          onClick: async function () {
            if (saveTimer || syncFromRichTimer || localDirty) await flushSave();
            var latest = store.getPage(page.id) || page;
            var newFolderId = sel.value || null;
            if (newFolderId) expandedFolders.add(newFolderId);
            await store.savePage(Object.assign({}, latest, { folderId: newFolderId }));
            renderBreadcrumbs(store.getPage(page.id));
            renderSidebar();
            toast('Page moved');
          },
        },
      ],
    });
  }

  // Export / Import helpers
  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 100);
  }

  function safeFilename(name) {
    return String(name || 'untitled')
      .replace(/[\x00-\x1f\\/:*?"<>|]/g, '-')
      .replace(/^\.+/, '')
      .trim() || 'untitled';
  }

  function exportCurrentPage() {
    var page = activePageId ? store.getPage(activePageId) : null;
    if (!page) return;
    flushRichSync();
    var blob = new Blob([els.editor.value], { type: 'text/markdown;charset=utf-8' });
    downloadBlob(blob, safeFilename(els.pageTitle.value || page.title) + '.md');
    toast('Downloaded .md file');
  }

  function exportAllAsZip() {
    flushRichSync();
    if (saveTimer) flushSave();
    var pages = store.getPages();
    var folders = store.getFolders();
    var entries = [];
    var usedPaths = new Set();

    pages.forEach(function (p) {
      var folderPath = getFolderPath(p.folderId).map(function (f) { return safeFilename(f.name); }).join('/');
      var base = safeFilename(p.title);
      var path = (folderPath ? folderPath + '/' : '') + base + '.md';
      var counter = 2;
      while (usedPaths.has(path.toLowerCase())) {
        path = (folderPath ? folderPath + '/' : '') + base + ' (' + counter++ + ').md';
      }
      usedPaths.add(path.toLowerCase());
      entries.push({ name: path, data: p.content || '' });
    });

    entries.push({
      name: '_compendium-meta.json',
      data: JSON.stringify({
        exportedAt: new Date().toISOString(),
        folders: folders,
        pages: pages,
      }, null, 2),
    });

    var zipBytes = ZIP.createZip(entries);
    var stamp = new Date().toISOString().slice(0, 10);
    downloadBlob(new Blob([zipBytes], { type: 'application/zip' }), 'compendium-backup-' + stamp + '.zip');
    toast('Exported ' + pages.length + ' page(s) to ZIP');
  }

  function openExportImportModal() {
    var st = store.getStorageStats();
    var box = document.createElement('div');
    box.style.display = 'grid';
    box.style.gap = '10px';
    box.innerHTML =
      '<button id="m-exp-zip" class="template-card"><strong>Export all as ZIP backup</strong><span>Downloads every folder &amp; Markdown page as a real .zip archive.</span></button>' +
      '<button id="m-imp-files" class="template-card"><strong>Import .md or .zip files</strong><span>Imports Markdown files or restores from a previous Compendium ZIP backup.</span></button>' +
      '<button id="m-compact" class="template-card"><strong>Compact deleted slots</strong><span>' +
        st.activePages + ' active · ' + st.tombstones + ' minimal tombstone(s) (' + st.recyclableSlots + ' ready to recycle; deleted slots auto-reuse after 24h so storage never compounds).</span></button>';
    showModal({
      title: 'Export / Import',
      content: box,
      buttons: [{ label: 'Close', className: 'btn-ghost' }],
    });
    box.querySelector('#m-exp-zip').onclick = function () { closeModal(); exportAllAsZip(); };
    box.querySelector('#m-imp-files').onclick = function () { closeModal(); els.importFileInput.click(); };
    box.querySelector('#m-compact').onclick = async function () {
      var res = await store.compactStorage();
      closeModal();
      if (res.compacted > 0) {
        toast('Compacted ' + res.compacted + ' tombstone(s), saved ' + res.reclaimedBytes + ' bytes');
      } else {
        toast('Already spotless · ' + res.stats.recyclableSlots + ' slot(s) ready to reuse');
      }
    };
  }

  async function handleImportFiles(fileList) {
    var files = Array.from(fileList || []);
    if (files.length === 0) return;
    var imported = 0;

    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      if (/\.zip$/i.test(file.name)) {
        try {
          var buf = await file.arrayBuffer();
          var entries = await ZIP.readZip(buf);
          var metaEntry = entries.find(function (e) {
            return e.name === '_compendium-meta.json' || e.name === '_sp-wiki-meta.json';
          });
          if (metaEntry) {
            var meta = JSON.parse(metaEntry.text);
            for (var fi = 0; fi < (meta.folders || []).length; fi++) {
              await store.saveFolder(meta.folders[fi]);
            }
            for (var pi = 0; pi < (meta.pages || []).length; pi++) {
              await store.savePage(meta.pages[pi], { skipIndex: true });
              imported++;
            }
            await store.persistIndex();
          } else {
            for (var ei = 0; ei < entries.length; ei++) {
              var ent = entries[ei];
              if (!/\.(md|markdown|txt)$/i.test(ent.name)) continue;
              var baseName = ent.name.split('/').pop().replace(/\.(md|markdown|txt)$/i, '');
              await store.savePage({ title: baseName, content: ent.text, tags: MD.extractTags(ent.text) }, { skipIndex: true });
              imported++;
            }
            await store.persistIndex();
          }
        } catch (err) {
          toast('ZIP import failed: ' + err.message, 4000);
        }
      } else if (/\.(md|markdown|txt)$/i.test(file.name)) {
        var text = await file.text();
        var title = file.name.replace(/\.(md|markdown|txt)$/i, '');
        await store.savePage({ title: title, content: text, tags: MD.extractTags(text) });
        imported++;
      }
    }

    els.importFileInput.value = '';
    if (imported > 0) {
      activeTagFilter = null;
      searchQuery = '';
      els.searchInput.value = '';
      els.btnClearSearch.classList.add('hidden');
      toast('Imported ' + imported + ' page(s)');
      renderSidebar();
      if (!activePageId && store.getPages().length > 0) openPage(store.getPages()[0].id);
    }
  }

  // Remote Sync Handler
  async function handleRemoteDataChange() {
    var result = await store.loadAll();
    if (activePageId) {
      var remotePage = store.getPage(activePageId);
      if (!remotePage) {
        // Deleted remotely
        activePageId = null;
        els.emptyState.classList.remove('hidden');
        els.pageView.classList.add('hidden');
        toast('Active page was deleted on another device');
      } else if (localDirty && (remotePage.updatedAt || 0) > lastKnownRemoteUpdatedAt && remotePage.content !== els.editor.value) {
        pendingRemoteConflictPage = remotePage;
        els.conflictBanner.classList.remove('hidden');
      } else if (!localDirty && (remotePage.updatedAt || 0) > lastKnownRemoteUpdatedAt) {
        lastKnownRemoteUpdatedAt = remotePage.updatedAt || 0;
        els.pageTitle.value = remotePage.title;
        els.editor.value = remotePage.content || '';
        els.btnPinPage.classList.toggle('active', !!remotePage.pinned);
        renderBreadcrumbs(remotePage);
        renderPageTags(remotePage);
        renderPreview();
      }
    }
    renderSidebar();
  }

  // Wire Events
  function bindEvents() {
    els.btnToggleSidebar.onclick = function () {
      setSidebarOpen(els.app.classList.contains('sidebar-collapsed'));
    };
    if (els.btnHome) {
      var goHome = function () {
        if (isNarrow()) {
          dismissKeyboard();
          setSidebarOpen(false);
        }
        openPage(null);
      };
      els.btnHome.onclick = goHome;
      els.btnHome.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          goHome();
        }
      });
    }
    els.sidebarBackdrop.onclick = function () { setSidebarOpen(false); };
    els.btnTheme.onclick = toggleTheme;
    if (els.btnHideKb) {
      els.btnHideKb.onclick = dismissKeyboard;
    }
    els.btnExport.onclick = openExportImportModal;
    els.btnExportPage.onclick = exportCurrentPage;
    els.btnTemplates.onclick = openTemplatesModal;
    els.btnEmptyTemplate.onclick = openTemplatesModal;
    els.btnNewPage.onclick = function () { createPage(); };
    els.btnEmptyNewPage.onclick = function () { createPage(); };

    els.btnSync.onclick = async function () {
      if (adapter.hasTriggerSync) {
        els.saveStatus.textContent = 'Syncing…';
        try {
          await adapter.triggerSync();
          await handleRemoteDataChange();
          toast('Sync triggered');
        } catch (err) {
          toast('Sync failed: ' + err.message, 3500);
        } finally {
          els.saveStatus.textContent = localDirty ? 'Unsaved' : 'Saved';
        }
      } else {
        await handleRemoteDataChange();
        toast('View refreshed · SP auto-syncs changes', 2600);
      }
    };

    els.btnNewFolder.onclick = function () {
      promptText('New Folder', 'Folder name', '', async function (name) {
        var f = await store.saveFolder({ name: name, parentId: null });
        expandedFolders.add(f.id);
        renderSidebar();
      });
    };

    els.searchInput.addEventListener('input', function () {
      searchQuery = els.searchInput.value;
      els.btnClearSearch.classList.toggle('hidden', !searchQuery);
      renderSidebar();
    });
    els.btnClearSearch.onclick = function () {
      searchQuery = '';
      els.searchInput.value = '';
      els.btnClearSearch.classList.add('hidden');
      renderSidebar();
    };

    // Root drop zone (move items out of folders)
    els.rootDropzone.addEventListener('dragover', function (e) {
      if (dragPayload) e.preventDefault();
    });
    els.rootDropzone.addEventListener('drop', async function (e) {
      if (!dragPayload) return;
      e.preventDefault();
      if (dragPayload.type === 'page') {
        var p = store.getPage(dragPayload.id);
        if (p && p.folderId) {
          await store.savePage(Object.assign({}, p, { folderId: null }));
          renderSidebar();
          if (activePageId === p.id) renderBreadcrumbs(store.getPage(p.id));
        }
      } else if (dragPayload.type === 'folder') {
        var f = store.getFolder(dragPayload.id);
        if (f && f.parentId) {
          await store.saveFolder(Object.assign({}, f, { parentId: null }));
          renderSidebar();
        }
      }
      dragPayload = null;
    });

    // Rich mode: unified continuous contenteditable typing, Tab table nav & semantic clean paste
    function sanitizePastedHtml(rawHtml) {
      var doc = new DOMParser().parseFromString(rawHtml, 'text/html');
      var ALLOW = {
        STRONG: 1, B: 1, EM: 1, I: 1, DEL: 1, S: 1, CODE: 1, A: 1,
        P: 1, BR: 1, UL: 1, OL: 1, LI: 1, H1: 1, H2: 1, H3: 1, H4: 1, BLOCKQUOTE: 1,
      };
      function clean(node) {
        if (node.nodeType === 3) return document.createTextNode(node.nodeValue || '');
        if (node.nodeType !== 1) return document.createDocumentFragment();
        var tag = node.tagName.toUpperCase();
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'META' || tag === 'LINK') {
          return document.createDocumentFragment();
        }
        var target = ALLOW[tag] ? document.createElement(tag.toLowerCase()) : document.createDocumentFragment();
        if (tag === 'A') {
          var safe = MD.sanitizeUrl(node.getAttribute('href'), false);
          if (safe) {
            target.setAttribute('href', safe);
            if (/^https?:/i.test(safe)) {
              target.setAttribute('target', '_blank');
              target.setAttribute('rel', 'noopener noreferrer');
            }
          }
        }
        Array.from(node.childNodes).forEach(function (ch) {
          target.appendChild(clean(ch));
        });
        return target;
      }
      var holder = document.createElement('div');
      Array.from(doc.body.childNodes).forEach(function (ch) {
        holder.appendChild(clean(ch));
      });
      return holder.innerHTML;
    }

    // Track the most recently clicked/focused table cell so − Row / − Col remove the right one
    els.preview.addEventListener('pointerdown', function (e) {
      var cell = e.target && e.target.closest ? e.target.closest('td,th') : null;
      if (cell && els.preview.contains(cell)) activeTableCell = cell;
    });
    // Clicking empty space below/beside a table in Rich mode exits the table cleanly!
    els.preview.addEventListener('click', function (e) {
      if (activeViewMode !== 'rich') return;
      if (e.target === els.preview) {
        var last = els.preview.lastElementChild;
        if (!last || last.tagName !== 'P') {
          last = document.createElement('p');
          last.appendChild(document.createElement('br'));
          els.preview.appendChild(last);
        }
        var r = document.createRange();
        r.selectNodeContents(last);
        r.collapse(true);
        var s = window.getSelection();
        if (s) {
          s.removeAllRanges();
          s.addRange(r);
        }
        activeTableCell = null;
      }
    });

    // Delegate checkbox changes on #preview so BOTH existing AND newly inserted checkboxes work in Rich mode
    els.preview.addEventListener('change', function (e) {
      var cb = e.target;
      if (!cb || !cb.classList || !cb.classList.contains('md-checkbox')) return;
      if (cb.parentElement) cb.parentElement.classList.toggle('checked', cb.checked);
      var idx = Number(cb.getAttribute('data-checkbox-index'));
      toggleMarkdownCheckbox(idx, cb.checked);
    });

    els.preview.addEventListener('input', function () {
      if (activeViewMode !== 'rich') return;
      // Mark dirty IMMEDIATELY so remote sync cannot overwrite in-flight typing during debounce
      localDirty = true;
      els.saveStatus.textContent = 'Saving…';
      clearTimeout(syncFromRichTimer);
      syncFromRichTimer = setTimeout(syncRichToMarkdown, 250);
    });
    els.preview.addEventListener('keydown', function (e) {
      if (activeViewMode !== 'rich') return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        flushSave();
        toast('Saved');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        insertMarkdown('bold');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        insertMarkdown('italic');
        return;
      }
      if (e.key === 'ArrowDown') {
        var selD = window.getSelection();
        if (selD && selD.anchorNode) {
          var cD = selD.anchorNode.nodeType === 1
            ? selD.anchorNode.closest('td,th')
            : (selD.anchorNode.parentElement && selD.anchorNode.parentElement.closest('td,th'));
          if (cD) {
            var tblD = cD.closest('table');
            var trD = cD.parentElement;
            if (tblD && trD && trD.rowIndex === tblD.rows.length - 1) {
              var wrapD = tblD.closest('.table-wrap');
              if (wrapD) {
                e.preventDefault();
                var nextP = wrapD.nextElementSibling;
                if (!nextP || nextP.tagName !== 'P') {
                  nextP = document.createElement('p');
                  nextP.appendChild(document.createElement('br'));
                  wrapD.after(nextP);
                }
                var rngD = document.createRange();
                rngD.selectNodeContents(nextP);
                rngD.collapse(true);
                selD.removeAllRanges();
                selD.addRange(rngD);
                activeTableCell = null;
                return;
              }
            }
          }
        }
      }
      if (e.key !== 'Tab') return;
      var sel = window.getSelection();
      if (!sel || !sel.anchorNode) return;
      var cell = sel.anchorNode.nodeType === 1
        ? sel.anchorNode.closest('td,th')
        : (sel.anchorNode.parentElement && sel.anchorNode.parentElement.closest('td,th'));
      if (!cell) return;
      e.preventDefault();
      var tbl = cell.closest('table');
      if (!tbl) return;
      var allCells = Array.from(tbl.querySelectorAll('th,td'));
      var idx = allCells.indexOf(cell);
      var nextIdx = e.shiftKey ? idx - 1 : idx + 1;
      if (nextIdx >= allCells.length) {
        var cols = (tbl.rows[0] && tbl.rows[0].cells.length) || 1;
        var tr = tbl.insertRow(-1);
        for (var c = 0; c < cols; c++) tr.insertCell(-1);
        allCells = Array.from(tbl.querySelectorAll('th,td'));
        syncRichToMarkdown();
      }
      var target = allCells[Math.max(0, Math.min(allCells.length - 1, nextIdx))];
      if (target) {
        var range = document.createRange();
        range.selectNodeContents(target);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    });
    els.preview.addEventListener('paste', function (e) {
      if (activeViewMode !== 'rich') return;
      e.preventDefault();
      var cd = e.clipboardData || window.clipboardData;
      var html = cd.getData('text/html');
      if (html) {
        var cleanHtml = sanitizePastedHtml(html);
        document.execCommand('insertHTML', false, cleanHtml);
      } else {
        document.execCommand('insertText', false, cd.getData('text/plain'));
      }
      syncRichToMarkdown();
    });

    els.pageTitle.addEventListener('input', scheduleSave);
    els.editor.addEventListener('input', function () {
      scheduleSave();
      renderPreview();
      handleAutocomplete();
    });
    els.editor.addEventListener('keydown', function (e) {
      if (autocompleteState) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          autocompleteState.activeIdx = (autocompleteState.activeIdx + 1) % autocompleteState.items.length;
          renderAutocomplete();
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          autocompleteState.activeIdx = (autocompleteState.activeIdx - 1 + autocompleteState.items.length) % autocompleteState.items.length;
          renderAutocomplete();
          return;
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault();
          applyAutocompleteItem(autocompleteState.activeIdx);
          return;
        }
        if (e.key === 'Escape') {
          closeAutocomplete();
          return;
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        insertMarkdown('bold');
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        insertMarkdown('italic');
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        flushSave();
        toast('Saved');
      }
    });

    els.btnPinPage.onclick = async function () {
      if (saveTimer || syncFromRichTimer || localDirty) await flushSave();
      var page = activePageId ? store.getPage(activePageId) : null;
      if (!page) return;
      var updated = await store.savePage(Object.assign({}, page, { pinned: !page.pinned }));
      els.btnPinPage.classList.toggle('active', !!updated.pinned);
      renderSidebar();
      toast(updated.pinned ? 'Pinned to top' : 'Unpinned');
    };

    els.btnMovePage.onclick = openMovePageModal;

    els.btnDeletePage.onclick = function () {
      var page = activePageId ? store.getPage(activePageId) : null;
      if (!page) return;
      showModal({
        title: 'Delete Page?',
        content: '<p style="margin:0;color:var(--text-muted)">Delete <strong>' + MD.escapeHtml(page.title) + '</strong>? A tombstone will be synced so it stays deleted on your other devices.</p>',
        buttons: [
          { label: 'Cancel', className: 'btn-ghost' },
          {
            label: 'Delete',
            className: 'btn-danger',
            onClick: async function () {
              // Cancel pending save timers so a stale autosave can NEVER resurrect a deleted page
              clearTimeout(saveTimer); saveTimer = null;
              clearTimeout(syncFromRichTimer); syncFromRichTimer = null;
              await store.deletePage(page.id);
              activePageId = null;
              localDirty = false;
              var remaining = store.getPages();
              if (remaining.length > 0) openPage(remaining[0].id);
              else openPage(null);
              toast('Page deleted');
            },
          },
        ],
      });
    };

    els.btnConflictKeep.onclick = function () {
      pendingRemoteConflictPage = null;
      els.conflictBanner.classList.add('hidden');
      flushSave();
      toast('Kept your draft and saved');
    };
    els.btnConflictLoad.onclick = function () {
      if (pendingRemoteConflictPage) {
        clearTimeout(saveTimer); saveTimer = null;
        clearTimeout(syncFromRichTimer); syncFromRichTimer = null;
        var rp = pendingRemoteConflictPage;
        pendingRemoteConflictPage = null;
        localDirty = false;
        lastKnownRemoteUpdatedAt = rp.updatedAt || 0;
        els.pageTitle.value = rp.title;
        els.editor.value = rp.content || '';
        els.conflictBanner.classList.add('hidden');
        renderPreview();
        renderBreadcrumbs(rp);
        renderPageTags(rp);
        toast('Loaded remote version');
      }
    };

    document.querySelectorAll('.tb-btn').forEach(function (b) {
      // Prevent toolbar buttons from stealing focus/selection from Rich editor in WebKit
      b.addEventListener('mousedown', function (e) { e.preventDefault(); });
      b.addEventListener('click', function () {
        insertMarkdown(b.getAttribute('data-md'));
      });
    });
    document.querySelectorAll('.mode-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        setViewMode(b.getAttribute('data-mode'));
      });
    });

    els.modalClose.onclick = closeModal;
    els.modalOverlay.addEventListener('click', function (e) {
      if (e.target === els.modalOverlay) closeModal();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !els.modalOverlay.classList.contains('hidden')) {
        closeModal();
      }
    });

    els.importFileInput.addEventListener('change', function (e) {
      handleImportFiles(e.target.files);
    });

    window.addEventListener('resize', function () {
      if (!isNarrow()) els.sidebarBackdrop.classList.add('hidden');
    });
    // Safe iOS WKWebView viewport handling: never fight scroll or lock app height shrunk.
    if (window.visualViewport) {
      var vpRaf = null;
      var syncViewport = function () {
        if (vpRaf) cancelAnimationFrame(vpRaf);
        vpRaf = requestAnimationFrame(function () {
          vpRaf = null;
          if (!isNarrow()) {
            els.app.style.height = '';
            return;
          }
          var vh = Math.round(window.visualViewport.height);
          var ih = window.innerHeight || vh;
          // Only shrink while software keyboard is genuinely open; always reset when closed.
          if (vh > 180 && vh < ih - 80) {
            els.app.style.height = vh + 'px';
          } else {
            els.app.style.height = '';
          }
        });
      };
      window.visualViewport.addEventListener('resize', syncViewport);
    }
    document.addEventListener('focusout', function () {
      if (!isNarrow()) return;
      setTimeout(function () {
        var ae = document.activeElement;
        var stillEditing = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable);
        if (!stillEditing) els.app.style.height = '';
      }, 150);
    });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (syncFromRichTimer || saveTimer) flushSave();
        if (isNarrow()) dismissKeyboard();
      } else {
        els.app.style.height = '';
        if (store) {
          handleRemoteDataChange().catch(function () {});
        }
      }
    });
    window.addEventListener('pageshow', function () {
      els.app.style.height = '';
    });
    window.addEventListener('beforeunload', function () {
      if (syncFromRichTimer || saveTimer) flushSave();
    });
  }

  async function waitForPluginAPI(timeoutMs) {
    var deadline = Date.now() + (timeoutMs || 6000);
    while (!window.PluginAPI || typeof window.PluginAPI.persistDataSynced !== 'function') {
      if (Date.now() > deadline) return null;
      await new Promise(function (r) { setTimeout(r, 50); });
    }
    return window.PluginAPI;
  }

  async function init() {
    try {
      applySavedTheme();
      bindEvents();

      if (isNarrow()) {
        setSidebarOpen(false);
      }
      setViewMode('rich');

      // Super Productivity injects window.PluginAPI asynchronously into iframes.
      // Wait for it before falling back to in-memory preview storage!
      els.syncModeLabel.textContent = 'Connecting…';
      var pluginApi = await waitForPluginAPI(6000);
      adapter = StoreMod.createPluginAdapter(pluginApi);
      store = StoreMod.createWikiStore(adapter);

      // Compatibility & mode badges
      if (adapter.isMock) {
        els.compatBanner.textContent = 'Preview mode: running outside Super Productivity (using temporary in-memory storage).';
        els.compatBanner.classList.remove('hidden');
        els.syncModeLabel.textContent = 'Preview';
      } else if (!adapter.hasListKeys) {
        els.compatBanner.classList.add('hidden');
        els.syncModeLabel.textContent = 'Synced';
      } else {
        els.compatBanner.classList.add('hidden');
        els.syncModeLabel.textContent = 'Synced';
      }

      await store.loadAll();
      store.subscribeRemoteChanges(handleRemoteDataChange);
      openPage(null);
    } catch (err) {
      if (els.compatBanner) {
        els.compatBanner.textContent = 'Compendium failed to load: ' + (err && err.message ? err.message : String(err));
        els.compatBanner.classList.remove('hidden');
      }
      if (els.syncModeLabel) els.syncModeLabel.textContent = 'Error';
    }
  }

  init();
})();
