const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { JSDOM } = require('jsdom');

function setup(t) {
    const { window } = new JSDOM('', { runScripts: 'outside-only', pretendToBeVisual: true });
    t.after(() => window.close());
    const client = window.ApiClient = {
        getCurrentUserId: () => 'admin',
        getCurrentUser: async () => ({ Id: 'admin', Policy: { IsAdministrator: true } }),
        serverId: () => 'server',
        updateItem: t.mock.fn()
    };
    window.eval(readFileSync(join(__dirname, '../src/Jellyfin.Plugin.MetadataToolkit/Web/core.js'), 'utf8'));
    return { window, client, kit: window.MetadataToolkit };
}

test('filename keeps punctuation, Unicode, spaces and earlier dots on Windows and Unix', t => {
    const { kit } = setup(t);
    for (const [path, title] of [
        ['/data/movies/Example/Summer Trip_ A001.avi', 'Summer Trip_ A001'],
        ['C:\\Movies\\A.Movie.2024.mp4', 'A.Movie.2024'],
        ['\\\\nas\\library\\映画 (2005).mkv', '映画 (2005)'],
        ['A_B - 03.final.mov', 'A_B - 03.final']
    ]) assert.equal(kit.filename(path), title);
    for (const path of [null, '', '/dir/', '/path/Movies', '.mp4', '...mp4', '  .avi', 'https://example.org/stream.mp4']) {
        assert.equal(kit.filename(path), '');
    }
});

test('administrator checks fail closed and a reused client cannot write for a new user', async t => {
    const { client, kit } = setup(t);
    const admin = await kit.session();
    assert.ok(kit.sameSession(admin));
    client.getCurrentUserId = () => 'other';
    client.getCurrentUser = async () => ({ Id: 'other', Policy: { IsAdministrator: false } });
    assert.equal(await kit.session(), null);
    assert.equal(kit.sameSession(admin), false);
    assert.throws(() => admin.updateItem({}), /Session/);
    assert.equal(client.updateItem.mock.callCount(), 0);
    client.getCurrentUserId = () => 'different';
    client.getCurrentUser = async () => { throw new Error(); };
    assert.equal(await kit.session(), null);
});

test('delete indexed artwork in descending order and report partial failures', async t => {
    const { client, kit } = setup(t);
    const api = await kit.session();
    const calls = [];
    client.getItemImageInfos = async () => [
        { ImageType: 'Chapter', ImageIndex: 2 }, { ImageType: 'Backdrop', ImageIndex: 0 },
        { ImageType: 'Primary' }, { ImageType: 'Backdrop', ImageIndex: 1 }
    ];
    client.deleteItemImage = async (id, type, index) => {
        assert.equal(id, 'movie');
        calls.push([type, index]);
        if (type === 'Primary') throw new Error();
    };
    const images = await kit.images(api, 'movie');
    assert.equal(images.length, 3);
    assert.equal(kit.imageSignature(images), kit.imageSignature([...images].reverse()));
    const result = await kit.removeImages(api, 'movie', images);
    assert.equal(result.removed, 2);
    assert.equal(result.failed, 1);
    assert.deepEqual(calls, [['Backdrop', 1], ['Backdrop', 0], ['Primary', undefined]]);
});

test('stop image deletion immediately if server changes', async t => {
    const { client, kit } = setup(t);
    const api = await kit.session();
    client.deleteItemImage = t.mock.fn(async () => { client.serverId = () => 'other'; });
    await assert.rejects(kit.removeImages(api, 'movie', [{ ImageType: 'Logo' }, { ImageType: 'Primary' }]), /Session/);
    assert.equal(client.deleteItemImage.mock.callCount(), 1);
});
