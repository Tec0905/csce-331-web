/* Run once from the repository root: node install-kitchen.js
 * Only adds the Kitchen API mount in index.js; no other views are modified.
 */
'use strict';
const fs = require('fs');
const path = 'index.js';
let source = fs.readFileSync(path, 'utf8');
const importAnchor = "const managerRoutes = require('./routes/manager');";
const mountAnchor = "app.use('/api/manager', managerRoutes);";
const kitchenImport = "const kitchenRoutes = require('./routes/kitchen');";
const kitchenMount = "app.use('/api/kitchen', kitchenRoutes);";
if (!source.includes(importAnchor) || !source.includes(mountAnchor)) {
    console.error('index.js has changed. Add the Kitchen import and route manually.');
    process.exit(1);
}
if (!source.includes(kitchenImport)) {
    source = source.replace(importAnchor, importAnchor + '\n' + kitchenImport);
}
if (!source.includes(kitchenMount)) {
    source = source.replace(mountAnchor, mountAnchor + '\n' + kitchenMount);
}
fs.writeFileSync(path, source);
console.log('Kitchen API registered in index.js. Run: node --check index.js');
