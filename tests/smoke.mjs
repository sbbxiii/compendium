#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MD = require('../src/markdown.js');
const ZIP = require('../src/zip.js');
const Store = require('../src/store.js');

async function run() {
  // 1. Markdown + Sanitizer tests
  const mdInput = [
    '# Hello World',
    '',
    'Read [[Architecture]] and [[API Guide|the API]] #docs #sync',
    '',
    '> [!TIP] Pro tip',
    '> Keep notes tidy.',
    '',
    '- [ ] Task one',
    '- [x] Task two',
    '',
    '| Key | Value |',
    '| --- | ---: |',
    '| A | 10 |',
    '',
    '[Bad](javascript:alert(1)) and <script>alert(2)</script>',
  ].join('\n');

  const html = MD.renderMarkdown(mdInput, {
    resolveWikiLink: (t) => ({ exists: t === 'Architecture' }),
  });

  // Regression: nested lists & escaped pipes & global checkbox indices inside callouts
  const nestedMd = '- Parent\n  - Child\n    - Grandchild\n\n> [!NOTE] Box\n> - [ ] Inside callout\n\n- [ ] Outside callout';
  const nestedHtml = MD.renderMarkdown(nestedMd);
  assert.ok(nestedHtml.includes('<ul class="md-list"><li>Parent<ul class="md-list"><li>Child'), 'nested list rendered');
  assert.ok(nestedHtml.includes('data-checkbox-index="0"') && nestedHtml.includes('data-checkbox-index="1"'), 'global checkbox indices across callout');
  const pipeTable = MD.renderMarkdown('| Expr | Desc |\n| --- | --- |\n| a \\| b | ok |');
  assert.ok(pipeTable.includes('>a | b</td>') && pipeTable.includes('>ok</td>'), 'escaped pipe preserved in table cell');
  const genTable = MD.buildMarkdownTable(3, 4, true);
  assert.ok(genTable.includes('| Column 1 | Column 2 | Column 3 | Column 4 |'), 'dynamic table generator');
  const blankTable = MD.buildMarkdownTable(3, 2, false);
  // Exact row count: 1 header + 1 separator + 2 body = 4 lines (3 visual rows!)
  assert.equal(blankTable.trim().split('\n').length, 4, 'blank-header 3x2 table has exactly 3 visual rows');
  const oneColTable = MD.renderMarkdown(MD.buildMarkdownTable(3, 1, true));
  assert.ok(oneColTable.includes('<table>') && oneColTable.includes('>Column 1</th>'), '1-column table renders cleanly');

  assert.ok(html.includes('<h1>Hello World</h1>'), 'heading rendered');
  assert.ok(html.includes('class="wiki-link" data-wiki-target="Architecture"'), 'existing wiki link');
  assert.ok(html.includes('class="wiki-link wiki-link-missing" data-wiki-target="API Guide"'), 'missing wiki link');
  assert.ok(html.includes('>the API</a>'), 'wiki link alias');
  assert.ok(html.includes('callout callout-tip'), 'callout rendered');
  assert.ok(html.includes('data-checkbox-index="0"'), 'checkbox 0');
  assert.ok(html.includes('data-checkbox-index="1" checked'), 'checkbox 1 checked');
  assert.ok(html.includes('<table>'), 'table rendered');
  assert.ok(!html.includes('<script>'), 'script tag escaped');
  assert.ok(!html.includes('javascript:'), 'javascript URL blocked');

  const links = MD.extractWikiLinks(mdInput);
  assert.deepEqual(links, ['Architecture', 'API Guide']);

  const tags = MD.extractTags(mdInput);
  assert.deepEqual(tags, ['docs', 'sync']);

  // 2. ZIP round-trip test (+ skip macOS __MACOSX/._ junk & reject truncated ZIP cleanly)
  const zipBytes = ZIP.createZip([
    { name: 'Notes/Hello.md', data: '# Hello\n\nUnicode: árvíztűrő tükörfúrógép' },
    { name: 'root.md', data: 'Root content' },
    { name: '__MACOSX/._Hello.md', data: 'junk' },
    { name: 'Notes/._Hello.md', data: 'junk' },
  ]);
  const extracted = await ZIP.readZip(zipBytes);
  assert.equal(extracted.length, 2, 'macOS metadata files skipped in ZIP import');
  assert.equal(extracted[0].name, 'Notes/Hello.md');
  assert.ok(extracted[0].text.includes('árvíztűrő tükörfúrógép'), 'UTF-8 preserved in ZIP');
  assert.equal(extracted[1].text, 'Root content');
  await assert.rejects(() => ZIP.readZip(zipBytes.slice(0, 20)), /Invalid ZIP/, 'truncated ZIP rejected cleanly');
  const slipZip = ZIP.createZip([{ name: '../../etc/passwd', data: 'nope' }]);
  await assert.rejects(() => ZIP.readZip(slipZip), /Unsafe path/, 'Zip Slip traversal rejected');
  assert.equal(MD.sanitizeUrl('data:image/svg+xml;base64,PHN2Zz4=', true), '', 'data:image/svg+xml blocked');
  assert.equal(MD.sanitizeUrl('data:image/png;base64,iVBOR', true), 'data:image/png;base64,iVBOR', 'safe png data URI allowed');

  // 3. Store hybrid sync tests (index + per-key + LWW + tombstones + v21 reconciliation)
  const mem = Store.createMemoryAdapter();
  const storeA = Store.createWikiStore(mem);

  const folder = await storeA.saveFolder({ name: 'Guides' });
  const page1 = await storeA.savePage({
    title: 'Intro',
    content: 'See [[Setup]] #intro',
    folderId: folder.id,
    tags: ['intro'],
  });
  const page2 = await storeA.savePage({
    title: 'Setup',
    content: 'Install steps',
    folderId: folder.id,
  });

  // Simulate Device B with SP v18.9.1 (NO listSyncedDataKeys)
  const v18Adapter = {
    isMock: false,
    hasListKeys: false,
    hasTriggerSync: false,
    persistDataSynced: mem.persistDataSynced,
    loadSyncedData: mem.loadSyncedData,
    listSyncedDataKeys: () => Promise.resolve([]),
    triggerSync: () => Promise.resolve(),
    registerChangedHook: () => {},
  };
  const storeB = Store.createWikiStore(v18Adapter);
  await storeB.loadAll();
  assert.equal(storeB.getFolders().length, 1, 'v18 discovers folder via index');
  assert.equal(storeB.getPages().length, 2, 'v18 discovers pages via index');

  // Simulate Device C writing a brand new page key WITHOUT updating index (concurrent add)
  const concurrentPage = {
    id: 'p_concurrent_1',
    title: 'From Device C',
    content: 'Added concurrently',
    folderId: null,
    order: 99,
    pinned: false,
    tags: [],
    updatedAt: Date.now() + 5000,
    deleted: false,
    deletedAt: 0,
  };
  await mem.persistDataSynced(JSON.stringify(concurrentPage), 'page:p_concurrent_1');

  // Store A (has listSyncedDataKeys like SP v21+) MUST discover the concurrent page!
  await storeA.loadAll();
  assert.ok(storeA.getPage('p_concurrent_1'), 'v21 reconciles unknown synced page keys');

  // Deleting folder must reparent child pages instead of orphaning them
  await storeA.deleteFolder(folder.id);
  assert.equal(storeA.getFolders().length, 0, 'folder tombstoned');
  assert.equal(storeA.getPage(page1.id).folderId, null, 'child page moved to root');
  assert.equal(storeA.getPage(page2.id).folderId, null, 'child page 2 moved to root');

  // Tombstoned page must stay deleted after reload AND shrink to minimal stub
  await storeA.deletePage(page2.id);
  const rawTomb = JSON.parse(await mem.loadSyncedData('page:' + page2.id));
  assert.equal(rawTomb.deleted, true, 'tombstone flag set');
  assert.equal(rawTomb.content, undefined, 'content stripped from tombstone');
  assert.equal(rawTomb.title, undefined, 'title stripped from tombstone');

  // Slot recycling: once tombstone ages past 24h, creating a new page REUSES the exact deleted key slot!
  const agedTs = Date.now() - 25 * 60 * 60 * 1000;
  const agedTomb = Object.assign({}, rawTomb, { deletedAt: agedTs, updatedAt: agedTs });
  await mem.persistDataSynced(JSON.stringify(agedTomb), 'page:' + page2.id);
  const idxObj = JSON.parse(await mem.loadSyncedData('index'));
  idxObj.pages[page2.id] = agedTomb;
  await mem.persistDataSynced(JSON.stringify(idxObj), 'index');
  const recycledStore = Store.createWikiStore(mem);
  await recycledStore.loadAll();
  const keysBefore = await mem.listSyncedDataKeys('page:');
  const recycled = await recycledStore.savePage({ title: 'Reused Slot Page', content: 'Fresh!' });
  const keysAfter = await mem.listSyncedDataKeys('page:');
  assert.equal(recycled.id, page2.id, 'oldest >24h deleted slot recycled for new page');
  assert.equal(keysAfter.length, keysBefore.length, 'total synced key count did NOT grow!');

  const reloaded = Store.createWikiStore(mem);
  await reloaded.loadAll();
  assert.equal(reloaded.getPage(page2.id).title, 'Reused Slot Page', 'recycled slot persists across reload');

  // Compact storage shrinks any legacy bloated tombstones
  await mem.persistDataSynced(JSON.stringify({ id: 'p_bloat', title: 'Old', content: 'x'.repeat(500), tags: ['a', 'b'], deleted: true, deletedAt: Date.now(), updatedAt: Date.now() }), 'page:p_bloat');
  await reloaded.loadAll();
  const compactRes = await reloaded.compactStorage();
  assert.ok(compactRes.compacted >= 1 && compactRes.reclaimedBytes > 400, 'compactStorage reclaimed legacy tombstone bloat');

  // Security: prototype pollution & reserved ':' IDs are rejected/replaced safely
  const safePage = await reloaded.savePage({ id: '__proto__', title: 'Safe' });
  assert.notEqual(safePage.id, '__proto__', '__proto__ ID rejected');
  const colonPage = await reloaded.savePage({ id: 'bad:key', title: 'Safe2' });
  assert.ok(!colonPage.id.includes(':'), 'colon ID rejected');

  // 4. Regression: one-way sync / LWW index overwrite between laptop & phone (SP v18.9.1)
  const syncMem = Store.createMemoryAdapter();
  const laptop = Store.createWikiStore(syncMem);
  const phoneAdapter = {
    isMock: false,
    hasListKeys: false,
    hasTriggerSync: false,
    persistDataSynced: syncMem.persistDataSynced,
    loadSyncedData: syncMem.loadSyncedData,
    listSyncedDataKeys: () => Promise.resolve([]),
    triggerSync: () => Promise.resolve(),
    registerChangedHook: () => {},
  };
  const phone = Store.createWikiStore(phoneAdapter);

  // Laptop creates a page first
  const lapPage = await laptop.savePage({ title: 'Laptop Note', content: 'from laptop' });
  // Phone saves a page WITHOUT having loaded Laptop's page into memory first
  const phPage = await phone.savePage({ title: 'Phone Note', content: 'from phone' });
  // Read-merge-write persistIndex must preserve Laptop Note in the shared index!
  const mergedIdx = JSON.parse(await syncMem.loadSyncedData('index'));
  assert.ok(mergedIdx.pages[lapPage.id] && mergedIdx.pages[phPage.id], 'read-merge-write index keeps both laptop & phone pages');

  // Simulate a stale raw index overwrite containing ONLY phone's page
  await syncMem.persistDataSynced(JSON.stringify({
    version: 1,
    updatedAt: Date.now(),
    folders: {},
    pages: { [phPage.id]: mergedIdx.pages[phPage.id] },
  }), 'index');
  // Laptop loadAll() MUST self-heal the remote index so v18.9.1 phone discovers Laptop Note!
  await laptop.loadAll();
  await new Promise((r) => setTimeout(r, 20));
  const healedPhone = Store.createWikiStore(phoneAdapter);
  await healedPhone.loadAll();
  assert.ok(healedPhone.getPage(lapPage.id), 'self-healed index restores laptop page visibility on v18.9.1 phone');
  assert.ok(healedPhone.getPage(phPage.id), 'phone page still visible after index heal');

  console.log('ALL SMOKE TESTS PASSED ✓');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
