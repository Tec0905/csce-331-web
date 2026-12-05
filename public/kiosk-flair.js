/* Boba buddy reactions. Decorative only: never touches order logic or focus. */
(function () {
    'use strict';
    var hero = document.getElementById('boba-hero');
    if (!hero) return;
    var svg = hero.querySelector('.bb-svg');
    var calm = window.matchMedia('(prefers-reduced-motion: reduce)');

    function play(cls, ms) {
        svg.classList.remove('is-squish', 'is-hop');
        void svg.getBoundingClientRect(); /* restart the animation */
        svg.classList.add(cls);
        window.setTimeout(function () { svg.classList.remove(cls); }, ms);
    }

    function pop(count) {
        if (calm.matches) return;
        for (var i = 0; i < count; i++) {
            var p = document.createElement('span');
            p.className = 'bb-pop';
            p.style.setProperty('--dx', (Math.random() * 90 - 45).toFixed(0) + 'px');
            p.style.setProperty('--dy', (-30 - Math.random() * 40).toFixed(0) + 'px');
            p.style.animationDelay = (i * 55) + 'ms';
            p.addEventListener('animationend', function (e) { e.target.remove(); });
            hero.appendChild(p);
        }
    }

    /* Tap the cup: squish and a few pearls pop out. */
    hero.addEventListener('click', function () {
        play('is-squish', 520);
        pop(4);
    });

    /* Adding a drink makes the cup hop. */
    document.addEventListener('click', function (e) {
        if (e.target.closest && e.target.closest('.item-card .add-button, #customizer-submit')) {
            play('is-hop', 720);
            pop(3);
        }
    });

    /* Quiet nudge for an idle kiosk: a small hop every so often. */
    window.setInterval(function () {
        if (document.hidden || document.querySelector('dialog[open]')) return;
        play('is-hop', 720);
    }, 30000);
})();
