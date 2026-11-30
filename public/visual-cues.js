// Visual cues for the customer kiosk (load after i18n.js). Nothing here uses sound.
//
// After an order is placed, this shows a large "Order placed" screen with the
// order number. It closes by itself after a short countdown, so a customer who
// walks away never leaves the kiosk blocked for the next person in line.
//
// The kiosk does NOT follow the order afterwards. Where the order is (preparing,
// ready) is shown for ALL customers on the separate order status board
// (pickup.html), on its own screen.
//
// It watches the kiosk's own order request and reads the server's answer, so it
// does not depend on the words on the page, and works in Spanish too.
(function () {
    const ORDERS_PATH = '/api/kiosk/orders';
    const AUTO_CLOSE_SECONDS = 30;
    const originalFetch = window.fetch.bind(window);

    // An earlier version remembered the last order here. Clear it away.
    try {
        sessionStorage.removeItem('trackedOrder');
    } catch (error) { /* storage blocked: nothing to clear */ }

    function make(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function numberSpan(text) {
        const span = make('span', '', text);
        span.setAttribute('translate', 'no');
        return span;
    }

    // A check mark inside the circle, drawn here so it needs no image file.
    function checkIcon() {
        const wrapper = make('div', 'confirm-icon');
        wrapper.setAttribute('aria-hidden', 'true');
        wrapper.innerHTML =
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
            'stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
        return wrapper;
    }

    function showConfirmation({ orderId, total }) {
        const dialog = make('dialog', 'confirm-dialog');
        dialog.setAttribute('role', 'alertdialog');
        dialog.setAttribute('aria-labelledby', 'confirm-title');
        dialog.setAttribute('aria-describedby', 'confirm-note');

        const heading = make('h2', '', 'Order placed!');
        heading.id = 'confirm-title';

        const totalLine = make('p', 'confirm-total');
        totalLine.append(make('span', '', 'Total'), ' ', numberSpan('$' + total));

        const note = make('p', 'confirm-note');
        note.id = 'confirm-note';
        note.append(
            make('span', '', 'Your order was sent to the kitchen.'),
            make('br'),
            make('strong', '', 'Watch the pickup screen for your number.')
        );

        // The countdown is for the eyes only; screen readers can use Done.
        const seconds = numberSpan(String(AUTO_CLOSE_SECONDS));
        const countdown = make('p', 'confirm-countdown');
        countdown.setAttribute('aria-hidden', 'true');
        countdown.append(make('span', '', 'Closing in'), ' ', seconds, ' ', make('span', '', 'seconds'));

        const done = make('button', 'confirm-done', 'Done');
        done.type = 'button';
        done.addEventListener('click', () => dialog.close());

        let remaining = AUTO_CLOSE_SECONDS;
        const timer = setInterval(() => {
            remaining -= 1;
            seconds.textContent = String(remaining);
            if (remaining <= 0) dialog.close();
        }, 1000);

        dialog.addEventListener('close', () => {
            clearInterval(timer);
            dialog.remove();
        });

        dialog.append(
            checkIcon(),
            heading,
            make('p', 'confirm-label', 'Your order number'),
            numberSpan('#' + orderId),
            totalLine,
            note,
            countdown,
            done
        );

        // The number is the point of this screen, so it gets the big style.
        dialog.children[3].className = 'confirm-number';

        document.body.append(dialog);
        dialog.showModal();
    }

    // Watches the kiosk's order request without changing it.
    window.fetch = async function (input, init) {
        const response = await originalFetch(input, init);

        try {
            const url = typeof input === 'string' ? input : input.url;
            const method = (init && init.method) || (input && input.method) || 'GET';
            const isOrder = new URL(url, location.href).pathname === ORDERS_PATH;

            if (isOrder && method.toUpperCase() === 'POST' && response.status === 201) {
                response.clone().json().then(showConfirmation).catch(() => {});
            }
        } catch (error) { /* never let this get in the way of the order */ }

        return response;
    };
})();
