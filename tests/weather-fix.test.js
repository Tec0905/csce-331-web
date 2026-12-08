'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const { pickWeatherDrinks, recommendationTheme } = require('../public/kiosk-weather');
let weather;
const oldLoad = Module._load;
Module._load = function (id, parent, isMain) {
    if (id === 'express') return { Router: () => ({get() {}}) };
    return oldLoad.apply(this, arguments);
};
try { weather = require('../routes/weather'); }
finally { Module._load = oldLoad; }
const { getWeather } = weather._testing;

const menu = [
    {id: 1, name: 'Hot Matcha', category: 'Tea', availableHot: true},
    {id: 2, name: 'Mango Fruit Tea', category: 'Fruit Tea'},
    {id: 3, name: 'Classic Milk Tea', category: 'Milk Tea'},
    {id: 4, name: 'Strawberry Smoothie', category: 'Smoothie'},
    {id: 5, name: 'Hot Chocolate', category: 'Chocolate'},
    {id: 6, name: 'Hokkaido Milk Tea', category: 'Milk Tea'}
];
const ids = (temp, code) => pickWeatherDrinks(menu, {temperatureF:temp, weatherCode:code}).map(p => p.item.id);

test('cold days select hot menu products and teas, never smoothies or fruit tea', () => {
    const picks = ids(39, 0);
    assert.deepEqual(picks.slice(0, 2), [1, 5]);
    assert.equal(picks.length, 3);
    assert.ok(!picks.includes(2) && !picks.includes(4));
    assert.equal(recommendationTheme({temperatureF:39, weatherCode:0}).detail, "It's cold today. Try one of these warming teas!");
});
test('85F rainy days still recommend refreshments, not winter drinks', () => {
    const picks = ids(85, 61);
    assert.ok(picks.includes(2) && picks.includes(4));
    assert.ok(!picks.includes(1) && !picks.includes(5));
    assert.match(recommendationTheme({temperatureF:85, weatherCode:61}).label, /Refreshing/);
});
test('cold rainy days still take the cold path', () => {
    assert.equal(ids(40, 61)[0], 1);
    assert.equal(recommendationTheme({temperatureF:40, weatherCode:61}).kind, 'cold');
});
test('does not invent hot items when only cold-only drinks exist', () => {
    assert.deepEqual(pickWeatherDrinks(menu.filter(item => [2, 4].includes(item.id)),
        {temperatureF:35, weatherCode:3}), []);
});
const forecast = {timezone:'America/Chicago',current:{temperature_2m:40, weather_code:2, time:'2026-12-08T03:00'},
    daily:{time:['2026-12-08'],temperature_2m_max:[42],temperature_2m_min:[30],weather_code:[2]}};
test('ambiguous bare city refuses to silently pick the wrong state/country', async () => {
    const geo = {results:[
        {name:'Paris', admin1:'Texas', country:'United States', latitude:33.66, longitude:-95.55},
        {name:'Paris', admin1:'Ile-de-France', country:'France', latitude:48.85, longitude:2.35}
    ]};
    await assert.rejects(getWeather('Paris', async () => geo), error =>
        error.status === 409 && /City, State/.test(error.message));
});
test('city plus state abbreviation selects the correct matching coordinates', async () => {
    const urls = [];
    const geo = {results:[
        {name:'Paris', admin1:'Ile-de-France',country:'France',latitude:48.85,longitude:2.35},
        {name:'Paris', admin1:'Texas',country:'United States',latitude:33.66,longitude:-95.55}
    ]};
    const result = await getWeather('Paris, TX', async url => {
        urls.push(new URL(url)); return urls.length === 1 ? geo : forecast;
    });
    assert.equal(urls[0].searchParams.get('name'),'Paris');
    assert.equal(urls[0].searchParams.get('count'),'100');
    assert.equal(urls[1].searchParams.get('latitude'),'33.66');
    assert.equal(result.location.region,'Texas');
});


test('full state names also select the matching city result', async () => {
    const urls = [];
    const geo = {results:[
        {name:'Paris', admin1:'Ile-de-France', country:'France', latitude:48.85, longitude:2.35},
        {name:'Paris', admin1:'Texas', country:'United States', latitude:33.66, longitude:-95.55}
    ]};
    const result = await getWeather('Paris, Texas', async url => {
        urls.push(new URL(url));
        return urls.length === 1 ? geo : forecast;
    });
    assert.equal(urls[0].searchParams.get('name'), 'Paris');
    assert.equal(urls[1].searchParams.get('latitude'), '33.66');
    assert.equal(result.location.region, 'Texas');
});

test('a city with a mismatched state does not silently use another state', async () => {
    const geo = {results:[
        {name:'Paris', admin1:'Texas', country:'United States', latitude:33.66, longitude:-95.55},
        {name:'Paris', admin1:'Ile-de-France', country:'France', latitude:48.85, longitude:2.35}
    ]};
    await assert.rejects(getWeather('Paris, California', async () => geo),
        error => error.status === 404 && /City not found in California/i.test(error.message));
});
