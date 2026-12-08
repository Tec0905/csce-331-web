'use strict';

// Fallback used ONLY when our Render weather proxy fails.
// Open-Meteo is a public, CORS-enabled API and does not need a browser API key.
// Keep the response shape identical to routes/weather.js.
(function (root) {
    async function requestJson(url, signal) {
        const response = await fetch(url, {
            signal,
            headers: { Accept: 'application/json' }
        });
        if (!response.ok) throw new Error(`Weather upstream returned HTTP ${response.status}`);
        return response.json();
    }

    function finiteNumber(value) {
        return typeof value === 'number' && Number.isFinite(value) ? value : null;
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

    function parseLocation(search) {
        const parts = search.split(',');
        const city = parts.shift().trim();
        const qualifier = parts.join(',').trim();
        if (city.length < 2) throw new Error('Enter a valid city name.');
        if (search.includes(',') && !qualifier) {
            throw new Error('Enter a city, or a city followed by a state.');
        }
        const state = qualifier ? STATE_ALIASES[normalizePlaceText(qualifier)] || null : null;
        return { city, state, country: qualifier && !state ? qualifier : null, qualifier };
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

    function selectPlace(location, places) {
        const exact = places.filter(place => typeof place.name === 'string' &&
            normalizePlaceText(place.name) === normalizePlaceText(location.city));

        if (location.state || location.country) {
            const matches = exact.filter(place => location.state
                ? placeMatchesState(place, location.state)
                : placeMatchesCountry(place, location.country));
            if (!matches.length) {
                throw new Error('City not found in ' + location.qualifier +
                    '. Check the city and state, then try again.');
            }
            return matches[0];
        }

        if (exact.length > 1) {
            const distinctPlaces = new Set(exact.map(place =>
                [normalizePlaceText(place.admin1), normalizePlaceText(place.country)].join('|')
            ));
            if (distinctPlaces.size > 1) {
                throw new Error('Multiple cities match. Enter City, State or City, Country (for example, Houston, TX).');
            }
        }
        return exact[0] || places[0] || null;
    }

    async function getWeatherDirect(city, signal) {
        const search = typeof city === 'string' ? city.trim().replace(/\s+/g, ' ') : '';
        if (search.length < 2 || search.length > 60 || !/^[\p{L}\p{M}0-9 .,'-]+$/u.test(search)) {
            throw new Error('Enter a valid city.');
        }
        const requestedLocation = parseLocation(search);
        const geo = await requestJson(
            'https://geocoding-api.open-meteo.com/v1/search?' +
            new URLSearchParams({name: requestedLocation.city, count: '100', language: 'en', format: 'json'}),
            signal
        );
        const places = Array.isArray(geo?.results) ? geo.results : [];
        const place = selectPlace(requestedLocation, places);
        if (!place || finiteNumber(place.latitude) === null || finiteNumber(place.longitude) === null) {
            throw new Error('City not found. Try another city.');
        }
        const data = await requestJson(
            'https://api.open-meteo.com/v1/forecast?' +
            new URLSearchParams({
                latitude: String(place.latitude),
                longitude: String(place.longitude),
                current: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,is_day',
                daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
                temperature_unit: 'fahrenheit',
                wind_speed_unit: 'mph',
                precipitation_unit: 'inch',
                timezone: 'auto',
                forecast_days: '3'
            }),
            signal
        );
        const current = data?.current;
        if (!current || finiteNumber(current.temperature_2m) === null ||
            finiteNumber(current.weather_code) === null ||
            !Array.isArray(data?.daily?.time) || !data.daily.time.length) {
            throw new Error('Weather provider returned incomplete data.');
        }
        return {
            location: {
                city: String(place.name || search),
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
            source: 'Open-Meteo (browser fallback)'
        };
    }

    root.WeatherBrowserFallback = { getWeatherDirect };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { getWeatherDirect };
    }
})(typeof window !== 'undefined' ? window : globalThis);
