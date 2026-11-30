'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

let route;
const original = Module._load;
Module._load = function (name, parent, isMain) {
    if (name === 'express') return { Router() { return { get(path, handler) { route = handler; } }; } };
    return original.apply(this, arguments);
};
const weather = require('../routes/weather');
Module._load = original;
const { normalizeCity, getWeather, cache } = weather._testing;

const geo = { results: [{ name: 'College Station', admin1: 'Texas', country: 'United States', latitude: 30.628, longitude: -96.334 }] };
const forecast = {
    timezone: 'America/Chicago',
    current: { temperature_2m: 88, apparent_temperature: 91, relative_humidity_2m: 60,
        wind_speed_10m: 7, precipitation: 0, weather_code: 1, is_day: 1, time: '2026-11-29T12:00' },
    daily: { time: ['2026-11-29', '2026-11-30', '2026-12-01'],
        temperature_2m_max: [90, 80, 75], temperature_2m_min: [64, 60, 53],
        precipitation_probability_max: [10, 20, 35], weather_code: [1, 2, 61] }
};
function response() {
    return { statusCode: 200, headers: {}, data: null,
        status(status) { this.statusCode = status; return this; },
        set(name, val) { this.headers[name] = val; return this; },
        json(value) { this.data = value; return this; } };
}

test('normalizes valid location names and defaults to College Station', () => {
    assert.equal(normalizeCity(undefined), 'College Station');
    assert.equal(normalizeCity('  New   York  '), 'New York');
    for (const bad of ['a', 'x'.repeat(61), '<script>', 'Austin&admin=true', ['Austin'], '']) {
        assert.throws(() => normalizeCity(bad));
    }
});

test('converts Open-Meteo responses into bounded weather data', async () => {
    const requested = [];
    const data = await getWeather('College Station', async (url) => {
        requested.push(new URL(url));
        return requested.length === 1 ? geo : forecast;
    });
    assert.equal(requested.length, 2);
    assert.equal(requested[0].hostname, 'geocoding-api.open-meteo.com');
    assert.equal(requested[1].searchParams.get('forecast_days'), '3');
    assert.equal(data.current.temperatureF, 88);
    assert.equal(data.forecast.length, 3);
    assert.equal(data.forecast[2].precipitationChancePercent, 35);
});

test('returns 404 when a city cannot be geocoded', async () => {
    await assert.rejects(getWeather('Nowhere', async () => ({ results: [] })), error => error.status === 404);
});

test('rejects incomplete upstream forecast', async () => {
    let calls = 0;
    await assert.rejects(getWeather('College Station', async () => (++calls === 1 ? geo : { current: {} })),
        error => error.status === 502);
});

test('returns 400 on invalid city without requesting upstream data', async () => {
    const res = response();
    await route({ query: { city: '<bad>' } }, res);
    assert.equal(res.statusCode, 400);
});

test('weather endpoint returns 502 on upstream fetch failure', async () => {
    const old = global.fetch;
    global.fetch = async () => { throw new Error('upstream offline'); };
    try {
        cache.clear();
        const res = response();
        await route({ query: {city:'Austin'} }, res);
        assert.equal(res.statusCode, 502);
        assert.match(res.data.message, /temporarily unavailable/i);
    } finally { global.fetch = old; }
});

test('endpoint caches successful results to reduce API traffic', async () => {
    const old = global.fetch;
    let calls = 0;
    global.fetch = async () => ({ ok: true, json: async () => (++calls === 1 ? geo : forecast) });
    try {
        cache.clear();
        const a = response(); const b = response();
        await route({ query: {city:'College Station'} }, a);
        await route({ query: {city:'college station'} }, b);
        assert.equal(a.statusCode, 200);
        assert.equal(b.statusCode, 200);
        assert.equal(calls, 2);
        assert.deepEqual(a.data, b.data);
    } finally { global.fetch = old; cache.clear(); }
});
