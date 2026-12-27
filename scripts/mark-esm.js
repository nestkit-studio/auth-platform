// The web client is ES modules, the server is CommonJS, and both live in one package. A package.json with
// "type": "module" in the client's output folder tells Node (and TypeScript) which is which.
const fs = require('node:fs');
const path = require('node:path');
const dir = process.argv[2];
if (!dir) throw new Error('usage: node scripts/mark-esm.js <dir>');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'package.json'), '{ "type": "module" }\n');
