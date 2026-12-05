'use strict';

const $ = (id) => document.getElementById(id);
let currentData = null;
let useCelsius = false;
let activeRequest = null;

function weatherAppearance(code, isDay = true) {
    if (code === 0) return { text: 'Clear sky', icon: isDay ? '☀️' : '🌙' };
    if ([1, 2].includes(code)) return { text: 'Partly cloudy', icon: '🌤️' };
    if (code === 3) return { text: 'Cloudy', icon: '☁️' };
    if ([45, 48].includes(code)) return { text: 'Foggy', icon: '🌫️' };
    if (code >= 95) return { text: 'Thunderstorms', icon: '⛈️' };
    if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return { text: 'Rainy', icon: '🌧️' };
    if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) return { text: 'Snowy', icon: '❄️' };
    return { text: 'Variable conditions', icon: '🌥️' };
}

function temperature(f) {
    if (typeof f !== 'number' || !Number.isFinite(f)) return '—';
    return `${Math.round(useCelsius ? (f - 32) * 5 / 9 : f)}°${useCelsius ? 'C' : 'F'}`;
}

function recommendation(data) {
    const temp = data.current.temperatureF;
    const code = data.current.weatherCode;
    if (code >= 51 && code <= 99) return {
        name: 'Comforting milk tea',
        description: 'A creamy milk tea is a cozy match for rainy or snowy weather.'
    };
    if (temp >= 80) return {
        name: 'Refreshing fruit tea',
        description: 'A cold fruit tea is a refreshing choice for a hot day.'
    };
    if (temp <= 55) return {
        name: 'Classic milk tea',
        description: 'A comforting milk tea suits chilly temperatures. Ask whether hot drinks are available.'
    };
    return {
        name: 'Brown sugar milk tea',
        description: 'Mild weather is a great excuse to explore a classic boba favorite.'
    };
}

function render() {
    if (!currentData) return;
    const { location, current, forecast } = currentData;
    const appearance = weatherAppearance(current.weatherCode, current.isDay);
    $('location').textContent = [location.city, location.region, location.country].filter(Boolean).join(', ');
    $('condition').textContent = appearance.text;
    $('condition-icon').textContent = appearance.icon;
    $('temperature').textContent = temperature(current.temperatureF);
    $('feels-like').textContent = temperature(current.feelsLikeF);
    $('humidity').textContent = current.humidityPercent == null ? '—' : `${Math.round(current.humidityPercent)}%`;
    $('wind').textContent = current.windMph == null ? '—' : `${Math.round(current.windMph)} mph`;
    $('precipitation').textContent = current.precipitationInches == null ? '—' : `${current.precipitationInches.toFixed(2)} in`;

    const choice = recommendation(currentData);
    $('suggestion-title').textContent = choice.name;
    $('suggestion-copy').textContent = choice.description;

    const container = $('forecast');
    container.replaceChildren();
    for (const day of forecast) {
        const card = document.createElement('article');
        card.className = 'forecast-card';
        const date = new Date(`${day.date}T12:00:00`);
        const label = Number.isNaN(date.getTime()) ? day.date : date.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
        const desc = weatherAppearance(day.weatherCode).text;
        const parts = [
            ['div', 'day', label],
            ['span', 'forecast-icon', weatherAppearance(day.weatherCode).icon],
            ['p', 'desc', desc],
            ['p', 'high-low', `${temperature(day.highF)} / ${temperature(day.lowF)}`],
            ['p', 'rain', `Rain chance: ${day.precipitationChancePercent == null ? '—' : `${Math.round(day.precipitationChancePercent)}%`}`]
        ];
        for (const [tag, cls, value] of parts) {
            const element = document.createElement(tag);
            element.className = cls;
            element.textContent = value;
            card.appendChild(element);
        }
        container.appendChild(card);
    }
    $('source').textContent = `Weather data by Open-Meteo · Retrieved ${new Date(currentData.updatedAt).toLocaleString()}`;
    $('results').hidden = false;
}

async function loadWeather(city) {
    if (activeRequest) activeRequest.abort();
    activeRequest = new AbortController();
    const request = activeRequest;
    $('search-button').disabled = true;
    $('status').textContent = `Checking weather for ${city}…`;
    $('error').hidden = true;
    try {
        const response = await fetch(`/api/weather?${new URLSearchParams({city})}`, {
            signal: request.signal,
            headers: { Accept: 'application/json' }
        });
        let data = await response.json().catch(() => ({}));
        if (!response.ok) {
            if (response.status >= 500 && window.WeatherBrowserFallback) {
                data = await window.WeatherBrowserFallback.getWeatherDirect(city, request.signal);
            } else {
                throw new Error(data.message || 'Unable to load weather.');
            }
        }
        currentData = data;
        render();
        $('status').textContent = `Showing conditions for ${data.location.city}.`;
    } catch (error) {
        if (error.name === 'AbortError') return;
        $('error').textContent = error.message || 'Unable to load weather. Please retry.';
        $('error').hidden = false;
        $('status').textContent = 'Weather unavailable.';
    } finally {
        if (activeRequest === request) {
            $('search-button').disabled = false;
            activeRequest = null;
        }
    }
}

$('city-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const city = $('city-input').value.trim();
    if (city) loadWeather(city);
});
$('unit-toggle').addEventListener('click', () => {
    useCelsius = !useCelsius;
    $('unit-toggle').textContent = useCelsius ? 'Show °F' : 'Show °C';
    $('unit-toggle').setAttribute('aria-pressed', String(useCelsius));
    render();
});
loadWeather($('city-input').value);
