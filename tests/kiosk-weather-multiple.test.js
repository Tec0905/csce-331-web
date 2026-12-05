'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pickWeatherDrinks, mountKioskWeather } = require('../public/kiosk-weather');

const menu = [
    { id: 1, name: 'Classic Pearl Milk Tea', category: 'Milk Tea', price: 5.8 },
    { id: 2, name: 'Mango Green Tea', category: 'Fruit Tea', price: 5.8 },
    { id: 3, name: 'Tiger Boba', category: 'Specialty', price: 6.5, ingredients: ['Brown Sugar Syrup'] },
    { id: 4, name: 'Mango & Passion Fruit Tea', category: 'Fruit Tea', price: 6.25 },
    { id: 5, name: 'Peach Tea w/ Honey Jelly', category: 'Fruit Tea', price: 6.25 },
    { id: 6, name: 'Taro Pearl Milk Tea', category: 'Milk Tea', price: 6.25 },
    { id: 7, name: 'Hokkaido Pearl Milk Tea', category: 'Milk Tea', price: 6.25 },
    { id: 8, name: 'Classic Tea', category: 'Fruit Tea', price: 4.65 },
    { id: 9, name: 'Matcha Fresh Milk', category: 'Matcha', price: 6.25 }
];

test('hot weather returns three distinct menu-backed fruit drinks', () => {
    const picks = pickWeatherDrinks(menu, { temperatureF: 94, weatherCode: 0 });
    assert.deepEqual(picks.map(pick => pick.item.id), [2, 4, 5]);
    assert.equal(new Set(picks.map(pick => pick.item.id)).size, 3);
});

test('cold and rainy weather return three cozy menu-backed drinks', () => {
    for (const current of [
        { temperatureF: 44, weatherCode: 0 },
        { temperatureF: 85, weatherCode: 61 }
    ]) {
        assert.deepEqual(
            pickWeatherDrinks(menu, current).map(pick => pick.item.id),
            [1, 6, 7]
        );
    }
});

test('mild weather returns classic, brown-sugar, and matcha choices', () => {
    assert.deepEqual(
        pickWeatherDrinks(menu, { temperatureF: 68, weatherCode: 2 }).map(pick => pick.item.id),
        [3, 8, 9]
    );
});

test('the selector never invents drinks and returns fewer if fewer menu items exist', () => {
    const onlyOne = [{ id: 77, name: 'Existing House Drink', category: 'Specialty' }];
    const picks = pickWeatherDrinks(onlyOne, { temperatureF: 92, weatherCode: 0 });
    assert.equal(picks.length, 1);
    assert.equal(picks[0].item.id, 77);
    assert.deepEqual(pickWeatherDrinks([], { temperatureF: 92, weatherCode: 0 }), []);
    assert.deepEqual(pickWeatherDrinks(onlyOne, null), []);
});

test('kiosk displays three choices and opens the selected drink customizer', async () => {
    const oldDocument = global.document;
    const oldFetch = global.fetch;
    const oldCustomEvent = global.CustomEvent;
    const ids = ['kiosk-weather-form', 'kiosk-weather-city', 'kiosk-weather-search',
        'kiosk-weather-status', 'kiosk-weather-pick', 'kiosk-weather-description',
        'kiosk-weather-customize', 'kiosk-weather-recommendations',
        'kiosk-weather-chip', 'kiosk-weather-outlook'];
    const elements = Object.fromEntries(ids.map(id => [id, {
        value: id === 'kiosk-weather-city' ? 'College Station' : '',
        hidden: false, disabled: false, textContent: '', listeners: {}, children: [],
        addEventListener(event, fn) { this.listeners[event] = fn; },
        append(...nodes) { this.children.push(...nodes); },
        replaceChildren(...nodes) { this.children = nodes; }
    }]));
    const makeNode = tag => ({
        tagName: tag, className: '', type: '', textContent: '', children: [], listeners: {},
        setAttribute() {},
        addEventListener(event, fn) { this.listeners[event] = fn; },
        append(...nodes) { this.children.push(...nodes); }
    });
    const events = {};
    const dispatched = [];
    global.CustomEvent = class TestCustomEvent {
        constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
    };
    global.document = {
        getElementById: id => elements[id],
        createElement: makeNode,
        addEventListener: (name, fn) => { events[name] = fn; },
        dispatchEvent: event => { dispatched.push(event); }
    };
    global.fetch = async () => ({
        ok: true,
        async json() {
            return {
                location: { city: 'College Station' },
                current: { temperatureF: 92, weatherCode: 0 },
                forecast: []
            };
        }
    });
    try {
        mountKioskWeather();
        events['kiosk:menu-ready']({ detail: { items: menu } });
        await new Promise(resolve => setImmediate(resolve));
        const cards = elements['kiosk-weather-recommendations'].children;
        assert.equal(cards.length, 3);
        assert.equal(cards[0].children[0].textContent, 'Mango Green Tea');
        assert.equal(cards[1].children[0].textContent, 'Mango & Passion Fruit Tea');
        assert.equal(cards[2].children[0].textContent, 'Peach Tea w/ Honey Jelly');
        cards[1].children[2].listeners.click();
        assert.equal(dispatched.at(-1).type, 'kiosk:weather-customize');
        assert.equal(dispatched.at(-1).detail.itemId, 4);
    } finally {
        global.document = oldDocument;
        global.fetch = oldFetch;
        if (oldCustomEvent === undefined) delete global.CustomEvent;
        else global.CustomEvent = oldCustomEvent;
    }
});
