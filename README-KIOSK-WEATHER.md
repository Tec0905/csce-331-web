# P3SM-22/23/24 — Weather Recommendations in Customer Kiosk

**Goal:** Show the Weather Forecast API where customers actually order, rather than as a separate staff Portal Hub view.

## Behavior

- The public **Customer Kiosk** displays a compact "Weather-inspired drinks" card above the drink menu.
- Defaults to **College Station** and supports city search. Uses the existing Open-Meteo service with validation, timeouts, and 10-minute caching.
- Shows current temperature, weather condition, and a three-day forecast; recommends a **real drink returned by the active menu API** based on hot, cold, rainy, or mild weather.
- Clicking **Customize [drink]** opens the existing drink customization dialog. The existing cart, order submission, and database handling are unchanged.
- Weather failures leave all ordering controls operational.
- Removes the redundant Weather & Tea button from the Portal Hub; keeps the previous standalone weather page available by direct link for compatibility.

## Authentication and security

The kiosk is intentionally public (no staff sign-in required). Therefore this change mounts the existing read-only weather router at **`/api/kiosk/weather`** without Google login. The original `/api/weather` remains staff-authenticated. The weather service uses no API credentials, only fixed Open-Meteo URLs and validated city names. Provider terms and traffic limits should be verified before production deployment.

## Install on your local clone

1. Pull the newest main branch, then **create a new feature branch**.
2. Extract this ZIP at the root of the repository, keeping the `public/` and `tests/` folders.
3. Run `node install-kiosk-weather.js --dry-run` and review the planned files.
4. Run `node install-kiosk-weather.js`.
5. Run `node --test tests/kiosk-weather.test.js` then `npm test`.
6. Run the app using the project's actual configured entry point (currently `node index.js`), sign in for staff routes if needed, and open `/kiosk.html` **without signing in**.

The installer saves backups with `.kiosk-weather-backup` suffix. **Do not stage or commit backup files.** It is idempotent and refuses an unexpected app layout rather than silently damaging other views.

## Live verification checklist

- `/kiosk.html` loads and shows the weather card above the menu.
- On initial load, the weather card shows College Station data.
- Change city to Houston and verify updated conditions and three-day forecast.
- Press the recommended drink's Customize button and verify the existing customizer opens.
- Complete an order through the existing workflow using a safe test environment; verify it is recorded in the database.
- With weather unavailable, normal menu ordering still works.
- Portal Hub has the original role views, but no separate Weather & Tea button.
- `/api/weather` still requires staff authentication, while `/api/kiosk/weather` is available to kiosk users.

## Existing endpoint files

This feature reuses `routes/weather.js` already merged from P3SM-22; it does not overwrite that route, the existing standalone Weather page, or the original Weather tests.
