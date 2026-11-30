// Accessibility features for the customer kiosk (load after i18n.js).
//   - High contrast: follows the system "more contrast" setting, with a toggle
//   - Review step before an order is placed, so a slip of the hand is caught
//   - Confirmation before the whole order is cleared
//   - A "View order" bar when the page is zoomed in and the order is below the menu
// It works with the kiosk page as it is. It does not change kiosk.js.
(function () {
    const CONTRAST_KEY = 'contrast';
    const root = document.documentElement;
    let contrastButton = null;

    function make(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    /* ---------- High contrast ---------- */

    function storedContrast() {
        try {
            return localStorage.getItem(CONTRAST_KEY);
        } catch (error) {
            return null;
        }
    }

    function systemWantsMoreContrast() {
        return Boolean(window.matchMedia) &&
            window.matchMedia('(prefers-contrast: more)').matches;
    }

    function setContrast(mode, remember) {
        root.dataset.contrast = mode;

        if (remember) {
            try {
                localStorage.setItem(CONTRAST_KEY, mode);
            } catch (error) { /* storage blocked: lasts for this page only */ }
        }

        if (contrastButton) {
            contrastButton.setAttribute('aria-pressed', String(mode === 'high'));
        }
    }

    // Applied straight away so the page never flashes the normal colors first.
    setContrast(storedContrast() || (systemWantsMoreContrast() ? 'high' : 'normal'), false);

    function buildContrastButton() {
        contrastButton = make('button', 'contrast-toggle', 'High contrast');
        contrastButton.type = 'button';
        contrastButton.setAttribute('aria-pressed', String(root.dataset.contrast === 'high'));
        contrastButton.addEventListener('click', () => {
            setContrast(root.dataset.contrast === 'high' ? 'normal' : 'high', true);
        });

        const group = document.querySelector('.header-end');
        const header = document.querySelector('header');

        if (group) {
            group.prepend(contrastButton);
        } else if (header) {
            header.append(contrastButton);
        } else {
            contrastButton.classList.add('contrast-floating');
            document.body.append(contrastButton);
        }
    }

    /* ---------- Confirmation pop-ups ---------- */

    // Resolves true if the person confirms, false if they go back or press Escape.
    function confirmDialog({ title, question, details, confirmText, cancelText }) {
        return new Promise(resolve => {
            const dialog = make('dialog', 'review-dialog');
            dialog.setAttribute('aria-labelledby', 'review-title');

            const body = make('div', 'review-body');
            const heading = make('h2', '', title);
            heading.id = 'review-title';
            body.append(heading, make('p', '', question));
            if (details) body.append(details);

            // "Go back" comes first, so it is the button focused when the pop-up
            // opens, and a stray Enter key cannot place the order.
            const cancel = make('button', 'review-cancel', cancelText);
            const confirm = make('button', 'review-confirm', confirmText);
            cancel.type = 'button';
            confirm.type = 'button';

            let confirmed = false;
            cancel.addEventListener('click', () => dialog.close());
            confirm.addEventListener('click', () => {
                confirmed = true;
                dialog.close();
            });

            dialog.addEventListener('close', () => {
                dialog.remove();
                resolve(confirmed);
            });

            const actions = make('div', 'review-actions');
            actions.append(cancel, confirm);
            dialog.append(body, actions);

            document.body.append(dialog);
            dialog.showModal();
        });
    }

    function text(selector, parent) {
        const node = parent.querySelector(selector);
        return node ? node.textContent.trim() : '';
    }

    // Copies the order from the page, so it is shown exactly as the customer
    // sees it, in the language they chose.
    function buildOrderSummary() {
        const wrapper = make('div');
        wrapper.setAttribute('translate', 'no');

        const list = make('ul', 'review-lines');

        document.querySelectorAll('#order-items .order-row').forEach(row => {
            const item = make('li', 'review-line');
            const choices = text('.order-item-choices', row);

            item.append(
                make('span', 'review-qty', text('.quantity', row) + ' ×'),
                make('span', 'review-name', text('.order-item-name', row)),
                make('span', 'review-price', text('.line-total', row))
            );

            if (choices) item.append(make('span', 'review-choices', choices));

            list.append(item);
        });

        const total = make('div', 'review-total');
        total.append(
            make('span', '', 'Total'),
            make('span', '', document.getElementById('total').textContent.trim())
        );

        wrapper.append(list, total);
        return wrapper;
    }

    function reviewOrder() {
        return confirmDialog({
            title: 'Review your order',
            question: 'Is everything correct?',
            details: buildOrderSummary(),
            confirmText: 'Place order',
            cancelText: 'Go back'
        });
    }

    function confirmClear() {
        return confirmDialog({
            title: 'Clear your order?',
            question: 'This removes every drink from your order.',
            confirmText: 'Yes, clear it',
            cancelText: 'Keep my order'
        });
    }

    function hasDrinks() {
        return document.querySelector('#order-items .order-row') !== null;
    }

    // Runs before the kiosk's own click handlers. After the person confirms, the
    // click is sent again with a flag so the kiosk handles it as usual.
    window.addEventListener('click', async event => {
        const target = event.target instanceof Element
            ? event.target.closest('#checkout, #clear-order')
            : null;

        if (!target || target.disabled) return;

        if (target.dataset.confirmed === 'true') {
            delete target.dataset.confirmed;
            return;
        }

        if (target.id === 'clear-order' && !hasDrinks()) return;

        event.preventDefault();
        event.stopImmediatePropagation();

        const confirmed = target.id === 'checkout'
            ? await reviewOrder()
            : await confirmClear();

        if (confirmed) {
            target.dataset.confirmed = 'true';
            target.click();
        }
    }, true);

    /* ---------- "View order" bar for zoomed-in layouts ---------- */

    function buildOrderBar() {
        const panel = document.querySelector('.order-panel');
        const totalElement = document.getElementById('total');

        if (!panel || !totalElement) return;

        panel.id = panel.id || 'order-panel';
        panel.tabIndex = -1;

        const bar = make('a', 'order-bar');
        const total = make('span', 'order-bar-total');
        bar.href = '#' + panel.id;
        bar.append(make('span', '', 'View order'), total);

        // Moves keyboard focus to the order, not just the screen position.
        bar.addEventListener('click', () => setTimeout(() => panel.focus(), 0));

        const sync = () => { total.textContent = totalElement.textContent.trim(); };
        new MutationObserver(sync).observe(totalElement, {
            childList: true,
            characterData: true,
            subtree: true
        });
        sync();

        document.body.append(bar);
    }

    function start() {
        buildContrastButton();
        buildOrderBar();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();
