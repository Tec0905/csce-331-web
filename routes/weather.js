'use strict';

const express = require('express');
const router = express.Router();

const CACHE_TTL_MS = 2 * 60 * 1000;
const cache = new Map();
const MAX_CACHE_ENTRIES = 30;
const DEFAULT_CITY = 'College Station';

class WeatherError extends Error {
    constructor(message, status = 502) {
        super(message);
        this.status = status;
    }
}

function normalizeCity(value) {
    if (value === undefined) return DEFAULT_CITY;
    if (typeof value !== 'string') throw new WeatherError('Enter a valid city.', 400);
    const city = value.trim().replace(/\s+/g, ' ');
    if (city.length < 2 || city.length > 60 || !/^[\p{L}\p{M}0-9 .,'-]+$/u.test(city)) {
        throw new WeatherError('City names must be 2–60 characters.', 400);
    }
    return city;
}

async function fetchJson(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000),
        headers: { Accept: 'application/json' } });
    if (!response.ok) throw new WeatherError('Weather service is temporarily unavailable.');
    return response.json();
}

function finiteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}


// Prevent silent selection of another state/country for ambiguous city names.
// Open-Meteo handles a qualifier like "Paris, Texas" or "Paris, France".
function selectPlace(city, places) {
    const name = city.split(',')[0].trim().toLocaleLowerCase();
    const exact = places.filter(place => typeof place.name === 'string' &&
        place.name.toLocaleLowerCase() === name);
    if (!city.includes(',') && exact.length > 1) {
        const placesFound = new Set(exact.map(p =>
            [String(p.admin1 || ''), String(p.country || '')].join('|').toLocaleLowerCase()));
        if (placesFound.size > 1) {
            throw new WeatherError('Multiple cities match. Enter City, State or City, Country (for example, Paris, Texas).', 409);
        }
    }
    return exact[0] || places[0] || null;
}

async function getWeather(city, request = fetchJson) {
    const geoURL = new URL('https://geocoding-api.open-meteo.com/v1/search');
    geoURL.search = new URLSearchParams({ name: city, count: '20', language: 'en', format: 'json' }).toString();
    const geo = await request(geoURL.toString());
    const places = Array.isArray(geo?.results) ? geo.results : [];
    // Prefer an exact city name, rather than an unrelated fuzzy match.
    const place = selectPlace(city, places);
    if (!place) throw new WeatherError('City not found. Try a different city.', 404);
    if (finiteNumber(place.latitude) === null || finiteNumber(place.longitude) === null) {
        throw new WeatherError('Invalid location returned by the weather service.');
    }

    const forecastURL = new URL('https://api.open-meteo.com/v1/forecast');
    forecastURL.search = new URLSearchParams({
        latitude: String(place.latitude), longitude: String(place.longitude),
        current: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,is_day',
        daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
        temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', precipitation_unit: 'inch',
        timezone: 'auto', forecast_days: '3'
    }).toString();
    const data = await request(forecastURL.toString());
    const current = data?.current;
    if (!current || finiteNumber(current.temperature_2m) === null ||
        finiteNumber(current.weather_code) === null ||
        !Array.isArray(data?.daily?.time) || !data.daily.time.length) {
        throw new WeatherError('Weather data is incomplete. Try again shortly.');
    }

    return {
        location: {
            city: String(place.name || city),
            region: String(place.admin1 || ''),
            country: String(place.country || ''),
            timezone: String(data.timezone || place.timezone || '')
        },
        current: {
            temperatureF: current.temperature_2m,
            feelsLikeF: finiteNumber(current.apparent_temperature),
            humidityPercent: finiteNumber(current.relative_humidity_2m),
            precipitationInches: finiteNumber(current.precipitation),
            windMph: finiteNumber(current.wind_speed_10m),
            weatherCode: current.weather_code,
            isDay: current.is_day === 1,
            time: String(current.time || '')
        },
        forecast: data.daily.time.slice(0, 3).map((date, i) => ({
            date,
            highF: finiteNumber(data.daily.temperature_2m_max?.[i]),
            lowF: finiteNumber(data.daily.temperature_2m_min?.[i]),
            precipitationChancePercent: finiteNumber(data.daily.precipitation_probability_max?.[i]),
            weatherCode: finiteNumber(data.daily.weather_code?.[i])
        })),
        updatedAt: new Date().toISOString(),
        source: 'Open-Meteo'
    };
}

router.get('/', async (req, res) => {
    let city;
    try {
        city = normalizeCity(req.query?.city);
        const key = city.toLocaleLowerCase();
        const cached = cache.get(key);
        if (cached && cached.expires > Date.now()) {
            res.set('Cache-Control', 'private, max-age=30');
            return res.json(cached.value);
        }
        const value = await getWeather(city);
        if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
        cache.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
        res.set('Cache-Control', 'private, max-age=30');
        return res.json(value);
    } catch (error) {
        const status = error instanceof WeatherError ? error.status : 502;
        if (status === 502) console.error('Weather API unavailable:', error.message);
        return res.status(status).json({ message: status === 502 ?
            'Weather service is temporarily unavailable. Please retry.' : error.message });
    }
});

module.exports = router;
module.exports._testing = { normalizeCity, getWeather, WeatherError, cache };
