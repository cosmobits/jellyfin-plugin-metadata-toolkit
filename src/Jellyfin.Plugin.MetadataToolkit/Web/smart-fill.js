const studioCache = new WeakMap();

async function studioNames(api) {
    const cached = studioCache.get(api);
    if (cached && Date.now() < cached.expires) return cached.names;
    const names = [];
    const limit = 500;
    let start = 0;
    while (true) {
        const data = await api.getJSON(api.getUrl('Studios', {
            UserId: api.getCurrentUserId(), StartIndex: start, Limit: limit, Recursive: true,
            EnableImages: false, EnableUserData: false, SortBy: 'SortName', SortOrder: 'Ascending'
        }));
        for (const studio of data.Items) if (studio.Name) names.push(studio.Name);
        start += data.Items.length;
        if (!data.Items.length || !(start < data.TotalRecordCount)) break;
    }
    studioCache.set(api, { names, expires: Date.now() + 300000 });
    return names;
}

function currentStudios(list) {
    return Array.from(list.querySelectorAll('.textValue'), el => el.textContent);
}

// Jellyfin reads .textValue at Save and delegates its remove button clicks to the editor.
function addStudio(list, name) {
    if (!name || currentStudios(list).some(value => studioKey(value) === studioKey(name))) return;
    const row = document.createElement('div');
    row.className = 'listItem';
    row.innerHTML = '<span class="material-icons listItemIcon live_tv" aria-hidden="true"></span>' +
        '<div class="listItemBody"><div class="textValue"></div></div>' +
        '<button type="button" is="paper-icon-button-light" class="btnRemoveFromEditorList autoSize">' +
        '<span class="material-icons delete" aria-hidden="true"></span></button>';
    row.querySelector('.textValue').textContent = name;
    row.querySelector('button').setAttribute('aria-label', 'Remove ' + name);
    list.append(row);
}

function bindSmartFill(form, api, filename) {
    const path = form.querySelector('#fldPath');
    const list = form.querySelector('#listStudios');
    const release = form.querySelector('#txtPremiereDate');
    const year = form.querySelector('#txtProductionYear');
    if (!path || !list || !release || !year) return;
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'emby-button raised mtk-smart-fill';
    trigger.textContent = 'Smart Fill';
    trigger.setAttribute('aria-haspopup', 'dialog');
    (path.querySelector('.flex') || path).append(trigger);
    let dialog;
    function sync() {
        const stem = filename();
        const disabled = !stem || !!form.querySelector('#studiosCollapsible.hide, #fldPremiereDate.hide');
        if (trigger.disabled !== disabled) trigger.disabled = disabled;
        if (dialog?.open && (trigger.disabled || dialog.dataset.stem !== stem)) dialog.close();
    }
    trigger.onclick = async () => {
        const stem = filename();
        if (!stem || dialog?.open) return;
        const panel = document.createElement('dialog');
        dialog = panel;
        panel.dataset.stem = stem;
        panel.className = 'mtk-smart';
        panel.setAttribute('aria-labelledby', 'mtk-smart-heading');
        panel.innerHTML = `
            <h2 id="mtk-smart-heading">Smart Fill</h2>
            <p class="mtk-source" dir="auto"></p>
            <div class="mtk-pair">
                <label>Studio to add
                    <input class="mtk-studio" type="text" list="mtk-studio-options" placeholder="Leave unchanged" disabled>
                    <datalist id="mtk-studio-options"></datalist>
                    <small class="mtk-studio-hint" role="status">Checking library…</small>
                </label>
                <label>Release date and year
                    <select class="mtk-date" disabled></select>
                    <small class="mtk-date-hint"></small>
                </label>
            </div>
            <label class="mtk-title-label">
                <input type="checkbox" class="mtk-use-title" checked> Set Title and Sort title
            </label>
            <input class="mtk-title" aria-label="Title and Sort title" type="text" disabled>
            <footer>
                <button type="button" class="mtk-smart-cancel">Cancel</button>
                <button type="button" class="mtk-smart-apply" disabled>Apply to editor</button>
            </footer>`;
        const get = selector => panel.querySelector(selector);
        const studio = get('.mtk-studio');
        const date = get('.mtk-date');
        const title = get('.mtk-title');
        const useTitle = get('.mtk-use-title');
        const apply = get('.mtk-smart-apply');
        const cancel = get('.mtk-smart-cancel');
        get('.mtk-source').textContent = stem;
        cancel.onclick = () => panel.close();
        panel.onclose = () => {
            panel.remove();
            if (trigger.isConnected && dialog === panel) trigger.focus();
        };
        const owner = form.closest('dialog, .formDialog');
        const dismiss = () => panel.close();
        owner?.addEventListener('close', dismiss);
        panel.addEventListener('close', () => owner?.removeEventListener('close', dismiss), {once:true});
        document.body.append(panel);
        panel.showModal();

        const dates = filenameDates(stem);
        date.add(new Option('Leave unchanged', ''));
        for (const [index, choice] of dates.entries()) {
            date.add(new Option(choice.iso, String(index)));
        }
        if (dates.length === 1) date.value = '0';
        get('.mtk-date-hint').textContent = dates.length === 0 ? 'No valid date found.'
            : dates.length > 1 ? 'Multiple possible dates. Choose one or skip.' : 'Year follows the release date.';

        let names = currentStudios(list);
        let offline = false;
        let timer;
        try {
            const timeout = new Promise((_, reject) => { timer = setTimeout(reject, 3000); });
            names = names.concat(await Promise.race([studioNames(api), timeout]));
        } catch {
            offline = true;
        } finally {
            clearTimeout(timer);
        }
        const valid = () => panel.open && form.isConnected && filename() === stem;
        if (!valid()) return panel.close();
        let studioEdited = false;
        let titleEdited = false;
        let suggestion;
        const choice = () => dates[date.value];
        function update() {
            if (!titleEdited) title.value = suggestion.titleFor(studio.value.trim());
            title.disabled = !useTitle.checked;
            apply.disabled = useTitle.checked ? !title.value.trim() : !choice() && !studio.value.trim();
        }
        function suggest() {
            suggestion = suggestFilename(stem, names, choice(), form.querySelector('#txtPath').value);
            const match = suggestion.studio;
            if (!studioEdited) studio.value = match?.name || '';
            get('#mtk-studio-options').replaceChildren(...suggestion.candidates.map(c => new Option(c.name, c.name)));
            get('.mtk-studio-hint').textContent = (offline ? 'Library lookup unavailable. ' : '') +
                (match?.known ? 'Library match. ' : match ? 'Suggested from filename. ' : '') +
                'Clear to skip. Existing studios stay.';
            update();
        }
        studio.disabled = false;
        date.disabled = !dates.length;
        date.onchange = suggest;
        studio.oninput = () => {
            studioEdited = true;
            get('.mtk-studio-hint').textContent = 'Clear to skip. Existing studios stay.';
            update();
        };
        title.oninput = () => { titleEdited = true; update(); };
        useTitle.onchange = update;
        suggest();
        apply.onclick = () => {
            if (!valid() || apply.disabled) return;
            function fill(field, value) {
                field.value = value;
                field.dispatchEvent(new Event('input', { bubbles: true }));
                field.dispatchEvent(new Event('change', { bubbles: true }));
            }
            if (useTitle.checked) {
                fill(form.querySelector('#txtName'), title.value);
                fill(form.querySelector('#txtSortName'), title.value);
            }
            if (choice()) {
                fill(release, choice().iso);
                fill(year, choice().iso.slice(0, 4));
            }
            addStudio(list, studio.value.trim());
            panel.close();
        };
    };
    return sync;
}
