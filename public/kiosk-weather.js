'use strict';

// Customer-facing Weather & Tea feature. Uses the public, validated Open-Meteo
// proxy; the kiosk itself deliberately does not require staff Google sign-in.
const WEATHER_URL = '/api/kiosk/weather';

function weatherCondition(code) {
    if (code === 0) return 'Clear skies';
    if ([1, 2].includes(code)) return 'Partly cloudy';
    if (code === 3) return 'Cloudy';
    if ([45, 48].includes(code)) return 'Foggy';
    if (code >= 95 && code <= 99) return 'Stormy';
    if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'Rainy';
    if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) return 'Snowy';
    return 'Changing conditions';
}

function recommendationTheme(current) {
    if (!current || !Number.isFinite(current.temperatureF)) return null;
    const code = current.weatherCode;
    const precipitation = (code >= 51 && code <= 99);
    if (precipitation || current.temperatureF <= 55) {
        return {
            names: [/milk\s*tea/i, /taro/i, /chai/i, /brown\s*sugar/i, /oolong/i],
            category: /milk|classic|tea/i,
            label: 'Cozy drink for today',
            detail: 'A creamy tea sounds good in cooler or wet weather.'
        };
    }
    if (current.temperatureF >= 80) {
        return {
            names: [/fruit/i, /mango/i, /passion/i, /peach/i, /lychee/i, /strawberry/i, /lemon/i],
            category: /fruit|refresh/i,
            label: 'Refreshing pick for today',
            detail: 'Try something refreshing during the heat.'
        };
    }
    return {
        names: [/brown\s*sugar/i, /classic/i, /jasmine/i, /green\s*tea/i, /milk\s*tea/i],
        category: /tea|popular/i,
        label: 'Tea pick for today',
        detail: 'A favorite tea is a great match for mild weather.'
    };
}

// Recommend ONLY an actual item returned by the active Kiosk menu API.
function pickWeatherDrink(items, current) {
    if (!Array.isArray(items) || !items.length) return null;
    const theme = recommendationTheme(current);
    if (!theme) return null;
    const available = items.filter(item => item && (typeof item.id === 'number' || typeof item.id === 'string') && typeof item.name === 'string');
    if (!available.length) return null;
    for (const pattern of theme.names) {
        const hit = available.find(item => pattern.test(item.name));
        if (hit) return { item: hit, theme };
    }
    const categoryHit = available.find(item => theme.category.test(String(item.category || '')));
    return { item: categoryHit || available[0], theme };
}

// The server returns a three-day forecast; show a concise glance without
// moving customers to a separate page. Invalid days are skipped safely.
function formatForecast(days) {
    if (!Array.isArray(days)) return '';
    return days.slice(0, 3).filter(day =>
        day && typeof day.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day.date)
    ).map(day => {
        const date = new Date(`${day.date}T12:00:00`);
        const label = Number.isNaN(date.getTime()) ? day.date :
            date.toLocaleDateString('en-US', { weekday: 'short' });
        const high = Number.isFinite(day.highF) ? `${Math.round(day.highF)}°` : '—';
        const low = Number.isFinite(day.lowF) ? `${Math.round(day.lowF)}°` : '—';
        return `${label} ${high}/${low}`;
    }).join('  ·  ');
}

function weatherIcon(code) {
    if (code === 0) return '☀️';
    if (code >= 95) return '⛈️';
    if (code >= 71 && code <= 86) return '❄️';
    if (code >= 51 && code <= 67) return '🌧️';
    if (code >= 80 && code <= 82) return '🌧️';
    return '🌤️';
}

function mountKioskWeather() {
    const byId = id => document.getElementById(id);
    const form = byId('kiosk-weather-form');
    if (!form) return;
    const cityInput = byId('kiosk-weather-city');
    const searchButton = byId('kiosk-weather-search');
    const status = byId('kiosk-weather-status');
    const title = byId('kiosk-weather-pick');
    const description = byId('kiosk-weather-description');
    const cta = byId('kiosk-weather-customize');
    const chip = byId('kiosk-weather-chip');
    const outlook = byId('kiosk-weather-outlook');

    let items = [];
    let lastWeather = null;
    let chosenId = null;
    let currentRequest = null;

    function renderSuggestion() {
        const selection = pickWeatherDrink(items, lastWeather?.current);
        chosenId = selection?.item.id ?? null;
        cta.hidden = !selection;
        if (selection) {
            title.textContent = selection.item.name;
            description.textContent = `${selection.theme.detail} ${selection.theme.label}.`;
            cta.textContent = `Customize ${selection.item.name}`;
        } else if (lastWeather) {
            title.textContent = 'Browse our drinks';
            description.textContent = 'Explore the menu and choose your favorite tea.';
        } else {
            title.textContent = 'Your next favorite tea';
            description.textContent = 'Look up the weather to get a personalized menu pick.';
        }
    }

    async function loadWeather(city) {
        currentRequest?.abort();
        const request = new AbortController();
        currentRequest = request;
        searchButton.disabled = true;
        status.textContent = 'Checking the weather…';
        chip.textContent = '🌤️';
        try {
            const response = await fetch(`${WEATHER_URL}?${new URLSearchParams({ city })}`, {
                signal: request.signal,
                headers: { Accept: 'application/json' }
            });
            let data = await response.json().catch(() => ({}));
            if (!response.ok) {
                if (response.status >= 500 && window.WeatherBrowserFallback) {
                    data = await window.WeatherBrowserFallback.getWeatherDirect(city, request.signal);
                } else {
                    throw new Error(data.message || 'Weather unavailable.');
                }
            }
            if (!data.current || !Number.isFinite(data.current.temperatureF)) {
                throw new Error('Weather information is incomplete.');
            }
            lastWeather = data;
            const summary = formatForecast(data.forecast);
            outlook.textContent = summary ? `Three-day outlook: ${summary}` : '';
            outlook.hidden = !summary;
            const location = data.location?.city || city;
            chip.textContent = weatherIcon(data.current.weatherCode);
            status.textContent = `${location}: ${Math.round(data.current.temperatureF)}°F · ${weatherCondition(data.current.weatherCode)}`;
            renderSuggestion();
        } catch (error) {
            if (error.name === 'AbortError') return;
            // Weather is optional; menu browsing and checkout remain available.
            lastWeather = null;
            chosenId = null;
            outlook.textContent = '';
            outlook.hidden = true;
            chip.textContent = '🧋';
            status.textContent = 'Weather is unavailable right now. You can still order normally.';
            renderSuggestion();
        } finally {
            if (request === currentRequest) {
                currentRequest = null;
                searchButton.disabled = false;
            }
        }
    }

    document.addEventListener('kiosk:menu-ready', event => {
        items = Array.isArray(event.detail?.items) ? event.detail.items : [];
        renderSuggestion();
    });

    cta.addEventListener('click', () => {
        if (chosenId == null) return;
        document.dispatchEvent(new CustomEvent('kiosk:weather-customize', {
            detail: { itemId: chosenId }
        }));
    });

    form.addEventListener('submit', event => {
        event.preventDefault();
        const city = cityInput.value.trim();
        if (city) loadWeather(city);
    });

    renderSuggestion();
    loadWeather(cityInput.value.trim() || 'College Station');
}

if (typeof document !== 'undefined') mountKioskWeather();
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { weatherCondition, recommendationTheme, pickWeatherDrink, weatherIcon, formatForecast, mountKioskWeather };
}
