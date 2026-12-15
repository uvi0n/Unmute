    let badgeTimer = null;
    function scheduleBadges() {
        if (badgeTimer) return;
        badgeTimer = setTimeout(() => {
            badgeTimer = null;
            try { refreshBadges(); } catch (e) { console.error('[F_ckCensor] значки:', e && e.message); }
        }, 300);
    }
    window.__fkcBadgesRefresh = scheduleBadges;

    (function startBadges() {
        if (!document.body) return setTimeout(startBadges, 200);
        new MutationObserver((mutations) => {
            // Свои значки не перезапускают обход
            // Пункт «Подменить трек» нужен сразу, пока меню открыто
            if (mutations.some((mu) => mu.addedNodes.length)) {
                try { injectTrackMenus(); injectAlbumMenus(); injectPlaylistMenus(); injectUncensoredButton(); } catch (e) { console.error('[F_ckCensor] меню:', e && e.message); }
            }
            if (mutations.every((mu) => [...mu.addedNodes, ...mu.removedNodes].every((n) => n.nodeType === 1 && n.hasAttribute && n.hasAttribute(BADGE_ATTR)) && mu.type === 'childList')) return;
            scheduleBadges();
        }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
        scheduleBadges();
    })();

