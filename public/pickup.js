// Order status board. Shows EVERY order that is being made or is ready, for a
// separate screen in the lobby. It reads order numbers and stages from the
// server and nothing else. Nothing here uses sound.
(function () {
    'use strict';

    const STATUS_URL = '/api/order-status';
    const POLL_MS = 3000;
    const HIGHLIGHT_MS = 30000;
    const FAILURES_BEFORE_WARNING = 2;

    const preparingList = document.getElementById('preparing-list');
    const readyList = document.getElementById('ready-list');
    const preparingEmpty = document.getElementById('preparing-empty');
    const readyEmpty = document.getElementById('ready-empty');
    const nowReady = document.getElementById('now-ready');
    const connection = document.getElementById('connection');

    let previousReady = null;      // ready numbers at the last check; null before the first
    const highlightUntil = new Map();
    let bannerKey = '';
    let failures = 0;

    function make(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    // Keeps one tile per order and only touches what changed, so tiles do not
    // flicker or restart their animation every time the board refreshes.
    function syncTiles(list, ids) {
        const wanted = ids.map(String);
        const current = new Map();

        [...list.children].forEach(node => current.set(node.dataset.id, node));
        current.forEach((node, id) => {
            if (!wanted.includes(id)) node.remove();
        });

        wanted.forEach((id, index) => {
            let node = current.get(id);

            if (!node) {
                node = make('li', 'tile');
                node.dataset.id = id;

                const number = make('span', '', '#' + id);
                number.setAttribute('translate', 'no');
                node.append(number);
            }

            if (list.children[index] !== node) {
                list.insertBefore(node, list.children[index] || null);
            }
        });
    }

    function updateBanner(ids) {
        const key = ids.join(',');
        if (key === bannerKey) return;
        bannerKey = key;

        if (ids.length === 0) {
            nowReady.hidden = true;
            nowReady.replaceChildren();
            return;
        }

        const numbers = make('span', '', ids.map(id => '#' + id).join('  '));
        numbers.setAttribute('translate', 'no');

        nowReady.replaceChildren(make('span', '', 'Now ready'), numbers);
        nowReady.hidden = false;
    }

    function render(orders) {
        const now = Date.now();

        const preparing = orders
            .filter(order => order.status === 'new' || order.status === 'preparing')
            .map(order => order.id)
            .sort((a, b) => a - b);

        // The order that became ready most recently comes first.
        const ready = orders
            .filter(order => order.status === 'ready')
            .sort((a, b) => {
                const byTime = Date.parse(b.changedAt || 0) - Date.parse(a.changedAt || 0);
                return byTime || b.id - a.id;
            })
            .map(order => order.id);

        // Numbers that just became ready are highlighted. Orders that were
        // already ready when the page opened are shown, but not highlighted.
        if (previousReady !== null) {
            ready
                .filter(id => !previousReady.has(id))
                .forEach(id => highlightUntil.set(id, now + HIGHLIGHT_MS));
        }
        previousReady = new Set(ready);

        syncTiles(preparingList, preparing);
        syncTiles(readyList, ready);

        preparingEmpty.hidden = preparing.length > 0;
        readyEmpty.hidden = ready.length > 0;

        const highlighted = ready.filter(id => (highlightUntil.get(id) || 0) > now);

        [...readyList.children].forEach(node => {
            node.classList.toggle('is-new', highlighted.includes(Number(node.dataset.id)));
        });

        updateBanner(highlighted);
    }

    async function poll() {
        try {
            const response = await fetch(STATUS_URL, { cache: 'no-store' });
            if (!response.ok) throw new Error('The server answered ' + response.status);

            const data = await response.json();
            if (!Array.isArray(data.orders)) throw new Error('Unexpected answer');

            failures = 0;
            connection.hidden = true;
            render(data.orders);
        } catch (error) {
            failures += 1;

            // Say so plainly. A stale board that looks fine would be worse.
            if (failures >= FAILURES_BEFORE_WARNING) connection.hidden = false;
        }
    }

    poll();
    setInterval(poll, POLL_MS);
})();
