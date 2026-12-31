// Browser half of smoke.py. Only run against its generated, disposable library.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const config = JSON.parse(fs.readFileSync(0, 'utf8'));
const { movies, url } = config;
assert.equal(new URL(url).hostname, '127.0.0.1');

async function run() {
    const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
    const page = await browser.newPage({ locale: 'en-US', viewport: {width: 1280, height: 900} });
    const get = selector => page.locator(selector).first();
    const click = selector => get(selector).click();
    const item = index => page.evaluate(id => window.ApiClient.getItem(window.ApiClient.getCurrentUserId(), id), movies[index].id);
    const images = index => page.evaluate(id => window.ApiClient.getItemImageInfos(id), movies[index].id);
    const shot = async name => {
        if (process.env.MTK_SCREENSHOTS) await page.screenshot({path: process.env.MTK_SCREENSHOTS + '/' + name + '.png'});
    };

    async function goto(route) {
        await page.goto('about:blank');
        await page.goto(url + '/web/#/' + route);
    }
    async function editor(i, label) {
        await goto('details?id=' + movies[i].id + '&serverId=' + config.server);
        await click('.btnMoreCommands:visible');
        await page.getByText(label, {exact: true}).filter({visible: true}).first().click();
    }
    async function metadata(i, native) {
        await editor(i, 'Edit metadata');
        await get('.mtk-fast-reset:enabled').waitFor();
        if (native) {
            await click('.editMetadataForm .btnReset');
            await get('#txtName').fill(movies[i].stem);
            await get('#txtSortName').fill(movies[i].stem);
        } else {
            await click('.mtk-fast-reset');
            assert.equal(await get('#txtName').inputValue(), movies[i].stem);
            assert.equal(await get('#txtSortName').inputValue(), movies[i].stem);
            assert.equal(await get('#txtOriginalName').inputValue(), '');
            assert.equal((await item(i)).Name, 'Original ' + i);
            await shot('editor');
        }
        await click('.editMetadataForm .btnSave');
        await get('.editMetadataForm').waitFor({state:'hidden'});
        assert.equal((await item(i)).Name, movies[i].stem);
        assert.equal((await item(i)).ForcedSortName, movies[i].stem);
        assert.equal((await images(i)).length, 3);
    }
    async function batch(indexes, remove) {
        await goto('movies?topParentId=' + config.library + '&collectionType=movies');
        const card = i => '.card[data-id="' + movies[i].id + '"]:visible';
        await get(card(indexes[0])).click({delay:750});
        await get('.selectionCommandsPanel').waitFor();
        for (const i of indexes.slice(1)) await click(card(i) + ' .itemSelectionPanel');
        await click('.btnSelectionPanelOptions');
        await get('[data-id="mtk-fast-reset"]').waitFor();
        await shot('menu');
        await click('[data-id="mtk-fast-reset"]');
        await get('.mtk-apply:enabled').waitFor();
        assert.equal(await get('.mtk-remove-images').isChecked(), false);
        for (const i of indexes) assert.ok((await get('.mtk-list').innerText()).includes(movies[i].stem));
        if (remove) await get('.mtk-remove-images').check();
        await get('.mtk-apply:enabled').waitFor();
        await shot('bulk');
        await click('.mtk-apply');
        await get('.mtk-results').waitFor();
        assert.equal(await get('.mtk-results').innerText(), indexes.length + ' reset · 0 skipped · 0 failed');
        await click('.mtk-done');
        for (const i of indexes) {
            const saved = await item(i);
            assert.equal(saved.Name, movies[i].stem);
            assert.equal(saved.ForcedSortName, movies[i].stem);
            assert.equal((await images(i)).length, remove ? 0 : 3);
        }
        await get(card(indexes[0])).getByText(movies[indexes[0]].stem, {exact:true}).first().waitFor({timeout:5000});
    }
    try {
        page.setDefaultTimeout(10000);
        page.on('pageerror', err => console.error(err.message));
        await page.route(/^https?:/, route => new URL(route.request().url()).origin === new URL(url).origin
            ? route.continue() : route.abort());
        await page.goto(url + '/web/');
        const manual = get('#loginPage .btnManual:visible');
        const username = get('#txtManualName:visible');
        await manual.or(username).first().waitFor();
        if (!await username.isVisible()) await manual.click();
        await username.fill('tester');
        await get('#txtManualPassword:visible').fill(config.password);
        await click('#loginPage .manualLoginForm button[type=submit]');
        await page.waitForFunction(() => location.hash.toLowerCase().includes('/home'));
        console.log('Signed in to bundled Jellyfin Web');
        await metadata(0, false);
        await metadata(3, true);
        console.log('Saved single and native resets');
        await editor(0, 'Edit images');
        await click('.mtk-remove-all:enabled');
        await get('.mtk-image-confirm:visible').waitFor();
        assert.match(await get('.mtk-image-status').innerText(), /3 images/);
        await shot('artwork');
        await click('.mtk-image-cancel');
        assert.equal((await images(0)).length, 3);
        await click('.mtk-remove-all');
        await click('.mtk-image-confirm');
        await page.waitForFunction(() => document.querySelector('.mtk-image-status')?.textContent.includes('Removed 3'));
        assert.equal((await images(0)).length, 0);
        console.log('Verified Remove All cancellation and removal');
        await batch([1,2], false);
        const native = await item(3);
        for (const i of [0,1,2]) {
            const saved = await item(i);
            for (const key of ['Overview','OriginalTitle','ProductionYear','People','Genres','Tags','Studios',
                'OfficialRating','LockData','LockedFields','ProviderIds','PreferredMetadataLanguage']) {
                assert.deepEqual(saved[key], native[key], key);
            }
        }
        console.log('Verified bulk reset against native Reset + Save');
        await batch([1,2], true);
        assert.equal((await item(4)).Name, 'Original 4');
        assert.equal((await images(4)).length, 3);
        console.log('Verified optional image removal and unselected item');
    } catch (error) {
        await shot('failure');
        console.error((await page.locator('body').innerText()).slice(-650));
        throw error;
    } finally {
        await browser.close();
    }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
