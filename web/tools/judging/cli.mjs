#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, http } from 'viem';
import { exportSnapshot, judgingView, validateResult } from './core.mjs';

const usage = `Usage:
  node web/tools/judging/cli.mjs export --rpc URL --chain 11155111 --contract ADDRESS --out snapshot.json [--version 1|2] [--view view.json] [--block NUMBER] [--page-size 100] [--confirmations 2]
  node web/tools/judging/cli.mjs validate --rpc URL --chain 11155111 --contract ADDRESS --snapshot snapshot.json --result result.json --report report.json [--version 1|2]

Reads only. The validator emits an unsigned report; it never chooses winners or submits settle().`;

function args(argv) {
  const command = argv.shift();
  if (!['export', 'validate'].includes(command)) throw new Error(usage);
  const options = {};
  while (argv.length) {
    const key = argv.shift();
    if (!key?.startsWith('--') || !argv.length || options[key]) throw new Error(`Invalid option ${key}\n${usage}`);
    options[key] = argv.shift();
  }
  const allowed = command === 'export'
    ? new Set(['--rpc', '--chain', '--contract', '--version', '--out', '--view', '--block', '--page-size', '--confirmations'])
    : new Set(['--rpc', '--chain', '--contract', '--version', '--snapshot', '--result', '--report']);
  for (const key of Object.keys(options)) if (!allowed.has(key)) throw new Error(`Unknown option ${key}`);
  for (const key of (command === 'export' ? ['--rpc', '--chain', '--contract', '--out'] : ['--rpc', '--chain', '--contract', '--snapshot', '--result', '--report'])) {
    if (!options[key]) throw new Error(`Missing ${key}\n${usage}`);
  }
  return { command, options };
}
function integer(value, label) {
  if (!/^(0|[1-9][0-9]*)$/.test(value)) throw new Error(`Invalid ${label}`);
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new Error(`Unsafe ${label}`);
  return number;
}
function write(path, value) { writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' }); }

export async function runCli(argv, injectedClient) {
  const { command, options: o } = args([...argv]);
  const chainId = integer(o['--chain'], 'chain');
  const contract = o['--contract'];
  const version = integer(o['--version'] ?? '1', 'contract version');
  const client = injectedClient ?? createPublicClient({ transport: http(o['--rpc'], { retryCount: 1, timeout: 30_000 }) });
  if (command === 'export') {
    const snapshot = await exportSnapshot(client, {
      chainId, contract, version,
      blockNumber: o['--block'] === undefined ? undefined : o['--block'],
      pageSize: integer(o['--page-size'] ?? '100', 'page size'),
      confirmations: integer(o['--confirmations'] ?? '2', 'confirmations'),
    });
    const viewPath = o['--view'] ?? `${o['--out']}.view.json`;
    if (viewPath === o['--out']) throw new Error('View path must differ from snapshot path');
    write(o['--out'], snapshot);
    write(viewPath, judgingView(snapshot));
    return { exitCode: 0, summary: { snapshot: o['--out'], view: viewPath, block: snapshot.block, counts: snapshot.counts, digest: snapshot.digest } };
  }
  const snapshot = JSON.parse(readFileSync(o['--snapshot'], 'utf8'));
  const proposal = JSON.parse(readFileSync(o['--result'], 'utf8'));
  const report = await validateResult(client, { chainId, contract, version }, snapshot, proposal);
  write(o['--report'], report);
  return { exitCode: report.settlementReady ? 0 : 2, summary: { report: o['--report'], settlementReady: report.settlementReady, problems: report.problems } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2))
    .then(({ exitCode, summary }) => { process.stdout.write(`${JSON.stringify(summary)}\n`); process.exitCode = exitCode; })
    .catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
