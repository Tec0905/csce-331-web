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
    const temp = current.temperatureF;
    const code = current.weatherCode;
    // Cold temperatures must take priority over rain, and a hot rainy day
    // should still get refreshing drinks rather than cold-weather picks.
    if (temp <= 55) return {
        kind: 'cold',
        names: [
            /\bhot\b/i, /\bchai\b/i, /\bginger\b/i, /\bhot\s*chocolate\b/i,
            /\bmatcha\b/i, /\bclassic.*milk\s*tea\b/i,
            /\bblack\s*tea\b/i, /\boolong\b/i, /\bjasmine\b/i,
            /\bgreen\s*tea\b/i, /\btaro\b/i, /\bthai.*milk\s*tea\b/i,
            /\bmilk\s*tea\b/i
        ],
        category: /tea|matcha|coffee|cocoa|chocolate/i,
        label: 'Cozy tea picks for cold weather',
        detail: 'It is chilly out! Try one of these comforting teas. Ask staff if hot preparation is available.'
    };
    if (temp >= 80) return {
        kind: 'hot',
        names: [
            /mango\s*green\s*tea/i, /mango.*passion/i, /peach/i,
            /lychee/i, /lemonade/i, /strawberry/i, /fruit/i, /smoothie/i
        ],
        category: /fruit\s*tea|lemonade|smoothie/i,
        label: 'Refreshing drinks for today',
        detail: 'These fruity, refreshing drinks are a good match for warm weather.'
    };
    if (Number.isFinite(code) && code >= 51 && code <= 99) return {
        kind: 'rain',
        names: [/classic.*milk\s*tea/i, /taro/i, /hokkaido/i, /thai.*milk\s*tea/i, /milk\s*tea/i],
        category: /milk\s*tea|specialty/i,
        label: 'Cozy teas for a rainy day',
        detail: 'A creamy tea can be a nice match for rainy weather.'
    };
    return {
        kind: 'mild',
        names: [
            /brown\s*sugar/i, /tiger\s*boba/i, /classic\s*tea/i,
            /matcha\s*fresh\s*milk/i, /jasmine/i, /green\s*tea/i, /milk\s*tea/i
        ],
        category: /tea|matcha|specialty/i,
        label: 'Tea picks for today',
        detail: 'These familiar tea favorites are a good match for mild weather.'
    };
}

// Return up to three distinct drinks from the current menu response. Preferred
// name/ingredient matches are used first, then matching categories, then other
// real menu entries if needed. No product names or IDs are invented.

// Picks existing menu products only. Cold weather prioritizes explicitly hot
// options, then tea flavors suitable for a warm drink, never smoothies/iced drinks.
function pickWeatherDrinks(items, current, limit = 3) {
    if (!Array.isArray(items) || !items.length || !Number.isInteger(limit) || limit < 1) return [];
    const theme = recommendationTheme(current);
    if (!theme) return [];
    const available = items.filter(item => item &&
        (typeof item.id === 'number' || typeof item.id === 'string') &&
        typeof item.name === 'string' && item.name.trim());
    const coldOnly = /\b(iced|ice|smoothie|slush|slushie|frozen|lemonade|frappe|milkshake)\b|fruit\s*tea/i;
    const eligible = theme.kind === 'cold' ? available.filter(item =>
        !coldOnly.test(item.name + ' ' + String(item.category || ''))) :
        theme.kind === 'hot' ? available.filter(item => !/\bhot\b/i.test(item.name)) : available;
    const selected = [];
    const selectedIds = new Set();
    function add(item) {
        if (!item || selectedIds.has(String(item.id))) return;
        selected.push({item, theme});
        selectedIds.add(String(item.id));
    }
    if (theme.kind === 'cold') {
        // Metadata takes priority when the menu actually specifies hot service.
        for (const item of eligible) {
            const temperatures = Array.isArray(item.servingTemperatures) ? item.servingTemperatures : [];
            if (item.availableHot === true || item.isHot === true ||
                temperatures.some(t => String(t).toLowerCase() === 'hot') ||
                /\bhot\b/i.test(item.name)) add(item);
            if (selected.length >= limit) return selected;
        }
    }
    for (const pattern of theme.names) {
        const match = eligible.find(item => {
            const ingredients = Array.isArray(item.ingredients) ? item.ingredients.join(' ') : '';
            return pattern.test(item.name + ' ' + ingredients) && !selectedIds.has(String(item.id));
        });
        if (match) add(match);
        if (selected.length >= limit) return selected;
    }
    for (const item of eligible) {
        if (theme.category.test(String(item.category || ''))) add(item);
        if (selected.length >= limit) return selected;
    }
    // Only use other menu items when the weather is not cold. For cold weather,
    // misleading cold-only recommendations are worse than showing fewer picks.
    if (theme.kind !== 'cold') for (const item of eligible) {
        add(item);
        if (selected.length >= limit) break;
    }
    return selected;
}

// Backwards-compatible single-pick helper for existing callers and tests.
function pickWeatherDrink(items, current) {
    return pickWeatherDrinks(items, current, 1)[0] || null;
}

function formatForecast(days) {
    if (!Array.isArray(days)) return '';
    return days.slice(0, 3).filter(day =>
        day && typeof day.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day.date)
    ).map(day => {
        const date = new Date(day.date + 'T12:00:00');
        const label = Number.isNaN(date.getTime()) ? day.date :
            date.toLocaleDateString('en-US', { weekday: 'short' });
        const high = Number.isFinite(day.highF) ? Math.round(day.highF) + '°' : '—';
        const low = Number.isFinite(day.lowF) ? Math.round(day.lowF) + '°' : '—';
        return label + ' ' + high + '/' + low;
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
    const recommendations = byId('kiosk-weather-recommendations');
    const chip = byId('kiosk-weather-chip');
    const outlook = byId('kiosk-weather-outlook');

    let items = [];
    let lastWeather = null;
    let chosenId = null;
    let currentRequest = null;

    function renderSuggestion() {
        const selections = pickWeatherDrinks(items, lastWeather && lastWeather.current, 3);
        if (recommendations) {
            recommendations.replaceChildren();
            cta.hidden = true;
            if (selections.length) {
                title.textContent = selections.length + ' drinks picked for today';
                description.textContent = selections[0].theme.detail + ' Choose one to customize.';
                selections.forEach(({ item }) => {
                    const card = document.createElement('article');
                    card.className = 'kiosk-weather-drink';
                    card.setAttribute('role', 'listitem');

                    const name = document.createElement('h3');
                    name.textContent = item.name;

                    const details = document.createElement('p');
                    const price = Number(item.price);
                    const priceText = Number.isFinite(price) ? '$' + price.toFixed(2) : '';
                    details.textContent = [item.category, priceText].filter(Boolean).join(' · ');

                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = 'kiosk-weather-drink-customize';
                    button.textContent = 'Customize ' + item.name;
                    button.addEventListener('click', () => {
                        document.dispatchEvent(new CustomEvent('kiosk:weather-customize', {
                            detail: { itemId: item.id }
                        }));
                    });

                    card.append(name, details, button);
                    recommendations.append(card);
                });
            } else if (lastWeather) {
                title.textContent = 'Browse our drinks';
                description.textContent = 'Explore the menu and choose your favorite tea.';
            } else {
                title.textContent = 'Your next favorite tea';
                description.textContent = 'Look up the weather to get personalized menu picks.';
            }
            return;
        }

        // Compatibility for older pages/tests that still contain one CTA button.
        const selection = selections[0] || null;
        chosenId = selection ? selection.item.id : null;
        cta.hidden = !selection;
        if (selection) {
            title.textContent = selection.item.name;
            description.textContent = selection.theme.detail + ' ' + selection.theme.label + '.';
            cta.textContent = 'Customize ' + selection.item.name;
        } else if (lastWeather) {
            title.textContent = 'Browse our drinks';
            description.textContent = 'Explore the menu and choose your favorite tea.';
        } else {
            title.textContent = 'Your next favorite tea';
            description.textContent = 'Look up the weather to get personalized menu picks.';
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
            const response = await fetch(WEATHER_URL + '?' + new URLSearchParams({ city }), {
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
            outlook.textContent = summary ? 'Three-day outlook: ' + summary : '';
            outlook.hidden = !summary;
            const location = [data.location?.city, data.location?.region, data.location?.country]
                .filter(Boolean).join(', ') || city;
            chip.textContent = weatherIcon(data.current.weatherCode);
            status.textContent = location + ': ' + Math.round(data.current.temperatureF) +
                '°F · ' + weatherCondition(data.current.weatherCode) +
                (data.current.time ? ' · ' + data.current.time.replace('T', ' ') + ' local' : '');
            renderSuggestion();
        } catch (error) {
            if (error.name === 'AbortError') return;
            lastWeather = null;
            chosenId = null;
            outlook.textContent = '';
            outlook.hidden = true;
            chip.textContent = '🧋';
            status.textContent = /multiple cities|city not found/i.test(error.message || '')
                ? error.message
                : 'Weather is unavailable right now. You can still order normally.';
            renderSuggestion();
        } finally {
            if (request === currentRequest) {
                currentRequest = null;
                searchButton.disabled = false;
            }
        }
    }

    document.addEventListener('kiosk:menu-ready', event => {
        items = Array.isArray(event.detail && event.detail.items) ? event.detail.items : [];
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
    module.exports = {
        weatherCondition,
        recommendationTheme,
        pickWeatherDrink,
        pickWeatherDrinks,
        weatherIcon,
        formatForecast,
        mountKioskWeather
    };
}
