#!/usr/bin/env node
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

const flags = new Set(process.argv.slice(2));

if (!flags.has('--no-web')) {
  console.log('[desktop] building web bundle...');
  const web = spawnSync('npm', ['run', 'build'], { stdio: 'inherit', cwd: root });
  if (web.status !== 0) process.exit(web.status ?? 1);
}

console.log('[desktop] bundling embedded server...');
await esbuild({
  entryPoints: ['server.ts'],
  outfile: 'dist-electron/server.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
  external: ['vite', 'electron'],
  define: { 'import.meta.dirname': 'undefined' },
});

const cliArgs = ['electron-builder', '--publish', 'never', '--x64'];
if (flags.has('--win')) cliArgs.push('--win');
else if (flags.has('--mac')) cliArgs.push('--mac');
else if (flags.has('--linux')) cliArgs.push('--linux');
if (flags.has('--dir')) cliArgs.push('--dir');

console.log(`[desktop] ${cliArgs.slice(1).join(' ')}`);
const result = spawnSync('npx', cliArgs, { stdio: 'inherit', cwd: root });
process.exit(result.status ?? 1);
