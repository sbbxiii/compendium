/* SP Wiki — Hybrid Synced Storage Engine (works on SP v18.9.1 AND v21.0.0+) */
(function (root) {
  'use strict';

  var INDEX_KEY = 'index';
  var FOLDER_PREFIX = 'folder:';
  var PAGE_PREFIX = 'page:';
  var RECYCLE_AFTER_MS = 24 * 60 * 60 * 1000; // 24h multi-device sync safety window before reusing a deleted slot

  function isSafeId(id) {
    if (typeof id !== 'string' || !id || id.length > 128) return false;
    if (id === '__proto__' || id === 'constructor' || id === 'prototype') return false;
    if (id.indexOf(':') !== -1 || id.indexOf('\0') !== -1) return false;
    return true;
  }

  function minimalTombstone(id, ts) {
    return {
      id: id,
      deleted: true,
      deletedAt: ts,
      updatedAt: ts,
    };
  }

  function findRecyclableSlot(map, now, minAgeMs) {
    var cutoff = now - (minAgeMs !== undefined ? minAgeMs : RECYCLE_AFTER_MS);
    var oldestId = null;
    var oldestTs = Infinity;
    Object.keys(map).forEach(function (id) {
      var rec = map[id];
      if (!rec || !rec.deleted) return;
      var ts = rec.deletedAt || rec.updatedAt || 0;
      if (ts <= cutoff && ts < oldestTs) {
        oldestTs = ts;
        oldestId = id;
      }
    });
    return oldestId;
  }

  function genId(prefix) {
    var rand = Math.random().toString(36).slice(2, 10);
    return (prefix ? prefix + '_' : '') + Date.now().toString(36) + '_' + rand;
  }

  function createMemoryAdapter() {
    var map = Object.create(null);
    var listeners = [];
    return {
      isMock: true,
      hasListKeys: true,
      hasTriggerSync: false,
      async persistDataSynced(str, key) {
        map[key || ''] = String(str);
      },
      async loadSyncedData(key) {
        var k = key || '';
        return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null;
      },
      async listSyncedDataKeys(prefix) {
        var keys = Object.keys(map).filter(function (k) { return k.length > 0; });
        if (prefix) keys = keys.filter(function (k) { return k.startsWith(prefix); });
        return keys.sort();
      },
      async triggerSync() {
        return;
      },
      registerChangedHook(cb) {
        listeners.push(cb);
      },
      _emitChange() {
        listeners.forEach(function (cb) { cb(); });
      },
    };
  }

  function createPluginAdapter(pluginApi) {
    if (!pluginApi || typeof pluginApi.persistDataSynced !== 'function') {
      return createMemoryAdapter();
    }
    return {
      isMock: false,
      hasListKeys: typeof pluginApi.listSyncedDataKeys === 'function',
      hasTriggerSync: typeof pluginApi.triggerSync === 'function',
      persistDataSynced: function (str, key) {
        return pluginApi.persistDataSynced(str, key);
      },
      loadSyncedData: function (key) {
        return pluginApi.loadSyncedData(key);
      },
      listSyncedDataKeys: function (prefix) {
        return typeof pluginApi.listSyncedDataKeys === 'function'
          ? pluginApi.listSyncedDataKeys(prefix)
          : Promise.resolve([]);
      },
      triggerSync: function () {
        return typeof pluginApi.triggerSync === 'function'
          ? pluginApi.triggerSync()
          : Promise.resolve();
      },
      registerChangedHook: function (cb) {
        if (typeof pluginApi.registerHook === 'function') {
          var hookName = (pluginApi.Hooks && pluginApi.Hooks.PERSISTED_DATA_CHANGED) || 'persistedDataChanged';
          pluginApi.registerHook(hookName, cb);
        }
      },
    };
  }

  function safeParse(str) {
    if (!str) return null;
    try {
      return JSON.parse(str);
    } catch (_) {
      return null;
    }
  }

  function latestTimestamp(rec) {
    if (!rec) return 0;
    return Math.max(rec.updatedAt || 0, rec.deletedAt || 0);
  }

  function pickWinner(existing, incoming) {
    if (!existing) return incoming;
    if (!incoming) return existing;
    return latestTimestamp(incoming) >= latestTimestamp(existing) ? incoming : existing;
  }

  function createWikiStore(adapter) {
    adapter = adapter || createMemoryAdapter();

    var state = {
      folders: Object.create(null), // id -> folder record
      pages: Object.create(null),   // id -> page record (with content)
    };

    var writeChain = Promise.resolve();
    var onRemoteChange = null;
    var suppressHookCount = 0;
    var pendingRemoteNotify = false;

    function enqueueWrite(fn) {
      writeChain = writeChain.then(fn, fn);
      return writeChain;
    }

    function buildIndexPayload() {
      var folders = {};
      var pages = {};
      Object.keys(state.folders).forEach(function (id) {
        var f = state.folders[id];
        if (f.deleted) {
          folders[id] = minimalTombstone(id, f.deletedAt || f.updatedAt || 0);
        } else {
          folders[id] = {
            id: f.id,
            name: f.name,
            parentId: f.parentId || null,
            order: f.order || 0,
            updatedAt: f.updatedAt || 0,
            deleted: false,
            deletedAt: 0,
          };
        }
      });
      Object.keys(state.pages).forEach(function (id) {
        var p = state.pages[id];
        if (p.deleted) {
          pages[id] = minimalTombstone(id, p.deletedAt || p.updatedAt || 0);
        } else {
          pages[id] = {
            id: p.id,
            title: p.title,
            folderId: p.folderId || null,
            order: p.order || 0,
            pinned: !!p.pinned,
            tags: Array.isArray(p.tags) ? p.tags : [],
            updatedAt: p.updatedAt || 0,
            deleted: false,
            deletedAt: 0,
          };
        }
      });
      return {
        version: 1,
        updatedAt: Date.now(),
        folders: folders,
        pages: pages,
      };
    }

    async function persistKey(key, obj) {
      suppressHookCount++;
      try {
        await adapter.persistDataSynced(JSON.stringify(obj), key);
      } finally {
        setTimeout(function () {
          if (suppressHookCount > 0) suppressHookCount--;
          if (suppressHookCount === 0 && pendingRemoteNotify) {
            pendingRemoteNotify = false;
            if (typeof onRemoteChange === 'function') onRemoteChange();
          }
        }, 0);
      }
    }

    function mergeIndexPayloads(localPayload, remotePayload) {
      if (!remotePayload || typeof remotePayload !== 'object') return localPayload;
      var mergedFolders = Object.assign({}, localPayload.folders || {});
      var mergedPages = Object.assign({}, localPayload.pages || {});

      var rFolders = remotePayload.folders && typeof remotePayload.folders === 'object' ? remotePayload.folders : {};
      Object.keys(rFolders).forEach(function (id) {
        if (!isSafeId(id)) return;
        var r = rFolders[id];
        if (!r || typeof r !== 'object') return;
        mergedFolders[id] = pickWinner(mergedFolders[id], r);
      });

      var rPages = remotePayload.pages && typeof remotePayload.pages === 'object' ? remotePayload.pages : {};
      Object.keys(rPages).forEach(function (id) {
        if (!isSafeId(id)) return;
        var r = rPages[id];
        if (!r || typeof r !== 'object') return;
        mergedPages[id] = pickWinner(mergedPages[id], r);
      });

      return {
        version: 1,
        updatedAt: Math.max(Date.now(), remotePayload.updatedAt || 0),
        folders: mergedFolders,
        pages: mergedPages,
      };
    }

    async function persistIndex() {
      // Read-merge-write the index so a second device never wipes another device's page/folder IDs via LWW.
      var localPayload = buildIndexPayload();
      var remoteRaw = null;
      try {
        remoteRaw = await adapter.loadSyncedData(INDEX_KEY);
      } catch (_) {}
      var remotePayload = safeParse(remoteRaw);
      var merged = mergeIndexPayloads(localPayload, remotePayload);
      await persistKey(INDEX_KEY, merged);
    }

    async function loadAll(options) {
      options = options || {};
      var changedPageIds = [];

      // 1. Read lightweight index (essential for SP v18.9.1 and fast startup)
      var rawIndex = await adapter.loadSyncedData(INDEX_KEY);
      var idx = safeParse(rawIndex) || { folders: {}, pages: {} };
      var folderIds = new Set(Object.keys(idx.folders || {}));
      var pageIds = new Set(Object.keys(idx.pages || {}));

      // Also keep already-known local IDs in case an index write hasn't propagated yet
      Object.keys(state.folders).forEach(function (id) { folderIds.add(id); });
      Object.keys(state.pages).forEach(function (id) { pageIds.add(id); });

      // 2. If host supports listSyncedDataKeys (SP v21+), reconcile ANY unknown keys
      if (adapter.hasListKeys) {
        try {
          var fKeys = await adapter.listSyncedDataKeys(FOLDER_PREFIX);
          fKeys.forEach(function (k) { folderIds.add(k.slice(FOLDER_PREFIX.length)); });
          var pKeys = await adapter.listSyncedDataKeys(PAGE_PREFIX);
          pKeys.forEach(function (k) { pageIds.add(k.slice(PAGE_PREFIX.length)); });
        } catch (_) {
          // Graceful fallback to index-only discovery
        }
      }

      // 3. Load each folder record independently and merge via LWW timestamp (respect index tombstones too!)
      var fArr = Array.from(folderIds);
      for (var i = 0; i < fArr.length; i++) {
        var fid = fArr[i];
        var rawF = await adapter.loadSyncedData(FOLDER_PREFIX + fid);
        var idxF = idx.folders && idx.folders[fid] ? idx.folders[fid] : null;
        var recF = pickWinner(safeParse(rawF), idxF && idxF.deleted ? idxF : null) || idxF;
        if (recF && isSafeId(recF.id) && isSafeId(fid)) {
          state.folders[fid] = pickWinner(state.folders[fid], recF);
        }
      }

      // 4. Load each page record independently and merge via LWW timestamp (respect index tombstones too!)
      var pArr = Array.from(pageIds);
      for (var j = 0; j < pArr.length; j++) {
        var pid = pArr[j];
        var rawP = await adapter.loadSyncedData(PAGE_PREFIX + pid);
        var idxP = idx.pages && idx.pages[pid] ? idx.pages[pid] : null;
        var recP = safeParse(rawP);
        if (idxP && idxP.deleted) {
          recP = pickWinner(recP, idxP);
        } else if (!recP && idxP) {
          recP = Object.assign({ content: '' }, idxP);
        }
        if (recP && isSafeId(recP.id) && isSafeId(pid)) {
          var prev = state.pages[pid];
          var winner = pickWinner(prev, recP);
          if (!prev || latestTimestamp(winner) > latestTimestamp(prev) || winner.content !== prev.content || winner.title !== prev.title || !!winner.deleted !== !!prev.deleted) {
            changedPageIds.push(pid);
          }
          state.pages[pid] = winner;
        }
      }

      // 5. Self-heal remote index if any active local/reconciled item is missing from it
      //    (protects SP v18.9.1 devices from LWW index overwrites between laptop & phone).
      var indexFolders = idx.folders && typeof idx.folders === 'object' ? idx.folders : {};
      var indexPages = idx.pages && typeof idx.pages === 'object' ? idx.pages : {};
      var needsIndexHeal = false;
      Object.keys(state.folders).forEach(function (id) {
        var f = state.folders[id];
        if (f && !f.deleted && !Object.prototype.hasOwnProperty.call(indexFolders, id)) {
          needsIndexHeal = true;
        }
      });
      Object.keys(state.pages).forEach(function (id) {
        var p = state.pages[id];
        if (p && !p.deleted && !Object.prototype.hasOwnProperty.call(indexPages, id)) {
          needsIndexHeal = true;
        }
      });
      if (needsIndexHeal && !options.skipHeal) {
        try {
          await enqueueWrite(persistIndex);
        } catch (_) {}
      }

      return {
        folders: getFolders(),
        pages: getPages(),
        changedPageIds: changedPageIds,
        rawRemotePages: state.pages,
      };
    }

    function getFolders() {
      return Object.keys(state.folders)
        .map(function (id) { return state.folders[id]; })
        .filter(function (f) { return f && !f.deleted; })
        .sort(function (a, b) {
          if ((a.order || 0) !== (b.order || 0)) return (a.order || 0) - (b.order || 0);
          return String(a.name || '').localeCompare(String(b.name || ''));
        });
    }

    function getPages() {
      return Object.keys(state.pages)
        .map(function (id) { return state.pages[id]; })
        .filter(function (p) { return p && !p.deleted; })
        .sort(function (a, b) {
          if ((a.order || 0) !== (b.order || 0)) return (a.order || 0) - (b.order || 0);
          return String(a.title || '').localeCompare(String(b.title || ''));
        });
    }

    function getPage(id) {
      var p = state.pages[id];
      return p && !p.deleted ? p : null;
    }

    function getFolder(id) {
      var f = state.folders[id];
      return f && !f.deleted ? f : null;
    }

    async function saveFolder(folder, options) {
      options = options || {};
      var now = Date.now();
      var id = isSafeId(folder.id) ? folder.id : (findRecyclableSlot(state.folders, now, options.recycleAgeMs) || genId('f'));
      var prev = state.folders[id];
      var existing = prev && !prev.deleted ? prev : {};
      var rec = {
        id: id,
        name: String(folder.name || 'New Folder').trim() || 'New Folder',
        parentId: folder.parentId || null,
        order: typeof folder.order === 'number' ? folder.order : (existing.order || now),
        updatedAt: now,
        deleted: false,
        deletedAt: 0,
      };
      state.folders[id] = rec;
      try {
        await enqueueWrite(async function () {
          await persistKey(FOLDER_PREFIX + id, rec);
          await persistIndex();
        });
      } catch (err) {
        if (prev) state.folders[id] = prev;
        else delete state.folders[id];
        throw err;
      }
      return rec;
    }

    async function deleteFolder(id) {
      var existing = state.folders[id];
      if (!existing) return;
      var now = Date.now();
      var rec = minimalTombstone(id, now);
      state.folders[id] = rec;

      // Move direct child folders & pages to parent so nothing is orphaned
      var parentId = existing.parentId || null;
      var prevFolders = {};
      var prevPages = {};
      prevFolders[id] = existing;
      var updatedFolders = [];
      var updatedPages = [];

      Object.keys(state.folders).forEach(function (fid) {
        var f = state.folders[fid];
        if (!f.deleted && f.parentId === id) {
          prevFolders[fid] = f;
          var movedF = Object.assign({}, f, { parentId: parentId, updatedAt: now });
          state.folders[fid] = movedF;
          updatedFolders.push(movedF);
        }
      });
      Object.keys(state.pages).forEach(function (pid) {
        var p = state.pages[pid];
        if (!p.deleted && p.folderId === id) {
          prevPages[pid] = p;
          var movedP = Object.assign({}, p, { folderId: parentId, updatedAt: now });
          state.pages[pid] = movedP;
          updatedPages.push(movedP);
        }
      });

      try {
        await enqueueWrite(async function () {
          await persistKey(FOLDER_PREFIX + id, rec);
          for (var i = 0; i < updatedFolders.length; i++) {
            await persistKey(FOLDER_PREFIX + updatedFolders[i].id, updatedFolders[i]);
          }
          for (var j = 0; j < updatedPages.length; j++) {
            await persistKey(PAGE_PREFIX + updatedPages[j].id, updatedPages[j]);
          }
          await persistIndex();
        });
      } catch (err) {
        Object.keys(prevFolders).forEach(function (fid) { state.folders[fid] = prevFolders[fid]; });
        Object.keys(prevPages).forEach(function (pid) { state.pages[pid] = prevPages[pid]; });
        throw err;
      }
    }

    async function savePage(page, options) {
      options = options || {};
      var now = typeof page.updatedAt === 'number' && options.preserveTimestamp ? page.updatedAt : Date.now();
      var id = isSafeId(page.id) ? page.id : (findRecyclableSlot(state.pages, now, options.recycleAgeMs) || genId('p'));
      var prev = state.pages[id];
      var existing = prev && !prev.deleted ? prev : {};
      var rec = {
        id: id,
        title: String(page.title !== undefined ? page.title : (existing.title || 'Untitled')).trim() || 'Untitled',
        content: page.content !== undefined ? String(page.content) : (existing.content || ''),
        folderId: page.folderId !== undefined ? (page.folderId || null) : (existing.folderId || null),
        order: typeof page.order === 'number' ? page.order : (typeof existing.order === 'number' ? existing.order : now),
        pinned: page.pinned !== undefined ? !!page.pinned : !!existing.pinned,
        tags: Array.isArray(page.tags) ? page.tags : (Array.isArray(existing.tags) ? existing.tags : []),
        updatedAt: now,
        deleted: false,
        deletedAt: 0,
      };
      state.pages[id] = rec;

      try {
        await enqueueWrite(async function () {
          await persistKey(PAGE_PREFIX + id, rec);
          if (!options.skipIndex) {
            await persistIndex();
          }
        });
      } catch (err) {
        if (prev) state.pages[id] = prev;
        else delete state.pages[id];
        throw err;
      }
      return rec;
    }

    async function deletePage(id) {
      var existing = state.pages[id];
      if (!existing) return;
      var now = Date.now();
      var rec = minimalTombstone(id, now);
      state.pages[id] = rec;
      try {
        await enqueueWrite(async function () {
          await persistKey(PAGE_PREFIX + id, rec);
          await persistIndex();
        });
      } catch (err) {
        state.pages[id] = existing;
        throw err;
      }
    }

    function subscribeRemoteChanges(cb) {
      onRemoteChange = cb;
      adapter.registerChangedHook(function () {
        if (suppressHookCount > 0) {
          // Don't drop a real remote change that arrived mid-write — replay it right after write settles!
          pendingRemoteNotify = true;
          return;
        }
        if (typeof onRemoteChange === 'function') {
          onRemoteChange();
        }
      });
    }

    function getStorageStats() {
      var now = Date.now();
      var cutoff = now - RECYCLE_AFTER_MS;
      var activeFolders = 0, activePages = 0, tombstones = 0, recyclable = 0;
      Object.keys(state.folders).forEach(function (id) {
        var f = state.folders[id];
        if (!f) return;
        if (f.deleted) {
          tombstones++;
          if ((f.deletedAt || f.updatedAt || 0) <= cutoff) recyclable++;
        } else activeFolders++;
      });
      Object.keys(state.pages).forEach(function (id) {
        var p = state.pages[id];
        if (!p) return;
        if (p.deleted) {
          tombstones++;
          if ((p.deletedAt || p.updatedAt || 0) <= cutoff) recyclable++;
        } else activePages++;
      });
      return {
        activePages: activePages,
        activeFolders: activeFolders,
        tombstones: tombstones,
        recyclableSlots: recyclable,
      };
    }

    async function compactStorage() {
      var reclaimedBytes = 0;
      var compacted = 0;
      var updates = [];
      Object.keys(state.folders).forEach(function (id) {
        var f = state.folders[id];
        if (f && f.deleted) {
          var slim = minimalTombstone(id, f.deletedAt || f.updatedAt || 0);
          var before = JSON.stringify(f).length;
          var after = JSON.stringify(slim).length;
          if (before > after) {
            state.folders[id] = slim;
            updates.push([FOLDER_PREFIX + id, slim]);
            reclaimedBytes += (before - after);
            compacted++;
          }
        }
      });
      Object.keys(state.pages).forEach(function (id) {
        var p = state.pages[id];
        if (p && p.deleted) {
          var slim = minimalTombstone(id, p.deletedAt || p.updatedAt || 0);
          var before = JSON.stringify(p).length;
          var after = JSON.stringify(slim).length;
          if (before > after) {
            state.pages[id] = slim;
            updates.push([PAGE_PREFIX + id, slim]);
            reclaimedBytes += (before - after);
            compacted++;
          }
        }
      });
      if (updates.length > 0) {
        await enqueueWrite(async function () {
          for (var i = 0; i < updates.length; i++) {
            await persistKey(updates[i][0], updates[i][1]);
          }
          await persistIndex();
        });
      }
      return { reclaimedBytes: reclaimedBytes, compacted: compacted, stats: getStorageStats() };
    }

    return {
      adapter: adapter,
      genId: genId,
      loadAll: loadAll,
      getFolders: getFolders,
      getPages: getPages,
      getPage: getPage,
      getFolder: getFolder,
      saveFolder: saveFolder,
      deleteFolder: deleteFolder,
      savePage: savePage,
      deletePage: deletePage,
      getStorageStats: getStorageStats,
      compactStorage: compactStorage,
      persistIndex: function () { return enqueueWrite(persistIndex); },
      subscribeRemoteChanges: subscribeRemoteChanges,
      _state: state,
    };
  }

  var api = {
    INDEX_KEY: INDEX_KEY,
    FOLDER_PREFIX: FOLDER_PREFIX,
    PAGE_PREFIX: PAGE_PREFIX,
    genId: genId,
    createMemoryAdapter: createMemoryAdapter,
    createPluginAdapter: createPluginAdapter,
    createWikiStore: createWikiStore,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.SPWikiStore = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
