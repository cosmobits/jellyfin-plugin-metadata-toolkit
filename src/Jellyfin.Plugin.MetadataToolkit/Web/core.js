(function () {
    'use strict';

    // The Web client may reuse an API object when switching users. A wrapper
    // ties each open editor to the user and server that actually opened it.
    const sessions = new WeakMap();
    let active;
    function sameSession(api) {
        const record = sessions.get(api);
        if (!record || record !== active || record.client !== window.ApiClient) return false;
        const client = record.client;
        return client.getCurrentUserId() === record.userId && client.serverId() === record.serverId;
    }

    async function session() {
        const client = window.ApiClient;
        try {
            const userId = client?.getCurrentUserId();
            if (!userId) {
                active = null;
                return null;
            }
            if (!active || !sameSession(active.api)) {
                const api = Object.create(null);
                for (const key of ['getCurrentUserId', 'serverId', 'getItem', 'getJSON', 'getUrl',
                    'updateItem', 'getItemImageInfos', 'deleteItemImage']) {
                    api[key] = (...args) => {
                        if (!sameSession(api)) throw new Error('Session changed');
                        return client[key](...args);
                    };
                }
                active = { client, userId, serverId: client.serverId(), api, user: client.getCurrentUser() };
                sessions.set(api, active);
            }
            const { api, user } = active;
            const account = await user;
            return sameSession(api) && account.Id === userId && account.Policy?.IsAdministrator ? api : null;
        } catch {
            if (active?.client === client) active = null;
            return null;
        }
    }

    function filename(path) {
        if (typeof path !== 'string' || /^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return '';
        const name = path.split(/[\\/]/).pop();
        const dot = name.lastIndexOf('.');
        if (dot <= 0 || dot === name.length - 1) return '';
        const title = name.slice(0, dot);
        return title.trim() && !/^\.+$/.test(title) ? title : '';
    }

    async function images(api, id) {
        const list = await api.getItemImageInfos(id);
        if (!sameSession(api) || !Array.isArray(list)) throw new Error('Cannot verify artwork');
        return list.filter(image => image.ImageType !== 'Chapter');
    }

    function imageSignature(list) {
        return JSON.stringify(list.map(image => JSON.stringify([image.ImageType, image.ImageIndex,
            image.ImageTag, image.Path, image.Size, image.Width, image.Height])).sort());
    }

    async function removeImages(api, id, list) {
        // Delete high indexes first so removing one backdrop cannot renumber
        // another scheduled deletion. Never retry an ambiguous network failure.
        const ordered = [...list].sort((a, b) => (b.ImageIndex ?? 0) - (a.ImageIndex ?? 0));
        let removed = 0;
        for (const image of ordered) {
            if (!sameSession(api)) throw new Error('Session changed');
            if (!/^[A-Za-z]+$/.test(image.ImageType || '') || image.ImageType === 'Chapter') continue;
            try {
                await api.deleteItemImage(id, image.ImageType, image.ImageIndex);
                removed++;
            } catch {
                // Report partial completion and continue with the remaining artwork.
            }
        }
        return { removed, failed: list.length - removed };
    }

    function refresh() {
        for (const container of document.querySelectorAll('[is="emby-itemscontainer"]')) {
            container.notifyRefreshNeeded?.(true);
        }
        window.Events?.trigger?.(document, 'REFRESH_NEEDED');
    }

    const listeners = [];
    let scheduled = false;
    function schedule() {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
            scheduled = false;
            for (const listener of listeners) listener();
        });
    }
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });

    function observe(listener) {
        listeners.push(listener);
        schedule();
    }

    window.MetadataToolkit = Object.freeze({
        filename, session, sameSession, images, imageSignature, removeImages, refresh, observe
    });
})();
