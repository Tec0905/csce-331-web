'use strict';

// Run once from the root of the existing csce-331-web repository.
// Existing backend/API files stay intact; this only adds a public API mount,
// a kiosk widget, and a two-event adapter to the existing kiosk script.
const fs = require('node:fs');
const path = require('node:path');

const WEATHER_WIDGET = `            <section class="kiosk-weather" aria-labelledby="kiosk-weather-heading">
                <div class="kiosk-weather-header">
                    <div>
                        <p class="kiosk-weather-kicker">Weather-inspired drinks</p>
                        <h2 id="kiosk-weather-heading">Today's forecast, your next tea</h2>
                    </div>
                    <form id="kiosk-weather-form" class="kiosk-weather-form" role="search">
                        <label for="kiosk-weather-city">City</label>
                        <input id="kiosk-weather-city" name="city" type="text"
                               maxlength="60" value="College Station"
                               autocomplete="address-level2" required>
                        <button type="submit" id="kiosk-weather-search">Check weather</button>
                    </form>
                </div>
                <div class="kiosk-weather-contents">
                    <span id="kiosk-weather-chip" class="kiosk-weather-chip" aria-hidden="true">🌤️</span>
                    <div>
                        <p id="kiosk-weather-status" class="kiosk-weather-status"
                           role="status" aria-live="polite">Checking the weather…</p>
                        <p id="kiosk-weather-pick" class="kiosk-weather-pick">Your next favorite tea</p>
                        <p id="kiosk-weather-description" class="kiosk-weather-description">
                            Find a drink inspired by the weather.</p>
                        <button id="kiosk-weather-customize" class="kiosk-weather-customize"
                                type="button" hidden>Customize drink</button>
                    </div>
                </div>
                <div id="kiosk-weather-outlook" class="kiosk-weather-outlook"
                     aria-label="Three-day forecast" hidden></div>
                <p class="kiosk-weather-attribution">Forecast data: Open-Meteo · Suggestions use available menu drinks.</p>
            </section>

`;

const READY_EVENT = `    document.dispatchEvent(new CustomEvent('kiosk:menu-ready', {
        detail: { items: shop.items }
    }));`;
const CUSTOMIZE_LISTENER = `// The optional weather feature can open the normal drink customizer without
// changing the existing checkout/cart handling.
document.addEventListener('kiosk:weather-customize', event => {
    if (!shop || isPlacingOrder) return;
    const item = shop.items.find(option => option.id === event.detail?.itemId);
    if (item) openCustomizer(item);
});

`;

function ensureReplace(content, needle, replacement, name) {
    if (!content.includes(needle)) {
        throw new Error(`Could not find expected ${name}; inspect your current files before patching.`);
    }
    return content.replace(needle, replacement);
}

function patchKioskHtml(content) {
    let out = content;
    if (!out.includes('href="kiosk-weather.css"')) {
        out = ensureReplace(out, '<link rel="stylesheet" href="kiosk.css">',
            '<link rel="stylesheet" href="kiosk.css">\n    <link rel="stylesheet" href="kiosk-weather.css">',
            'kiosk stylesheet');
    }
    if (!out.includes('id="kiosk-weather-form"')) {
        out = ensureReplace(out, '            <nav class="categories"',
            `${WEATHER_WIDGET}            <nav class="categories"`, 'kiosk menu navigation');
    }
    if (!out.includes('src="kiosk-weather.js"')) {
        out = ensureReplace(out, '<script src="kiosk.js"></script>',
            '<script src="kiosk.js"></script>\n    <script src="kiosk-weather.js"></script>', 'kiosk script');
    }
    return out;
}

function patchKioskJs(content) {
    let out = content;
    if (!out.includes("'kiosk:menu-ready'")) {
        out = ensureReplace(out,
            '    renderCategories();\n    renderMenu();\n    renderOrder();',
            `    renderCategories();\n    renderMenu();\n    renderOrder();\n${READY_EVENT}`,
            'menu load event hook');
    }
    if (!out.includes("'kiosk:weather-customize'")) {
        // Match the single trailing initialization call, avoiding other loadMenu references.
        if (!/\nloadMenu\(\);\s*$/.test(out)) {
            throw new Error('Could not find trailing loadMenu() initialization.');
        }
        out = out.replace(/\nloadMenu\(\);\s*$/, `\n${CUSTOMIZE_LISTENER}loadMenu();\n`);
    }
    return out;
}

function patchIndex(content) {
    if (content.includes("app.use('/api/kiosk/weather'")) return content;
    const prepared = content.replace(
        '// Weather feature (P3SM-22/23/24); both endpoints require Google login.',
        '// Weather feature (P3SM-22/23/24): protected employee view plus public kiosk lookup.'
    );
    return ensureReplace(prepared,
        "app.use('/api/weather', requireAuth, require('./routes/weather'));",
        "// Public, read-only lookup for the Customer Kiosk (no staff login required).\n" +
        "app.use('/api/kiosk/weather', require('./routes/weather'));\n" +
        "// The existing internal weather API remains protected.\n" +
        "app.use('/api/weather', requireAuth, require('./routes/weather'));",
        'existing protected weather API route');
}

function patchPortal(content) {
    // Hide the redundant staff Portal Hub entry; keep standalone page files
    // available so existing links are not broken.
    const button = /\n\s*<button class="interface-button"\s+onclick="location\.href='weather\.html'">\s*Weather &amp; Tea\s*<span class="arrow">→<\/span>\s*<\/button>\s*/;
    return content.replace(button, '\n');
}

const TARGETS = [
    ['index.js', patchIndex],
    ['public/index.html', patchPortal],
    ['public/kiosk.html', patchKioskHtml],
    ['public/kiosk.js', patchKioskJs]
];

function install(root, dryRun = false) {
    const changes = TARGETS.map(([file, patch]) => {
        const full = path.join(root, file);
        const original = fs.readFileSync(full, 'utf8');
        // PowerShell/Git on Windows may provide CRLF working copies. Normalize
        // for matching, then restore the original line-ending convention.
        const isCRLF = original.includes('\r\n');
        const normalized = original.replace(/\r\n/g, '\n');
        const patched = patch(normalized);
        const updated = isCRLF ? patched.replace(/\n/g, '\r\n') : patched;
        return { file, full, original, updated, changed: original !== updated };
    });
    // No changes are written until ALL required files passed patch validation.
    for (const entry of changes) {
        if (!entry.changed) continue;
        if (!dryRun) {
            const backup = `${entry.full}.kiosk-weather-backup`;
            if (!fs.existsSync(backup)) fs.copyFileSync(entry.full, backup);
            fs.writeFileSync(entry.full, entry.updated, 'utf8');
        }
    }
    return changes.filter(x => x.changed).map(x => x.file);
}

if (require.main === module) {
    try {
        const root = process.cwd();
        const dryRun = process.argv.includes('--dry-run');
        const changed = install(root, dryRun);
        console.log((dryRun ? 'Would patch' : 'Patched') + ': ' + (changed.join(', ') || '(already installed)'));
        if (!dryRun) console.log('Next: node --test tests/kiosk-weather.test.js');
    } catch (error) {
        console.error('Weather integration was not installed:', error.message);
        process.exitCode = 1;
    }
}

module.exports = { patchKioskHtml, patchKioskJs, patchIndex, patchPortal, install };
