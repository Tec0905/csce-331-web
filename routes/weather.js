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

function normalizePlaceText(value) {
    return String(value || '').normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

const US_STATES = Object.freeze({
    Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR',
    California: 'CA', Colorado: 'CO', Connecticut: 'CT', Delaware: 'DE',
    Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID',
    Illinois: 'IL', Indiana: 'IN', Iowa: 'IA', Kansas: 'KS',
    Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME', Maryland: 'MD',
    Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN', Mississippi: 'MS',
    Missouri: 'MO', Montana: 'MT', Nebraska: 'NE', Nevada: 'NV',
    'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM',
    'New York': 'NY', 'North Carolina': 'NC', 'North Dakota': 'ND',
    Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR', Pennsylvania: 'PA',
    'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD',
    Tennessee: 'TN', Texas: 'TX', Utah: 'UT', Vermont: 'VT',
    Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV',
    Wisconsin: 'WI', Wyoming: 'WY', 'District of Columbia': 'DC'
});

const STATE_ALIASES = Object.freeze(Object.entries(US_STATES).reduce((result, [name, code]) => {
    result[normalizePlaceText(name)] = name;
    result[code.toLowerCase()] = name;
    return result;
}, {}));

const COUNTRY_ALIASES = Object.freeze({
    us: 'united states',
    usa: 'united states',
    'united states of america': 'united states',
    uk: 'united kingdom',
    'u k': 'united kingdom'
});

function parseLocation(value) {
    const normalized = normalizeCity(value);
    const parts = normalized.split(',');
    const city = parts.shift().trim();
    const qualifier = parts.join(',').trim();

    if (city.length < 2) {
        throw new WeatherError('Enter a valid city name.', 400);
    }
    if (normalized.includes(',') && !qualifier) {
        throw new WeatherError('Enter a city, or a city followed by a state.', 400);
    }

    const state = qualifier ? STATE_ALIASES[normalizePlaceText(qualifier)] || null : null;
    return {
        city,
        state,
        country: qualifier && !state ? qualifier : null,
        qualifier
    };
}

function placeMatchesState(place, state) {
    const target = normalizePlaceText(state);
    const admin1 = normalizePlaceText(place.admin1);
    const admin1Code = normalizePlaceText(place.admin1_code).replace(/\s/g, '');
    const code = US_STATES[state];
    return admin1 === target || Boolean(code && admin1Code.endsWith(code.toLowerCase()));
}

function placeMatchesCountry(place, country) {
    const raw = normalizePlaceText(country);
    const target = COUNTRY_ALIASES[raw] || raw;
    const placeName = normalizePlaceText(place.country);
    const placeCode = normalizePlaceText(place.country_code).replace(/\s/g, '');
    return placeName === target || placeCode === raw.replace(/\s/g, '');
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
// Also enforce the optional state or country qualifier when one is supplied.
function selectPlace(location, places) {
    const exact = places.filter(place => typeof place.name === 'string' &&
        normalizePlaceText(place.name) === normalizePlaceText(location.city));

    if (location.state || location.country) {
        const matches = exact.filter(place => location.state
            ? placeMatchesState(place, location.state)
            : placeMatchesCountry(place, location.country));

        if (!matches.length) {
            throw new WeatherError(
                'City not found in ' + location.qualifier + '. Check the city and state, then try again.',
                404
            );
        }
        return matches[0];
    }

    if (exact.length > 1) {
        const distinctPlaces = new Set(exact.map(place =>
            [normalizePlaceText(place.admin1), normalizePlaceText(place.country)].join('|')
        ));
        if (distinctPlaces.size > 1) {
            throw new WeatherError(
                'Multiple cities match. Enter City, State or City, Country (for example, Houston, TX).',
                409
            );
        }
    }

    return exact[0] || places[0] || null;
}

async function getWeather(city, request = fetchJson) {
    const geoURL = new URL('https://geocoding-api.open-meteo.com/v1/search');
    const requestedLocation = parseLocation(city);
    geoURL.search = new URLSearchParams({ name: requestedLocation.city, count: '100', language: 'en', format: 'json' }).toString();
    const geo = await request(geoURL.toString());
    const places = Array.isArray(geo?.results) ? geo.results : [];
    // Prefer an exact city name, rather than an unrelated fuzzy match.
    const place = selectPlace(requestedLocation, places);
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
module.exports._testing = { normalizeCity, parseLocation, selectPlace, getWeather, WeatherError, cache };
