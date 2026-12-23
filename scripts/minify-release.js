'use strict';

// Writes minified copies of the first-party files a release ships into build-min/, with no source maps.
// electron-builder runs this as its beforePack hook and the Dockerfile runs it directly (docs/HARDENING.md).
// The sources stay readable: tests and development use them, only the build ships the minified copies.

const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'build-min');
// server.js fills these in when it serves a page, so the minifier must not fold them away.
const PLACEHOLDER = /__[A-Z_]+__/g;
// Inline scripts and styles. An import map is JSON and a script with src has no body.
const INLINE_BLOCK = /(<(script|style)\b([^>]*)>)([\s\S]*?)(<\/\2>)/g;

function minify(code, loader) {
  return esbuild.transformSync(code, { loader, minify: true, charset: 'utf8', legalComments: 'inline' }).code.trim();
}

function minifyHtml(html) {
  return html.replace(INLINE_BLOCK, (block, open, tag, attributes, body, close) => {
    if (!body.trim() || /type=["'](importmap|application\/)/.test(attributes)) return block;
    return open + minify(body, tag === 'style' ? 'css' : 'js') + close;
  });
}

function minifyFile(name, source) {
  const output = name.endsWith('.html') ? minifyHtml(source) : minify(source, 'js');
  const kept = new Set(output.match(PLACEHOLDER));
  const lost = (source.match(PLACEHOLDER) || []).filter(placeholder => !kept.has(placeholder));
  if (lost.length) throw new Error(`minifying ${name} removed ${[...new Set(lost)].join(', ')}`);
  return output;
}

function build() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT);
  const names = fs.readdirSync(ROOT).filter(name => /\.(js|html)$/.test(name));
  for (const name of names) {
    fs.writeFileSync(path.join(OUT, name), minifyFile(name, fs.readFileSync(path.join(ROOT, name), 'utf8')));
  }
  return names;
}

// electron-builder calls the export with its own context, which is not needed here.
module.exports = () => { build(); };
module.exports.minifyFile = minifyFile;

if (require.main === module) console.log(`minified ${build().length} files into build-min/`);
