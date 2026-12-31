const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { JSDOM } = require('jsdom');

const script = readFileSync(join(__dirname, '../src/Jellyfin.Plugin.MetadataToolkit/Web/bulk.js'), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

function setup(t, count = 2) {
    const items = Array.from({ length: count }, (_, i) => ({
        Id: String(i + 1).padStart(32, '0'), Name: 'Old ' + i, Type: 'Movie',
        Path: '/data/Movie_' + i + '.mkv', ProviderIds: { Imdb: 'tt123', PrivateId: 'keep' },
        Tags: ['old'], LockedFields: ['Genres'], LockData: true, People: [{ Name: 'Example' }]
    }));
    const { window } = new JSDOM(`
        <div class="selectionCommandsPanel">
            <span class="itemSelectionCount">${count}</span>
            <button class="btnCloseSelectionPanel"></button>
        </div>
        ${items.map(item => `<div class="card" data-id="${item.Id}" data-type="Movie" data-serverid="abc">
            <div class="itemSelectionPanel"><input type="checkbox" class="chkItemSelect" checked></div>
        </div>`).join('')}
        <div class="actionSheet">
            <button class="actionSheetMenuItem" data-id="selectall">Select All</button>
            <button class="actionSheetMenuItem" data-id="refresh">Refresh metadata</button>
        </div>`, { runScripts: 'outside-only' });
    t.after(() => window.close());
    const get = selector => window.document.querySelector(selector);
    const menu = '[data-id="mtk-fast-reset"]';
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    window.HTMLDialogElement.prototype.close = function () {
        this.open = false;
        this.dispatchEvent(new window.Event('close'));
    };
    get('.actionSheet').addEventListener('click', function () {
        this.dispatchEvent(new window.Event('close'));
        this.remove();
    });
    const writes = [];
    const deleted = [];
    const api = {
        getCurrentUserId: () => 'admin',
        serverId: () => 'abc',
        getItem: async (_, id) => items.find(row => row.Id === id),
        getUrl: path => path,
        getJSON: async path => {
            assert.match(path, /^Items\/[\da-f]{32}\/MetadataEditor$/);
            return { ExternalIdInfos: [{ Key: 'Imdb' }] };
        },
        updateItem: async payload => writes.push(structuredClone(payload))
    };
    let scan;
    const toolkit = window.MetadataToolkit = {
        session: async () => api,
        sameSession: current => current === api,
        observe: callback => { scan = callback; },
        filename: path => path?.split('/').pop().replace(/\.mkv$/, '') || '',
        images: async (_, id) => deleted.includes(id) ? [] : [{ ImageType: 'Primary', Path: 'poster.jpg' }],
        imageSignature: JSON.stringify,
        removeImages: async (_, id) => {
            deleted.push(id);
            return { removed: 1, failed: 0 };
        },
        refresh: t.mock.fn()
    };
    window.eval(script);
    async function open() {
        scan();
        await flush();
        get(menu).click();
        await flush();
    }
    return { get, menu, items, api, toolkit, writes, deleted, open, scan };
}

test('Fast Reset checks privileges and selection before offering the command', async t => {
    for (const reason of ['not admin', 'server mismatch', 'count mismatch', 'unrelated sheet', 'duplicate card']) {
        const f = setup(t);
        if (reason === 'not admin') f.toolkit.session = async () => null;
        if (reason === 'server mismatch') f.get('.card').dataset.serverid = 'other';
        if (reason === 'count mismatch') f.get('.itemSelectionCount').textContent = '3';
        if (reason === 'unrelated sheet') f.get('[data-id="selectall"]').remove();
        if (reason === 'duplicate card') f.get('.card').dataset.id = f.items[1].Id;
        f.scan();
        await flush();
        assert.equal(f.get(f.menu), null, reason);
    }
});

test('preview safely renders untrusted titles, defaults to preserving images, and cancels without saving', async t => {
    const f = setup(t);
    f.items[0].Name = '<img src=x>';
    await f.open();
    assert.equal(f.get('.mtk-bulk img'), null);
    assert.equal(f.get('td').textContent, '<img src=x>');
    assert.equal(f.get('td + td').textContent, 'Movie_0');
    assert.equal(f.get('.mtk-remove-images').checked, false);
    f.get('.mtk-cancel').click();
    assert.equal(f.get('.mtk-bulk'), null);
    assert.equal(f.writes.length, 0);
    assert.equal(f.deleted.length, 0);
});

test('payload matches Reset + Save, including only editable external IDs, and skips unsupported files', async t => {
    const f = setup(t, 3);
    f.items[1].Type = 'Series';
    f.items[2].Path = '';
    await f.open();
    assert.equal(f.get('.mtk-apply').textContent, 'Fast Reset 1 movie');
    f.get('.mtk-apply').click();
    await flush();
    assert.equal(f.writes.length, 1);
    const item = f.writes[0];
    assert.equal(item.Id, f.items[0].Id);
    assert.equal(item.Name, 'Movie_0');
    assert.equal(item.ForcedSortName, item.Name);
    assert.deepEqual(item.ProviderIds, { Imdb: '', PrivateId: 'keep' });
    assert.equal(item.DateCreated, null);
    assert.equal(item.LockData, false);
    for (const key of ['People', 'Genres', 'Tags', 'Studios', 'LockedFields', 'Taglines']) {
        assert.deepEqual(item[key], [], key);
    }
    assert.equal(f.deleted.length, 0);
    assert.equal(f.get('.mtk-results').textContent, '1 reset · 2 skipped · 0 failed');
    assert.equal(f.toolkit.refresh.mock.callCount(), 1);
});

test('selection and session changes invalidate the whole preview before saving', async t => {
    for (const reason of ['selection', 'session']) {
        const f = setup(t);
        await f.open();
        if (reason === 'selection') f.get('.chkItemSelect').checked = false;
        else {
            f.toolkit.sameSession = () => false;
            f.api.serverId = () => { throw new Error('Stale session'); };
        }
        f.get('.mtk-apply').click();
        await flush();
        assert.equal(f.writes.length, 0);
        assert.equal(f.get('.mtk-apply').disabled, true);
    }
});

test('stale metadata and artwork are skipped while other items continue', async t => {
    const f = setup(t, 3);
    await f.open();
    f.get('.mtk-remove-images').click();
    await flush();
    f.items[0].Tags.push('updated');
    const images = f.toolkit.images;
    f.toolkit.images = (_, id) => id === f.items[1].Id ? [] : images(_, id);
    f.get('.mtk-apply').click();
    await flush();
    assert.deepEqual(f.deleted, [f.items[2].Id]);
    assert.equal(f.writes.length, 1);
    assert.equal(f.get('.mtk-results').textContent, '1 reset · 2 skipped · 0 failed');
});

test('reports partial cleanup, and never deletes artwork after a failed save', async t => {
    const f = setup(t, 3);
    await f.open();
    f.get('.mtk-remove-images').click();
    await flush();
    f.api.updateItem = async item => {
        if (item.Id === f.items[0].Id) throw new Error();
        f.writes.push(item.Id);
    };
    f.toolkit.removeImages = async (_, id) => {
        f.deleted.push(id);
        return { failed: Number(id === f.items[1].Id) };
    };
    f.get('.mtk-apply').click();
    await flush();
    assert.deepEqual(f.deleted, [f.items[1].Id, f.items[2].Id]);
    assert.equal(f.get('.mtk-results').textContent, '1 reset · 0 skipped · 2 failed');
    assert.match(f.get('tbody').textContent, /Metadata reset · Image removal incomplete/);
});

test('rechecks artwork after save and verifies deletion even after an apparent success', async t => {
    const f = setup(t);
    f.toolkit.images = async (_, id) => [{
        ImageType: 'Primary', Path: id === f.items[0].Id && f.writes.length ? 'replacement.jpg' : 'poster.jpg'
    }];
    await f.open();
    f.get('.mtk-remove-images').click();
    await flush();
    f.get('.mtk-apply').click();
    await flush();
    assert.equal(f.writes.length, 2);
    assert.deepEqual(f.deleted, [f.items[1].Id]);
    assert.equal(f.get('.mtk-results').textContent, '0 reset · 0 skipped · 2 failed');
    assert.match(f.get('tbody').textContent, /Artwork changed/);
    assert.match(f.get('tbody').textContent, /Image removal incomplete/);
});

test('Stop finishes the in-flight save and skips remaining items', async t => {
    const f = setup(t, 3);
    await f.open();
    f.api.updateItem = async item => {
        f.writes.push(item.Id);
        f.get('.mtk-stop').click();
    };
    f.get('.mtk-apply').click();
    await flush();
    assert.deepEqual(f.writes, [f.items[0].Id]);
    assert.equal(f.get('.mtk-results').textContent, '1 reset · 2 skipped · 0 failed');
});
