(function () {
    'use strict';
    const toolkit = window.MetadataToolkit;
    const supported = type => type === 'Movie' || type === 'Video';

    // Jellyfin keeps selectedItems private. Only accept checked cards if the IDs
    // match the toolbar count and belong to this server, including after Select All.
    function selection(api) {
        if (!toolkit.sameSession(api)) return null;
        const panels = document.querySelectorAll('.selectionCommandsPanel');
        if (panels.length !== 1) return null;
        const count = panels[0].querySelector('.itemSelectionCount')?.textContent.trim();
        const cards = Array.from(document.querySelectorAll('.itemSelectionPanel .chkItemSelect:checked'),
            input => input.closest('.card[data-id]'));
        if (!cards.length || cards.some(card => !card || card.dataset.serverid !== api.serverId()
            || !/^[a-f\d]{32}$/i.test(card.dataset.id))) return null;
        const ids = [...new Set(cards.map(card => card.dataset.id))].sort();
        const languages = [undefined, document.documentElement.lang || 'en'];
        if (!languages.some(locale => ids.length.toLocaleString(locale) === count)
            && String(ids.length) !== count?.replace(/[, .\u00a0\u202f]/g, '')) return null;
        if (!cards.some(card => supported(card.dataset.type))) return null;
        return { ids, panel: panels[0] };
    }

    // Match the 12.4 metadata editor's Reset + Save. Only clear provider
    // identifiers for which Jellyfin rendered an editable external ID field.
    function resetPayload(item, title, info) {
        const providerIds = { ...item.ProviderIds };
        for (const field of info.ExternalIdInfos) providerIds[field.Key] = '';
        return {
            Id: item.Id, Name: title, ForcedSortName: title, OriginalTitle: '', OriginalLanguage: '',
            CommunityRating: '', CriticRating: '', IndexNumber: null, ParentIndexNumber: null,
            AirsBeforeSeasonNumber: '', AirsAfterSeasonNumber: '', AirsBeforeEpisodeNumber: '',
            DisplayOrder: '', Album: '', AlbumArtists: [], ArtistItems: [], SeriesName: '',
            Overview: '', Status: '', AirDays: [], AirTime: '', Genres: [], Tags: [], Studios: [],
            PremiereDate: null, DateCreated: null, EndDate: null, ProductionYear: '', Height: '',
            AspectRatio: '', Video3DFormat: '', OfficialRating: '', CustomRating: '', People: [],
            LockData: false, LockedFields: [], ProviderIds: providerIds, Taglines: [],
            PreferredMetadataLanguage: '', PreferredMetadataCountryCode: ''
        };
    }

    const resetFields = Object.keys(resetPayload({}, '', { ExternalIdInfos: [] }));

    function snapshot(item) {
        // Exclude watch state and other volatile properties that Reset leaves alone.
        return JSON.stringify([item.Type, item.Path, item.IsFolder, ...resetFields.map(key => item[key])]);
    }

    function element(tag, text, className) {
        const node = document.createElement(tag);
        node.textContent = text;
        if (className) node.className = className;
        return node;
    }

    function outcome(row, state, reason) {
        row.state = state;
        row.result.textContent = reason;
        row.result.dataset.state = state;
    }

    async function preview(api, row) {
        try {
            const item = await api.getItem(api.getCurrentUserId(), row.id);
            if (item.Id !== row.id) throw new Error();
            row.name.textContent = item.Name || row.id;
            const title = toolkit.filename(item.Path);
            if (!supported(item.Type) || item.IsFolder || !title) {
                outcome(row, 'skipped', 'Skipped · No supported movie or video file');
                return;
            }
            row.title = title;
            row.snapshot = snapshot(item);
            row.type = item.Type;
            outcome(row, 'ready', title);
        } catch {
            outcome(row, 'failed', 'Could not load metadata');
        }
    }

    async function apply(api, row, remove, stopped) {
        let saved = false;
        try {
            const [item, info, images] = await Promise.all([
                api.getItem(api.getCurrentUserId(), row.id),
                api.getJSON(api.getUrl('Items/' + row.id + '/MetadataEditor')),
                remove ? toolkit.images(api, row.id) : []
            ]);
            if (stopped()) return;
            if (snapshot(item) !== row.snapshot
                || (remove && toolkit.imageSignature(images) !== row.imageSignature)) {
                outcome(row, 'skipped', 'Skipped · Changed since preview');
                return;
            }
            await api.updateItem(resetPayload(item, row.title, info));
            saved = true;
            if (remove && images.length) {
                const current = await toolkit.images(api, row.id);
                if (toolkit.imageSignature(current) !== row.imageSignature) {
                    outcome(row, 'failed', 'Metadata reset · Artwork changed and was left alone');
                    return;
                }
                const result = await toolkit.removeImages(api, row.id, current);
                const remaining = await toolkit.images(api, row.id);
                if (result.failed || remaining.length) {
                    outcome(row, 'failed', 'Metadata reset · Image removal incomplete');
                    return;
                }
            }
            outcome(row, 'reset', row.title);
        } catch {
            outcome(row, 'failed', saved ? 'Metadata reset · Image removal incomplete' : 'Could not confirm reset');
        }
    }

    function open(api, selected) {
        if (document.querySelector('.mtk-bulk') || !toolkit.sameSession(api)) return;
        const dialog = document.createElement('dialog');
        dialog.className = 'mtk-bulk';
        dialog.setAttribute('aria-labelledby', 'mtk-heading');
        dialog.innerHTML = `
            <h2 id="mtk-heading">Fast Reset</h2>
            <p class="mtk-warning">This clears metadata, including tags, ratings, cast, editable provider IDs and locks.
            Title and Sort title will use each filename. Changes save immediately and cannot be undone.</p>
            <div class="mtk-list" tabindex="0">
                <table><thead><tr><th>Current title</th><th>New title</th></tr></thead><tbody></tbody></table>
            </div>
            <label><input type="checkbox" class="mtk-remove-images" disabled> Also remove all images
                <span class="mtk-image-count"></span>
                <small>This can permanently delete local artwork files. Chapter thumbnails are preserved.</small></label>
            <progress max="1" value="0"></progress>
            <p role="status"></p>
            <footer>
                <button type="button" class="mtk-cancel">Cancel</button>
                <button type="button" class="mtk-apply" disabled>Fast Reset</button>
                <button type="button" class="mtk-stop" hidden>Stop</button>
                <button type="button" class="mtk-done" hidden>Done</button>
            </footer>`;
        const get = selector => dialog.querySelector(selector);
        const status = get('[role="status"]');
        const progress = get('progress');
        const checkbox = get('.mtk-remove-images');
        const cancel = get('.mtk-cancel');
        const confirm = get('.mtk-apply');
        const stop = get('.mtk-stop');
        const done = get('.mtk-done');
        const rows = selected.ids.map(id => {
            const tr = element('tr', '');
            const name = element('td', id);
            const result = element('td', 'Loading…');
            tr.append(name, result);
            get('tbody').append(tr);
            return { id, name, result };
        });
        let running = false;
        let stopRequested = false;
        const stopped = () => stopRequested || !dialog.open || !toolkit.sameSession(api);
        const ready = () => rows.filter(row => row.state === 'ready');
        const count = state => rows.filter(row => row.state === state).length;

        function showPreview() {
            const pending = ready();
            const noun = pending.every(row => row.type === 'Movie') ? 'movie' : 'item';
            confirm.textContent = 'Fast Reset ' + pending.length + ' ' + noun + (pending.length === 1 ? '' : 's');
            status.textContent = stopped() ? 'Session changed. Reopen the selection.'
                : pending.length + ' ready · ' + count('skipped') + ' skipped · ' + count('failed') + ' failed';
            confirm.disabled = checkbox.disabled = stopped() || !pending.length;
            progress.hidden = true;
        }

        async function load(items, label, task) {
            progress.hidden = false;
            progress.max = items.length;
            progress.value = 0;
            for (let i = 0; i < items.length && !stopped(); i += 4) {
                status.textContent = label + ' ' + progress.value + ' / ' + items.length;
                await Promise.all(items.slice(i, i + 4).map(task));
                progress.value = Math.min(i + 4, items.length);
            }
            showPreview();
        }

        checkbox.onchange = async () => {
            const imageCount = get('.mtk-image-count');
            imageCount.textContent = '';
            if (!checkbox.checked) return;
            confirm.disabled = checkbox.disabled = true;
            let total = 0;
            let failed = false;
            await load(ready(), 'Checking artwork', async row => {
                try {
                    const images = await toolkit.images(api, row.id);
                    row.imageSignature = toolkit.imageSignature(images);
                    total += images.length;
                } catch {
                    failed = true;
                }
            });
            if (failed) {
                checkbox.checked = false;
                status.textContent = 'Could not check artwork. Image removal is off. Select it again to retry.';
            } else {
                imageCount.textContent = '(' + total + ' total)';
            }
        };

        function requestStop() {
            stopRequested = true;
            stop.disabled = true;
            status.textContent = 'Stopping after the current item…';
        }

        cancel.onclick = done.onclick = () => dialog.close();
        stop.onclick = requestStop;
        dialog.oncancel = event => {
            if (running) {
                event.preventDefault();
                requestStop();
            }
        };
        dialog.onclose = () => dialog.remove();
        confirm.onclick = async () => {
            if (running || confirm.disabled) return;
            const current = selection(api);
            if (stopped() || current?.panel !== selected.panel || current.ids.join() !== selected.ids.join()) {
                status.textContent = 'Selection or session changed. Reopen Fast Reset.';
                confirm.disabled = checkbox.disabled = true;
                return;
            }
            running = true;
            const items = ready();
            cancel.hidden = confirm.hidden = checkbox.disabled = true;
            stop.hidden = progress.hidden = false;
            stop.focus();
            progress.value = 0;
            progress.max = items.length;
            for (const row of items) {
                if (stopped()) break;
                status.textContent = 'Resetting ' + (progress.value + 1) + ' / ' + items.length + ' · ' + row.title;
                await apply(api, row, checkbox.checked, stopped);
                progress.value++;
            }
            for (const row of ready()) outcome(row, 'skipped', 'Skipped · Stopped');
            running = false;
            stop.hidden = progress.hidden = get('label').hidden = get('.mtk-warning').hidden = true;
            get('th:last-child').textContent = 'Result';
            get('#mtk-heading').textContent = stopped() ? 'Fast Reset stopped' : 'Fast Reset complete';
            status.className = 'mtk-results';
            status.textContent = count('reset') + ' reset · ' + count('skipped') + ' skipped · ' + count('failed') + ' failed';
            done.hidden = false;
            done.focus();
            if (toolkit.sameSession(api)) {
                selected.panel.querySelector('.btnCloseSelectionPanel')?.click();
                toolkit.refresh();
            }
        };
        document.body.append(dialog);
        dialog.showModal();
        cancel.focus();
        void load(rows, 'Checking selection', row => preview(api, row));
    }

    const inspected = new WeakSet();
    toolkit.observe(() => {
        for (const sheet of document.querySelectorAll('.actionSheet')) {
            const refresh = sheet.querySelector('.actionSheetMenuItem[data-id="refresh"]');
            if (inspected.has(sheet) || !refresh || !sheet.querySelector('[data-id="selectall"]')) continue;
            inspected.add(sheet);
            toolkit.session().then(api => {
                if (!api || !sheet.isConnected || !selection(api)) return;
                const action = element('button', '', refresh.className);
                action.type = 'button';
                action.dataset.id = 'mtk-fast-reset';
                action.innerHTML = `
                    <span class="actionsheetMenuItemIcon listItemIcon listItemIcon-transparent material-icons flash_on" aria-hidden="true"></span>
                    <div class="listItemBody actionsheetListItemBody"><div class="listItemBodyText actionSheetItemText">Fast Reset</div></div>`;
                action.addEventListener('click', () => {
                    const selected = selection(api);
                    // Let Jellyfin close its own sheet and restore focus first.
                    if (selected) sheet.addEventListener('close', () => open(api, selected), { once: true });
                });
                refresh.after(action);
            });
        }
    });
})();
