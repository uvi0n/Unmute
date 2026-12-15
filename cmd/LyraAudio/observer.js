    let badgeTimer = null;
    function scheduleBadges() {
        if (badgeTimer) return;
        badgeTimer = setTimeout(() => {
            badgeTimer = null;
            try { refreshBadges(); } catch (e) { console.error('[F_ckCensor] значки:', e && e.message); }
        }, 300);
    }
    window.__fkcBadgesRefresh = scheduleBadges;

    // Меню и быстрые действия сканируют весь документ. Не запускать четыре
    // сканирования из каждого пакета MutationObserver на горячем пути.
    let menuRefreshPending = false;
    function scheduleMenus() {
        if (menuRefreshPending) return;
        menuRefreshPending = true;
        let frame = null;
        let fallback = null;
        let completed = false;
        const run = () => {
            if (completed) return;
            completed = true;
            if (frame !== null) cancelAnimationFrame(frame);
            if (fallback !== null) clearTimeout(fallback);
            menuRefreshPending = false;
            try {
                injectTrackMenus();
                injectAlbumMenus();
                injectPlaylistMenus();
                injectUncensoredButton();
            } catch (e) {
                console.error('[F_ckCensor] меню:', e && e.message);
            }
        };
        // rAF is suspended when the window is hidden. Keep a single pending
        // timer so the menu still refreshes when the renderer can run again.
        frame = requestAnimationFrame(run);
        fallback = setTimeout(run, 80);
    }

    function isOwnMenuDecoration(node) {
        return node.nodeType === 1 && node.hasAttribute &&
            (node.hasAttribute(BADGE_ATTR) || node.hasAttribute('data-fkc-menuitem') ||
                node.hasAttribute('data-fkc-ugc-btn'));
    }

    (function startBadges() {
        if (!document.body) return setTimeout(startBadges, 200);
        new MutationObserver((mutations) => {
            if (mutations.some((mu) => Array.prototype.some.call(mu.addedNodes, (node) => !isOwnMenuDecoration(node)))) {
                scheduleMenus();
            }
            if (mutations.every((mu) => [...mu.addedNodes, ...mu.removedNodes].every((n) => n.nodeType === 1 && n.hasAttribute && n.hasAttribute(BADGE_ATTR)) && mu.type === 'childList')) return;
            scheduleBadges();
        }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
        scheduleMenus();
        scheduleBadges();
    })();

