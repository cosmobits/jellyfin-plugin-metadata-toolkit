(function () {
    'use strict';

    const toolkit = window.MetadataToolkit;
    const editors = new WeakMap();

    function button(classes, text) {
        const element = document.createElement('button');
        element.type = 'button';
        element.className = 'emby-button raised ' + classes;
        element.textContent = text;
        return element;
    }

    function metadataEditor(form, api) {
        const reset = form.querySelector('.btnReset');
        const path = form.querySelector('#txtPath');
        const title = form.querySelector('#txtName');
        const sortTitle = form.querySelector('#txtSortName');
        if (!reset || !path || !title || !sortTitle) return;

        const fast = button('mtk-fast-reset formDialogFooterItem block', 'Fast Reset');
        fast.title = 'Reset metadata and fill Title and Sort title from the filename';
        reset.after(fast);
        reset.parentElement.classList.add('mtk-editor-footer');

        function filename() {
            if (!toolkit.sameSession(api) || reset.disabled || form.querySelector('#fldPath.hide')) return '';
            return toolkit.filename(path.value);
        }

        fast.addEventListener('click', () => {
            const name = filename();
            if (!name) return;
            // Jellyfin also resets internal data such as People, which is not read
            // back from the form. Delegate to its own handler before filling titles.
            reset.click();
            for (const field of [title, sortTitle]) {
                field.value = name;
                field.dispatchEvent(new Event('input', { bubbles: true }));
                field.dispatchEvent(new Event('change', { bubbles: true }));
            }
            title.scrollIntoView?.({ block: 'nearest' });
        });

        const syncSmartFill = form.querySelector('#listStudios') && bindSmartFill(form, api, filename);
        // The readonly path is filled asynchronously alongside the native lists.
        return () => {
            syncSmartFill?.();
            const disabled = !filename();
            if (fast.disabled !== disabled) fast.disabled = disabled;
        };
    }

    function imageEditor(dialog, api) {
        const toolbar = dialog.querySelector('#imagesContainer .first-imageEditor-buttons');
        const images = dialog.querySelector('#images');
        const backdrops = dialog.querySelector('#backdrops');
        const backdropSection = dialog.querySelector('#backdropsContainer');
        if (!toolbar || !images || !backdrops || !backdropSection) return;

        const remove = button('mtk-remove-all', 'Remove All');
        const cancel = button('mtk-image-cancel', 'Cancel');
        const confirm = button('mtk-image-confirm button-delete', 'Remove All');
        const actions = document.createElement('div');
        const status = document.createElement('div');
        status.className = 'mtk-image-status';
        status.setAttribute('role', 'status');
        actions.className = 'mtk-image-actions';
        actions.hidden = true;
        actions.append(cancel, confirm);
        toolbar.classList.add('mtk-image-toolbar');
        toolbar.append(remove);
        toolbar.after(status, actions);

        let busy = false;
        let preview;
        let retryId;

        // Jellyfin can leave hidden backdrop cards in the DOM after the last
        // backdrop is deleted. Only visible sections identify the active item.
        function currentId() {
            if (!dialog.isConnected || !toolkit.sameSession(api)) return;
            const cards = Array.from(images.querySelectorAll('.imageEditorCard'));
            if (!backdropSection.classList.contains('hide')) {
                cards.push(...backdrops.querySelectorAll('.imageEditorCard'));
            }
            if (!cards.length) return retryId;
            retryId = undefined;
            const id = cards[0].dataset.id;
            if (id && cards.every(card => card.dataset.id === id && card.dataset.serverid === api.serverId())) {
                return id;
            }
        }

        function sync() {
            const disabled = busy || !!preview || !currentId();
            if (remove.disabled !== disabled) remove.disabled = disabled;
        }

        function finish(message) {
            preview = undefined;
            busy = false;
            status.textContent = message;
            actions.hidden = true;
            toolbar.inert = images.inert = backdropSection.inert = false;
            sync();
            if (dialog.isConnected) (remove.disabled ? dialog.querySelector('.btnCancel') : remove)?.focus();
        }

        cancel.addEventListener('click', () => finish(''));

        remove.addEventListener('click', async () => {
            const id = currentId();
            if (busy || preview || !id) return;
            busy = true;
            toolbar.inert = images.inert = backdropSection.inert = true;
            sync();
            status.textContent = 'Checking images…';
            try {
                const [item, list] = await Promise.all([
                    api.getItem(api.getCurrentUserId(), id),
                    toolkit.images(api, id)
                ]);
                if (currentId() !== id || item.Id !== id) return finish('The item changed. Reopen Edit Images.');
                if (!list.length) {
                    clearCards();
                    return finish('No images to remove.');
                }
                preview = { id, signature: toolkit.imageSignature(list) };
                status.textContent = 'Permanently remove ' + list.length +
                    (list.length === 1 ? ' image' : ' images') + ' from “' + item.Name + '”? ' +
                    'This can delete local artwork files stored alongside the video.';
                busy = false;
                actions.hidden = false;
                cancel.focus();
            } catch {
                finish('Could not load images. Try again.');
            }
        });

        confirm.addEventListener('click', async () => {
            if (busy || !preview) return;
            const { id, signature } = preview;
            busy = true;
            actions.hidden = true;
            status.textContent = 'Removing images…';
            let started = false;
            try {
                if (currentId() !== id) return finish('The item changed. Reopen Edit Images.');
                const list = await toolkit.images(api, id);
                if (currentId() !== id || toolkit.imageSignature(list) !== signature) {
                    return finish('The images changed. Review them again before removing.');
                }
                started = true;
                const result = await toolkit.removeImages(api, id, list);
                const remaining = await toolkit.images(api, id);
                if (currentId() !== id) return finish('Reopen Edit Images to see the current images.');

                // Native image indexes shift after deletion. Do not leave any
                // stale delete or reorder buttons active, even on partial failure.
                clearCards();
                if (remaining.length) {
                    retryId = id;
                    const types = Array.from(new Set(remaining.map(image => image.ImageType))).join(', ');
                    finish('Removed ' + result.removed + '. Remaining images (' + remaining.length +
                        ') include ' + types + '. Retry Remove All or reopen Edit Images to review.');
                } else {
                    finish('Removed ' + list.length + (list.length === 1 ? ' image.' : ' images.'));
                }
            } catch {
                if (started && currentId() === id) clearCards();
                finish(started ? 'Could not verify removal. Reopen Edit Images to check the result.' :
                    'Could not verify the images. Nothing was removed.');
            } finally {
                if (started && toolkit.sameSession(api)) toolkit.refresh();
            }
        });

        function clearCards() {
            images.replaceChildren();
            backdrops.replaceChildren();
            backdropSection.classList.add('hide');
            retryId = undefined;
        }

        return sync;
    }

    // One binding per editor, including while permission checks are in flight.
    async function bind(root, initialize) {
        if (editors.has(root)) {
            editors.get(root)?.();
            return;
        }
        editors.set(root, null);
        const api = await toolkit.session();
        if (!api || !root.isConnected || !toolkit.sameSession(api)) return;
        const sync = initialize(root, api);
        editors.set(root, sync);
        sync?.();
    }

    toolkit.observe(() => {
        for (const form of document.querySelectorAll('form.editMetadataForm')) {
            bind(form, metadataEditor);
        }
        for (const toolbar of document.querySelectorAll('#imagesContainer .first-imageEditor-buttons')) {
            const dialog = toolbar.closest('.formDialog');
            if (dialog) bind(dialog, imageEditor);
        }
    });
})();
