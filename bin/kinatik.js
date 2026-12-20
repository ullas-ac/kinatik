#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliEntry = path.resolve(__dirname, '../dist/cli/index.js');

// Re-invoke with --no-warnings so Node's experimental SQLite notice stays out of CLI output.
const result = spawnSync(process.execPath, ['--no-warnings', cliEntry, ...process.argv.slice(2)], {
  stdio: 'inherit',
});
process.exit(result.status ?? 0);
