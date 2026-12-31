const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const script = fs.readFileSync(path.join(__dirname, '../src/Jellyfin.Plugin.MetadataToolkit/Web/editors.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const form = `<form class="editMetadataForm">
    <div id="fldPath"><input id="txtPath" readonly></div>
    <input id="txtName" required value="Current"><input id="txtSortName" value="Old">
    <div class="formDialogFooter"><button type="button" class="btnReset">Reset</button>
    <button type="submit" class="btnSave">Save</button></div>
</form>`;
const card = '<div class="imageEditorCard" data-id="a" data-serverid="s"></div>';
const images = `<div class="formDialog">
    <button class="btnCancel"></button>
    <div id="imagesContainer">
        <div class="first-imageEditor-buttons"></div>
        <div id="images">${card}</div>
    </div>
    <div id="backdropsContainer"><div id="backdrops">${card}</div></div>
</div>`;

async function setup(t, html, admin = true) {
    const { window } = new JSDOM(html, { runScripts: 'outside-only' });
    t.after(() => window.close());
    const state = {
        active: true,
        removed: [],
        refreshed: 0,
        list: [{ ImageType: 'Primary' }, { ImageType: 'Backdrop', ImageIndex: 0 }]
    };
    const api = {
        getCurrentUserId: () => 'user',
        serverId: () => 's',
        getItem: async () => ({ Id: 'a', Name: '<em>Movie</em>' })
    };
    window.MetadataToolkit = {
        observe: scan => { state.scan = scan; scan(); },
        session: async () => admin ? api : null,
        sameSession: session => session === api && state.active,
        filename: value => value ? 'Summer Trip_ A001' : '',
        images: async () => state.list,
        imageSignature: JSON.stringify,
        removeImages: async (session, id, list) => {
            state.removed.push({ session, id, list });
            state.list = state.remaining || [];
            return { removed: list.length - state.list.length, failed: state.list.length };
        },
        refresh: () => { state.refreshed++; }
    };
    window.eval(script);
    state.scan();
    await tick();
    state.scan();
    return { state, api, $: selector => window.document.querySelector(selector) };
}

test('Fast Reset calls native reset once, then fills both fields, leaving Save to the user', async t => {
    const { $, state } = await setup(t, form);
    const fast = $('.mtk-fast-reset');
    assert.equal($('.btnReset').nextElementSibling, fast);
    assert.equal(fast.nextElementSibling, $('.btnSave'));
    assert.ok(fast.disabled);
    $('#txtPath').value = '/movies/Summer Trip_ A001.avi';
    state.scan();
    let submitted = false;
    $('form').onsubmit = e => { e.preventDefault(); submitted = true; };
    let resets = 0;
    $('.btnReset').onclick = () => {
        resets++;
        $('#txtName').value = $('#txtSortName').value = '';
    };
    fast.click();
    assert.equal(resets, 1);
    assert.equal($('#txtName').value, 'Summer Trip_ A001');
    assert.equal($('#txtSortName').value, 'Summer Trip_ A001');
    assert.equal(submitted, false);
    state.active = false;
    fast.click();
    assert.equal(resets, 1);
});

test('editor actions are omitted for non-admin users', async t => {
    const { $ } = await setup(t, form + images, false);
    assert.equal($('.mtk-fast-reset, .mtk-remove-all'), null);
});

test('Remove All verifies the target and ignores hidden stale backdrop cards', async t => {
    const { $, state } = await setup(t, images);
    const remove = $('.mtk-remove-all');
    $('#backdrops .imageEditorCard').dataset.id = 'b';
    state.scan();
    assert.ok(remove.disabled);
    $('#backdropsContainer').classList.add('hide');
    state.scan();
    assert.ok(!remove.disabled);
    $('#images .imageEditorCard').dataset.serverid = 'other';
    state.scan();
    assert.ok(remove.disabled);
    $('#images').replaceChildren();
    state.scan();
    assert.ok(remove.disabled);
});

test('one inline confirmation with count and escaped title, cancel or complete and refresh', async t => {
    const { $, state, api } = await setup(t, images);
    const remove = $('.mtk-remove-all');
    remove.click();
    await tick();
    assert.match($('.mtk-image-status').textContent, /2 images.*<em>Movie<\/em>/);
    assert.equal($('.mtk-image-status em'), null);
    $('.mtk-image-cancel').click();
    assert.equal(state.removed.length, 0);
    assert.equal($('#images').inert, false);
    remove.click();
    await tick();
    $('.mtk-image-confirm').click();
    $('.mtk-image-confirm').click();
    await tick();
    assert.equal(state.removed.length, 1);
    assert.equal(state.removed[0].id, 'a');
    assert.equal(state.removed[0].session, api);
    assert.equal(state.removed[0].list.length, 2);
    assert.equal(state.refreshed, 1);
    assert.equal($('.imageEditorCard'), null);
    assert.ok(remove.disabled);
    $('#images').innerHTML = card;
    state.scan();
    assert.ok(!remove.disabled);
});

test('changed images or session invalidate a pending confirmation', async t => {
    const { $, state } = await setup(t, images);
    $('.mtk-remove-all').click();
    await tick();
    state.list[0].ImageTag = 'new-image';
    $('.mtk-image-confirm').click();
    await tick();
    assert.match($('.mtk-image-status').textContent, /changed/);
    $('.mtk-remove-all').click();
    await tick();
    state.active = false;
    $('.mtk-image-confirm').click();
    await tick();
    assert.equal(state.removed.length, 0);
});

test('removal failures show remaining types and retry with fresh indexes', async t => {
    const { $, state } = await setup(t, images);
    state.remaining = [{ ImageType: 'Backdrop', ImageIndex: 0 }];
    $('.mtk-remove-all').click();
    await tick();
    $('.mtk-image-confirm').click();
    await tick();
    assert.match($('.mtk-image-status').textContent, /Remaining images \(1\).*Backdrop/);
    assert.equal($('.imageEditorCard'), null);
    assert.ok(!$('.mtk-remove-all').disabled);
    state.remaining = [];
    $('.mtk-remove-all').click();
    await tick();
    $('.mtk-image-confirm').click();
    await tick();
    assert.equal(state.removed[1].list.length, 1);
    assert.ok($('.mtk-remove-all').disabled);
});
