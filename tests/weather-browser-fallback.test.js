'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { getWeatherDirect } = require('../public/weather-browser-fallback.js');

test('browser fallback translates valid Open-Meteo data into the server weather shape', async () => {
    const old = global.fetch;
    const seen = [];
    const geo = { results: [{ name: 'College Station', admin1: 'Texas', country: 'United States', latitude: 30.628, longitude: -96.334 }] };
    const forecast = { timezone: 'America/Chicago', current: { temperature_2m: 57.8, weather_code: 0, is_day: 1, apparent_temperature: 54.9 }, daily: { time: ['2026-12-01'], temperature_2m_max: [67.9], temperature_2m_min: [41.6], weather_code: [3], precipitation_probability_max: [0] } };
    global.fetch = async (url) => { seen.push(url); return { ok: true, json: async () => seen.length === 1 ? geo : forecast }; };
    try {
        const weather = await getWeatherDirect('College Station');
        assert.equal(weather.current.temperatureF, 57.8);
        assert.equal(weather.location.city, 'College Station');
        assert.equal(weather.forecast.length, 1);
        assert.equal(weather.forecast[0].highF, 67.9);
        assert.match(seen[0], /^https:\/\/geocoding-api\.open-meteo\.com/);
        assert.match(seen[1], /^https:\/\/api\.open-meteo\.com/);
        assert.match(seen[1], /temperature_unit=fahrenheit/);
    } finally { global.fetch = old; }
});

test('browser fallback rejects malformed cities before making a request', async () => {
    await assert.rejects(getWeatherDirect('<script>'), /valid city/i);
});
