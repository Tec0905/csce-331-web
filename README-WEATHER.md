# Team 83 Weather & Tea (P3SM-22, P3SM-23, P3SM-24)

## Features
- **P3SM-22:** Server-side Open-Meteo geocoding + current weather + three-day forecast in `GET /api/weather?city=College%20Station`. No API key is required for this classroom/non-commercial integration.
- **P3SM-23:** Protected `/weather.html` page in the Portal Hub, with city search, current conditions, three-day outlook, accessible loading/error states, and a responsive layout.
- **P3SM-24 (interpretation):** Extra weather-driven bubble tea suggestions and a °F/°C toggle. Because the ticket name was truncated, verify that this meets the full acceptance criteria.

## Run
1. Install dependencies (`npm install`) and set your existing `.env` for Google OAuth / sessions (same as the rest of the app).
2. Run `node install-weather.js` once from the project root. It patches `index.js` and the Portal Hub safely and saves backups.
3. Start with `node index.js` (the current repository’s `npm start` references a missing `server.js`).
4. Sign in and open the **Weather & Tea** entry in the Portal Hub.
5. Enter a city such as `College Station` or `Houston`, then use **Show °C** to toggle units.

## API response
JSON includes `location`, `current`, `forecast` (three days), `updatedAt`, and `source`. Temperatures from the API are stored in Fahrenheit; the UI converts them to Celsius on demand. All upstream URLs are constructed using validated city names and fixed Open-Meteo hosts.

## Reliability and security
- Weather endpoint and Weather page use the existing Google sign-in requirement.
- Invalid cities return HTTP 400; unknown cities return 404; provider/network failures return 502.
- Upstream requests use 8-second timeouts and cached responses for 10 minutes.
- Search results and API values are rendered with `textContent` rather than injecting HTML.
- The Weather page does not alter kitchen, cashier, manager, or kiosk workflows.

## Testing
Run `npm test` or `node --test tests/weather.test.js`. API tests use mocked Open-Meteo responses; live connectivity and deployed login still need verification on Render.

## External service
Open-Meteo documentation: https://open-meteo.com/en/docs and https://open-meteo.com/en/docs/geocoding-api
Check Open-Meteo's current usage and attribution terms before commercial deployment. Weather data should not be represented as a guarantee of conditions.

## Installing without mixing in Kitchen Display changes
Unzip this bundle **into the root of your local `csce-331-web` project**. Keep its `public/`, `routes/`, and `tests/` folders in their original locations. Then run `node install-weather.js` and `node --test tests/weather.test.js`. Review changes with `git status` before committing.

The installer writes `index.js.weather-backup` and `public/index.html.weather-backup`, which should **not** be committed. Its modifications are idempotent, so rerunning will not add duplicate routes or buttons.
