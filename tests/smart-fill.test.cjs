const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { JSDOM } = require('jsdom');

const client = ['filename', 'smart-fill', 'editors'].map(name =>
    readFileSync(join(__dirname, '../src/Jellyfin.Plugin.MetadataToolkit/Web', name + '.js'), 'utf8')
).join('\n;\n');

async function open(t, stem, lookup) {
    const { window } = new JSDOM(`
        <form class="editMetadataForm">
          <div id="fldPath"><div class="flex"><input id="txtPath"></div></div>
          <input id="txtName" value="Old"><input id="txtSortName" value="Old sort">
          <input id="txtPremiereDate" type="date" value="2011-02-13">
          <input id="txtProductionYear" type="number" value="2011">
          <div id="listStudios"><div class="textValue">Original</div></div>
          <div><button type="button" class="btnReset">Reset</button></div>
        </form>`, { runScripts: 'outside-only' });
    t.after(() => window.close());
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    window.HTMLDialogElement.prototype.close = function () {
        this.open = false;
        this.dispatchEvent(new window.Event('close'));
    };
    const $ = selector => window.document.querySelector(selector);
    $('#txtPath').value = stem;
    const api = { getCurrentUserId: () => 'u', getUrl: (_, params) => params, getJSON: lookup };
    window.MetadataToolkit = {
        filename: name => name, session: async () => api,
        sameSession: () => true, observe: callback => callback()
    };
    window.eval(client);
    await new Promise(resolve => setImmediate(resolve));
    await $('.mtk-smart-fill').onclick();
    return { $, window };
}

test('loads paged studios, uses the server spelling and preserves other fields', async t => {
    const { $ } = await open(t, 'The Film - RiverStudio', async params => ({
        Items: [{ Name: params.StartIndex ? 'River Studio' : 'Other' }], TotalRecordCount: 2
    }));
    assert.equal($('.mtk-studio').value, 'River Studio');
    assert.equal($('.mtk-title').value, 'River Studio - The Film');
    $('.mtk-smart-apply').click();
    assert.equal($('#txtPremiereDate').value, '2011-02-13');
    assert.equal($('#txtProductionYear').value, '2011');
    assert.equal($('#listStudios .textValue').textContent, 'Original');
    assert.equal($('#listStudios .listItem .textValue').textContent, 'River Studio');
});

test('lookup failures keep local inference available and render studio text safely', async t => {
    const { $ } = await open(t, '<img src=x> - Film (20120913)', async () => { throw new Error(); });
    assert.match($('.mtk-studio-hint').textContent, /unavailable/);
    $('.mtk-smart-apply').click();
    assert.equal($('#listStudios .listItem .textValue').textContent, '<img src=x>');
    assert.equal($('img'), null);
    assert.equal($('#txtName').value, '<img src=x> - Film');
    assert.equal($('#txtProductionYear').value, '2012');
});

test('manual title survives later edits and ambiguous dates stay untouched', async t => {
    const { $, window } = await open(t, 'Studio - Film (03042012)', async () => ({Items: []}));
    assert.equal($('.mtk-date').value, '');
    $('.mtk-title').value = 'My title';
    $('.mtk-title').dispatchEvent(new window.Event('input'));
    $('.mtk-studio').value = '';
    $('.mtk-studio').dispatchEvent(new window.Event('input'));
    $('.mtk-smart-apply').click();
    assert.equal($('#txtName').value, 'My title');
    assert.equal($('#txtSortName').value, 'My title');
    assert.equal($('#txtPremiereDate').value, '2011-02-13');
    assert.equal($('#listStudios .listItem'), null);
});

test('session and path changes invalidate an open preview', async t => {
    for (const changed of ['session', 'path']) {
        const { $, window } = await open(t, 'Studio - Film (2012-09-13)', async () => ({Items: []}));
        if (changed === 'path') $('#txtPath').value = 'Another';
        else window.MetadataToolkit.sameSession = () => false;
        $('.mtk-smart-apply').click();
        assert.equal($('#txtName').value, 'Old');
        assert.equal($('#txtProductionYear').value, '2011');
        assert.equal($('#listStudios .listItem'), null);
    }
});

test('applies the studio prefix and cleaned scene name to both title fields', async t => {
    const { $ } = await open(t, '[riverstudio] 704 The Journey 720p',
        async () => ({Items: [{Name: 'RiverStudio'}]}));
    $('.mtk-smart-apply').click();
    assert.equal($('#txtName').value, 'RiverStudio - 704 The Journey');
    assert.equal($('#txtSortName').value, $('#txtName').value);
    assert.equal($('#listStudios .listItem .textValue').textContent, 'RiverStudio');
});
