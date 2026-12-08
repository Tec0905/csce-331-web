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

    async function getWeatherDirect(city, signal) {
        const search = typeof city === 'string' ? city.trim().replace(/\s+/g, ' ') : '';
        if (search.length < 2 || search.length > 60 || !/^[\p{L}\p{M}0-9 .,'-]+$/u.test(search)) {
            throw new Error('Enter a valid city.');
        }
        const geo = await requestJson(
            'https://geocoding-api.open-meteo.com/v1/search?' +
            new URLSearchParams({name: search, count: '20', language: 'en', format: 'json'}),
            signal
        );
        const places = Array.isArray(geo?.results) ? geo.results : [];
        const shortName = search.split(',')[0].trim().toLocaleLowerCase();
        const exact = places.filter(p => typeof p.name === 'string' &&
            p.name.toLocaleLowerCase() === shortName);
        if (!search.includes(',') && exact.length > 1 &&
            new Set(exact.map(p => [p.admin1 || '', p.country || ''].join('|').toLocaleLowerCase())).size > 1) {
            throw new Error('Multiple cities match. Enter City, State or City, Country (for example, Paris, Texas).');
        }
        const place = exact[0] || places[0];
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
