'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { weatherCondition, recommendationTheme, pickWeatherDrink, weatherIcon, formatForecast, mountKioskWeather } = require('../public/kiosk-weather');
const installer = require('../install-kiosk-weather');

const menu = [
    { id: 1, name: 'Classic Milk Tea', category: 'Milk Tea' },
    { id: 2, name: 'Mango Fruit Tea', category: 'Fruit Tea' },
    { id: 3, name: 'Brown Sugar Boba', category: 'Specials' }
];

test('hot weather recommends an actual fruit tea', () => {
    const pick = pickWeatherDrink(menu, { temperatureF: 94, weatherCode: 0 });
    assert.equal(pick.item.id, 2);
    assert.match(pick.theme.label, /Refreshing/);
});

test('cold weather recommends a tea and hot rainy days recommend a refreshing drink', () => {
    assert.equal(pickWeatherDrink(menu, {temperatureF:44, weatherCode:0}).item.id, 1);
    assert.equal(pickWeatherDrink(menu, {temperatureF:85, weatherCode:61}).item.id, 2);
});

test('mild weather prefers classic or brown sugar drinks', () => {
    assert.equal(pickWeatherDrink(menu, {temperatureF: 68, weatherCode: 2}).item.id, 3);
});

test('recommendations never invent a menu item', () => {
    const items = [{ id: 'only', name: 'House Special', category: 'Specials' }];
    assert.equal(pickWeatherDrink(items, { temperatureF: 99, weatherCode: 0 }).item.id, 'only');
    assert.equal(pickWeatherDrink([], { temperatureF: 99, weatherCode: 0 }), null);
    assert.equal(pickWeatherDrink(items, null), null);
    assert.equal(recommendationTheme({temperatureF: NaN}), null);
});

test('weather codes have readable conditions', () => {
    assert.equal(weatherCondition(0), 'Clear skies');
    assert.equal(weatherCondition(63), 'Rainy');
    assert.equal(weatherCondition(95), 'Stormy');
    assert.equal(weatherIcon(85), '❄️');
});

test('three-day forecast creates readable day and temperature summaries', () => {
    const summary = formatForecast([
        {date: '2026-11-29', highF: 90, lowF: 65},
        {date: '2026-11-30', highF: 75, lowF: 50},
        {date: '2026-12-01', highF: 68, lowF: 44}
    ]);
    assert.match(summary, /Sun 90°\/65°/);
    assert.match(summary, /Mon 75°\/50°/);
    assert.match(summary, /Tue 68°\/44°/);
    assert.equal(formatForecast([]), '');
    assert.equal(formatForecast([ { date: 'invalid', highF: 0, lowF: 0 } ]), '');
});

test('installer adds a public API without changing the protected endpoint' , () => {
    const original = "app.use('/api/weather', requireAuth, require('./routes/weather'));";
    const result = installer.patchIndex(original);
    assert.match(result, /app\.use\('\/api\/kiosk\/weather', require\('\.\/routes\/weather'\)\)/);
    assert.match(result, /app\.use\('\/api\/weather', requireAuth/);
    assert.equal(installer.patchIndex(result), result);
});

test('installer inserts weather widget, script, and events once', () => {
    const html = '<link rel="stylesheet" href="kiosk.css">\n            <nav class="categories"\n<script src="kiosk.js"></script>';
    const js = '    renderCategories();\n    renderMenu();\n    renderOrder();\n}\n\nloadMenu();\n';
    const outHtml = installer.patchKioskHtml(html);
    const outJs = installer.patchKioskJs(js);
    assert.match(outHtml, /id="kiosk-weather-form"/);
    assert.match(outHtml, /kiosk-weather\.css/);
    assert.match(outHtml, /kiosk-weather\.js/);
    assert.match(outJs, /kiosk:menu-ready/);
    assert.match(outJs, /kiosk:weather-customize/);
    assert.equal(installer.patchKioskHtml(outHtml), outHtml);
    assert.equal(installer.patchKioskJs(outJs), outJs);
});

test('portal no longer advertises redundant weather page', () => {
    const html = '<button class="interface-button" onclick="location.href=\'kiosk.html\'">Kiosk</button>\n' +
        '            <button class="interface-button"\n' +
        '                    onclick="location.href=\'weather.html\'">\n' +
        '                Weather &amp; Tea\n' +
        '                <span class="arrow">→</span>\n' +
        '            </button>\n';
    const updated = installer.patchPortal(html);
    assert.match(updated, /kiosk\.html/);
    assert.doesNotMatch(updated, /weather\.html/);
    assert.equal(installer.patchPortal(updated), updated);
});

test('installer validates all files before writing anything', () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'kiosk-weather-test-'));
    try {
        fs.mkdirSync(path.join(folder, 'public'));
        fs.writeFileSync(path.join(folder, 'index.js'), "app.use('/api/weather', requireAuth, require('./routes/weather'));");
        fs.writeFileSync(path.join(folder, 'public', 'index.html'), 'portal');
        fs.writeFileSync(path.join(folder, 'public', 'kiosk.html'), 'bad version');
        fs.writeFileSync(path.join(folder, 'public', 'kiosk.js'), 'bad version');
        assert.throws(() => installer.install(folder), /Could not find expected/);
        assert.equal(fs.readFileSync(path.join(folder, 'index.js'), 'utf8'), "app.use('/api/weather', requireAuth, require('./routes/weather'));");
        assert.equal(fs.existsSync(path.join(folder, 'index.js.kiosk-weather-backup')), false);
    } finally {
        fs.rmSync(folder, { recursive: true, force: true });
    }
});


test('weather widget opens the existing customizer for a menu-backed drink', async () => {
    const savedDocument = global.document;
    const savedFetch = global.fetch;
    const ids = ['kiosk-weather-form', 'kiosk-weather-city', 'kiosk-weather-search',
        'kiosk-weather-status', 'kiosk-weather-pick', 'kiosk-weather-description',
        'kiosk-weather-customize', 'kiosk-weather-chip', 'kiosk-weather-outlook'];
    const elements = Object.fromEntries(ids.map(id => [id, {
        value: id === 'kiosk-weather-city' ? 'College Station' : '',
        hidden: id === 'kiosk-weather-customize', disabled: false,
        textContent: '', listeners: {}, addEventListener(event, fn) { this.listeners[event] = fn; }
    }]));
    const events = {};
    const dispatched = [];
    global.document = {
        getElementById: id => elements[id],
        addEventListener: (name, fn) => { events[name] = fn; },
        dispatchEvent: event => { dispatched.push(event); }
    };
    global.fetch = async () => ({
        ok: true,
        async json() { return { location: { city: 'College Station' },
            current: { temperatureF: 92, weatherCode: 0 },
            forecast: [{date: '2026-11-29', highF: 93, lowF: 67}] }; }
    });
    try {
        mountKioskWeather();
        events['kiosk:menu-ready']({ detail: { items: menu } });
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(elements['kiosk-weather-status'].textContent, 'College Station: 92°F · Clear skies');
        assert.match(elements['kiosk-weather-outlook'].textContent, /Three-day outlook/);
        assert.equal(elements['kiosk-weather-outlook'].hidden, false);
        assert.equal(elements['kiosk-weather-customize'].hidden, false);
        assert.match(elements['kiosk-weather-customize'].textContent, /Mango Fruit Tea/);
        elements['kiosk-weather-customize'].listeners.click();
        assert.equal(dispatched.at(-1).type, 'kiosk:weather-customize');
        assert.equal(dispatched.at(-1).detail.itemId, 2);
    } finally {
        global.document = savedDocument;
        global.fetch = savedFetch;
    }
});

test('weather service outage preserves ordering and reports a helpful message', async () => {
    const oldDocument = global.document;
    const oldFetch = global.fetch;
    const ids = ['kiosk-weather-form', 'kiosk-weather-city', 'kiosk-weather-search',
        'kiosk-weather-status', 'kiosk-weather-pick', 'kiosk-weather-description',
        'kiosk-weather-customize', 'kiosk-weather-chip', 'kiosk-weather-outlook'];
    const elements = Object.fromEntries(ids.map(id => [id, {
        value: id === 'kiosk-weather-city' ? 'College Station' : '',
        hidden: true, listeners: {}, addEventListener(event, fn) { this.listeners[event] = fn; }
    }]));
    global.document = {
        getElementById: id => elements[id], addEventListener() {}, dispatchEvent() {}
    };
    global.fetch = async () => { throw new Error('Service down'); };
    try {
        mountKioskWeather();
        await new Promise(resolve => setImmediate(resolve));
        assert.match(elements['kiosk-weather-status'].textContent, /still order normally/);
        assert.equal(elements['kiosk-weather-customize'].hidden, true);
    } finally {
        global.document = oldDocument;
        global.fetch = oldFetch;
    }
});

test('installer preserves Windows CRLF files and remains idempotent', () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'kiosk-weather-crlf-'));
    const pub = path.join(folder, 'public');
    fs.mkdirSync(pub);
    const fixtures = {
        'index.js': "app.use('/api/weather', requireAuth, require('./routes/weather'));\n",
        'public/index.html': '<button class="interface-button" onclick="location.href=\'kiosk.html\'">Kiosk</button>\n',
        'public/kiosk.html': '<link rel="stylesheet" href="kiosk.css">\n            <nav class="categories"\n<script src="kiosk.js"></script>\n',
        'public/kiosk.js': '    renderCategories();\n    renderMenu();\n    renderOrder();\n}\n\nloadMenu();\n'
    };
    try {
        for (const [relative, content] of Object.entries(fixtures)) {
            fs.writeFileSync(path.join(folder, relative), content.replace(/\n/g, '\r\n'));
        }
        assert.equal(installer.install(folder, true).length, 3); // portal already has no Weather button
        assert.equal(installer.install(folder).length, 3);
        assert.equal(installer.install(folder).length, 0);
        const weatherHtml = fs.readFileSync(path.join(pub, 'kiosk.html'), 'utf8');
        assert.match(weatherHtml, /kiosk-weather-form/);
        assert.match(weatherHtml, /\r\n/);
        assert.equal(fs.existsSync(path.join(pub, 'kiosk.html.kiosk-weather-backup')), true);
    } finally {
        fs.rmSync(folder, { recursive: true, force: true });
    }
});
