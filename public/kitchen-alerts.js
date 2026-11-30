// Visual alert for the kitchen display (load after i18n.js). Nothing here uses sound.
//
// When a new order arrives, a banner appears at the top of the screen and the
// browser tab shows how many orders are waiting. That way staff who are deaf or
// hard of hearing, or who are busy with their backs turned, still see new
// orders, and nobody has to call out across the counter.
//
// It watches the kitchen's own order refresh, so it does not change kitchen.js.
(function () {
    const ORDERS_PATH = '/api/kitchen/orders';
    const originalFetch = window.fetch.bind(window);
    const baseTitle = document.title;

    let firstLoad = true;
    let shownKey = '';
    let banner = null;
    const acknowledged = new Set();

    const style = document.createElement('style');
    style.textContent = `
        .new-order-alert {
            position: fixed; top: 0.75rem; left: 50%; transform: translateX(-50%);
            z-index: 60; display: flex; align-items: center; flex-wrap: wrap;
            justify-content: center; gap: 0.75rem 1rem;
            width: min(44rem, calc(100vw - 1.5rem)); padding: 0.875rem 1.25rem;
            border: 4px solid #2e1a12; border-radius: 1rem;
            background: #f4b942; color: #2e1a12;
            font-size: 1.375rem; font-weight: 800; box-shadow: 0 8px 28px #0005;
        }
        .new-order-alert .alert-icon { width: 2rem; height: 2rem; flex: none; }
        .new-order-alert button {
            min-height: 3rem; padding: 0 1.5rem; border: 3px solid #2e1a12;
            border-radius: 999px; background: #2e1a12; color: #fff;
            font: inherit; font-size: 1.0625rem; cursor: pointer; touch-action: manipulation;
        }
        .new-order-alert button:focus-visible { outline: 4px solid #fff; outline-offset: 3px; }
        @media (prefers-reduced-motion: no-preference) {
            .new-order-alert { animation: alert-pulse 1.5s ease-in-out infinite; }
            @keyframes alert-pulse {
                0%, 100% { box-shadow: 0 8px 28px #0005, 0 0 0 0 rgb(244 185 66 / 0%); }
                50% { box-shadow: 0 8px 28px #0005, 0 0 0 0.75rem rgb(244 185 66 / 55%); }
            }
        }
    `;
    document.head.append(style);

    function make(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function hideBanner() {
        if (banner) banner.remove();
        banner = null;
        shownKey = '';
    }

    function showBanner(ids) {
        const key = ids.join(',');
        if (key === shownKey) return; // only announce again when something changes
        hideBanner();
        shownKey = key;

        banner = make('div', 'new-order-alert');
        banner.setAttribute('role', 'alert');

        const icon = make('span', 'alert-icon');
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML =
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" ' +
            'stroke-linecap="round" stroke-linejoin="round"><path d="M6 17h12l-1.5-2V11a4.5 ' +
            '4.5 0 0 0-9 0v4zM10 20h4"/></svg>';

        const numbers = make('span', '', ids.map(id => '#' + id).join(', '));
        numbers.setAttribute('translate', 'no');

        const gotIt = make('button', '', 'Got it');
        gotIt.type = 'button';
        gotIt.addEventListener('click', () => {
            ids.forEach(id => acknowledged.add(id));
            hideBanner();
        });

        banner.append(
            icon,
            make('span', '', ids.length === 1 ? 'New order' : 'New orders'),
            numbers,
            gotIt
        );
        document.body.append(banner);
    }

    function onOrders(orders) {
        const waiting = orders.filter(order => order.status === 'new');

        // Orders already waiting when the page opens are not "new" arrivals.
        if (firstLoad) {
            waiting.forEach(order => acknowledged.add(order.id));
            firstLoad = false;
        }

        const unseen = waiting
            .filter(order => !acknowledged.has(order.id))
            .map(order => order.id);

        document.title = (waiting.length > 0 ? '(' + waiting.length + ') ' : '') + baseTitle;

        if (unseen.length > 0) {
            showBanner(unseen);
        } else {
            hideBanner();
        }
    }

    // Watches the kitchen's order refresh without changing it.
    window.fetch = async function (input, init) {
        const response = await originalFetch(input, init);

        try {
            const url = typeof input === 'string' ? input : input.url;
            const method = (init && init.method) || (input && input.method) || 'GET';
            const isOrders = new URL(url, location.href).pathname === ORDERS_PATH;

            if (isOrders && method.toUpperCase() === 'GET' && response.ok) {
                response.clone().json().then(data => {
                    if (Array.isArray(data.orders)) onOrders(data.orders);
                }).catch(() => {});
            }
        } catch (error) { /* never let this get in the way of the kitchen */ }

        return response;
    };
})();
