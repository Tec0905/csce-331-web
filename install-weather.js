'use strict';

// Adds the Weather feature to the existing Team 83 Express application.
// Safe to run more than once; refuses to modify unexpected file layouts.
const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
const serverPath = path.join(root, 'index.js');
const hubPath = path.join(root, 'public', 'index.html');

function read(file) {
    if (!fs.existsSync(file)) throw new Error(`Required project file missing: ${path.relative(root, file)}`);
    return fs.readFileSync(file, 'utf8');
}

const currentServer = read(serverPath);
const currentHub = read(hubPath);

const serverInjection = `// Weather feature (P3SM-22/23/24); both endpoints require Google login.\napp.use('/api/weather', requireAuth, require('./routes/weather'));\napp.get('/weather.html', requireAuth, (req, res) => {\n    res.sendFile(path.join(__dirname, 'public', 'weather.html'));\n});\n\n`;

let server = currentServer;
if (!server.includes("app.use('/api/weather', requireAuth")) {
    const marker = '// Static files (CSS, JS, images, etc.)';
    if (!server.includes(marker)) {
        throw new Error('Could not find the static-files marker in index.js; no files changed.');
    }
    if (!server.includes('function requireAuth(')) {
        throw new Error('Could not find the Google authentication middleware in index.js; no files changed.');
    }
    server = server.replace(marker, serverInjection + marker);
}

const newButton = `\n            <button class="interface-button"\n                    onclick="location.href='weather.html'">\n                Weather &amp; Tea\n                <span class="arrow">→</span>\n            </button>\n`;
let hub = currentHub;
if (!hub.includes("location.href='weather.html'")) {
    const marker = /([ \t]*<\/div>\s*\n\s*<footer>)/;
    if (!marker.test(hub)) {
        throw new Error('Could not find the Portal Hub interface-list closing tag; no files changed.');
    }
    hub = hub.replace(marker, `${newButton}\n$1`);
}

// Take backups before changing either file. Only write after all checks passed.
for (const [file, oldContent, newContent] of [[serverPath, currentServer, server], [hubPath, currentHub, hub]]) {
    if (oldContent === newContent) continue;
    fs.writeFileSync(`${file}.weather-backup`, oldContent, 'utf8');
    fs.writeFileSync(file, newContent, 'utf8');
    console.log(`Patched ${path.relative(root, file)} (backup: .weather-backup)`);
}
console.log('Weather feature installed. Test with: node --test tests/weather.test.js');
