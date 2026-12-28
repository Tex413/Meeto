'use strict';
// Throwaway: does --user-data-dir move the app's userData folder?
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

fs.writeFileSync(path.join(__dirname, 'where.txt'), app.getPath('userData'));
app.quit();
