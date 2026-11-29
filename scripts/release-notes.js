#!/usr/bin/env node
// Prints one version's section of CHANGELOG.md (without its heading), for the GitHub release notes.
//   node scripts/release-notes.js v0.2.0
// Fails when the changelog has no section for that version, so a release can't go out without notes.
const { readFileSync } = require('fs');
const { join } = require('path');

const version = (process.argv[2] || '').replace(/^v/, '');
if (!version) {
  console.error('usage: node scripts/release-notes.js v1.2.3');
  process.exit(2);
}
const lines = readFileSync(join(__dirname, '..', 'CHANGELOG.md'), 'utf8').split(/\r?\n/);
const start = lines.findIndex(l => l.startsWith(`## v${version} `) || l === `## v${version}`);
if (start < 0) {
  console.error(`CHANGELOG.md has no "## v${version}" section`);
  process.exit(1);
}
const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
console.log(lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim());
