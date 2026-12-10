import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { decodeFunctionData, encodeFunctionResult, keccak256 } from 'viem';
import { runCli } from './cli.mjs';
import {
  ABI, ABI_SHA256, RESULT_FORMAT, V2_ABI, V2_ABI_SHA256, V2_RESULT_FORMAT, decodeWishPage, digestSnapshot, exportSnapshot,
  inspectSnapshot, judgingView, validateResult,
} from './core.mjs';

const CHAIN = 11155111;
// Local fixture identities only. The archived V1 evidence retains its deployment address.
const CONTRACT = '0x000000000000000000000000000000000000f101';
const V2_CONTRACT = '0x000000000000000000000000000000000000f202';
const H0 = `0x${'a1'.repeat(32)}`;
const H1 = `0x${'b2'.repeat(32)}`;
const POLICY = `0x${'c3'.repeat(32)}`;
const SLOT = `0x${'d4'.repeat(32)}`;
const addr = n => `0x${n.toString(16).padStart(40, '0')}`;
const clone = object => structuredClone(object);

function syntheticRuntime(path, abi) {
  const name = path.split('/').at(-1).replace('.sol', '');
  const input = {
    language: 'Solidity',
    sources: { [path]: { content: readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8') } },
    settings: {
      optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun', metadata: { bytecodeHash: 'none' },
      outputSelection: { '*': { '*': ['abi', 'evm.deployedBytecode.object', 'evm.deployedBytecode.immutableReferences'] } },
    },
  };
  const compiler = process.env.JUDGING_TEST_SOLC ?? 'solc';
  assert.match(execFileSync(compiler, ['--version'], { encoding: 'utf8' }), /Version: 0\.8\.30\+commit\.73712a01/);
  const output = JSON.parse(execFileSync(compiler, ['--standard-json'], { input: JSON.stringify(input), encoding: 'utf8' }));
  const compiled = output.contracts[path][name];
  const sortAbi = entries => entries.slice().sort((a, b) => `${a.type}:${a.name}`.localeCompare(`${b.type}:${b.name}`));
  assert.deepEqual(sortAbi(abi), sortAbi(compiled.abi));
  const { object, immutableReferences } = compiled.evm.deployedBytecode;
  const bytecode = Buffer.from(object, 'hex');
  const references = Object.values(immutableReferences);
  assert.equal(references.length, 1);
  for (const { start, length } of references[0]) {
    assert.equal(length, 32);
    Buffer.from(addr(2).slice(2).padStart(64, '0'), 'hex').copy(bytecode, start);
  }
  return `0x${bytecode.toString('hex')}`;
}

const runtimes = [
  null,
  syntheticRuntime('src/ImdChristmasTree.sol', ABI),
  syntheticRuntime('src/v2/ImdChristmasTreeV2.sol', V2_ABI),
];

// Origin belongs only to the fixture. The contract's wishesPage has no purchase flag.
function fixture(version = 1, rule = 0) {
  const abi = version === 2 ? V2_ABI : ABI;
  const opts = version === 2 ? { chainId: CHAIN, contract: V2_CONTRACT, version } : { chainId: CHAIN, contract: CONTRACT };
  const entries = Array.from({ length: 12 }, (_, i) => ({
    author: addr(i + 10), wish: i === 4 ? '暖かい光 🐸🎄' : i === 5 ? '[byte]' : `Wish ${i}`,
    origin: i % 2 ? 'purchase' : 'free',
  }));
  const state = {
    SLOT_COUNT: 10000, wishCount: 12n, ornamentCount: 6n, deadline: 100n, settlementWindow: 100n,
    settlementEnd: 200n, launched: true, outcome: 0, refundsAvailable: false,
    failureRule: rule, failureRuleConfigured: true, judgingPolicySha256: POLICY,
    judgingPolicyURI: 'ipfs://published-policy', slotData: [1, SLOT], judge: addr(3),
    owner: addr(1), pendingOwner: addr(0), feeBeneficiary: addr(2), treasury: 10007n,
    shares: Array(10).fill(1000),
  };
  if (version === 2) Object.assign(state, { termsFrozen: true, shortfallDeclared: false });
  let canonical = H0;
  let currentHash = H1;
  let snapshotTime = 120n;
  let currentTime = 121n;
  let currentState = state;
  let shortPage = false;
  const calls = [];
  const client = {
    async getChainId() { return CHAIN; },
    async getBlockNumber() { return 101n; },
    async getBlock({ blockNumber }) {
      assert.equal(typeof blockNumber, 'bigint');
      return blockNumber === 100n
        ? { number: 100n, hash: canonical, timestamp: snapshotTime }
        : { number: 101n, hash: currentHash, timestamp: currentTime };
    },
    async request({ method, params }) {
      const [tx, tag] = params;
      assert.equal(tag.requireCanonical, true);
      if ((tag.blockHash === H0 && canonical !== H0) || (tag.blockHash === H1 && currentHash !== H1)) throw new Error('BLOCK_REORG: fixture hash replaced');
      assert.ok(tag.blockHash === H0 || tag.blockHash === H1);
      if (method === 'eth_getCode') return tx === opts.contract ? runtimes[version] : '0x';
      assert.equal(method, 'eth_call');
      assert.equal(tx.to, opts.contract);
      const { functionName, args } = decodeFunctionData({ abi, data: tx.data });
      calls.push({ functionName, args, blockHash: tag.blockHash });
      let result;
      if (functionName === 'wishesPage') {
        const [start, count] = args.map(Number);
        const page = entries.slice(start, start + count).map(({ author, wish }) => ({ author, wish }));
        result = shortPage && start === 5 ? page.slice(0, -1) : page;
      } else if (functionName === 'winnerSharesBps') result = (tag.blockHash === H1 ? currentState : state).shares[Number(args[0])];
      else result = (tag.blockHash === H1 ? currentState : state)[functionName];
      assert.notEqual(result, undefined, functionName);
      const response = encodeFunctionResult({ abi, functionName, result });
      // The generated page includes one malformed UTF-8 byte in a known sentinel string.
      return functionName === 'wishesPage' && version === 2
        ? response.replace('5b627974655d', '5b62797465ff')
        : response;
    },
  };
  return {
    client, entries, state, opts, calls: () => calls,
    changeCurrent: fn => { currentState = clone(state); fn(currentState); },
    reorg: () => { canonical = H1; }, reorgCurrent: () => { currentHash = H0; },
    times: (snapshot, current) => { snapshotTime = snapshot; currentTime = current; },
    shortPage: () => { shortPage = true; },
  };
}

function proposal(snapshot) {
  const shares = snapshot.commitments.winnerSharesBps;
  const treasury = BigInt(snapshot.finance.treasuryWei);
  const last = shares.findLastIndex(v => v > 0);
  let remaining = treasury;
  const winners = shares.map((share, i) => {
    const prize = i === last ? remaining : treasury * BigInt(share) / 10000n;
    remaining -= prize;
    return { wishId: String(i), author: snapshot.entries[i].author, prizeWei: String(prize) };
  });
  return {
    format: snapshot.source.contractVersion === 2 ? V2_RESULT_FORMAT : RESULT_FORMAT, source: clone(snapshot.source),
    block: { number: snapshot.block.number, hash: snapshot.block.hash },
    snapshotDigest: snapshot.digest, policySha256: snapshot.commitments.judgingPolicySha256,
    judge: snapshot.commitments.judge, winnerSharesBps: clone(shares), winners,
  };
}

const opts = { chainId: CHAIN, contract: CONTRACT };
function exportFixture(f) {
  return exportSnapshot(f.client, { ...f.opts, blockNumber: 100n, pageSize: 5, confirmations: 1 });
}
async function setup(f = fixture()) {
  const snapshot = await exportFixture(f);
  return { ...f, snapshot, result: proposal(snapshot) };
}
const codes = report => report.problems.map(p => p.code);

test('valid: pinned two-plus pages, multibyte bytes, equal entrant view, exact last-positive rounding', async () => {
  const { client, calls, entries, snapshot, result } = await setup();
  assert.ok(entries.some(e => e.origin === 'free'));
  assert.ok(entries.some(e => e.origin === 'purchase'));
  assert.deepEqual(snapshot.pagination.pages.map(p => p.returned), [5, 5, 2]);
  assert.equal(snapshot.entries[4].wishBytes, `0x${Buffer.from('暖かい光 🐸🎄').toString('hex')}`);
  assert.equal(snapshot.entries[4].id, '4');
  assert.equal(snapshot.counts.eligibleCount, '12');
  assert.deepEqual(judgingView(snapshot).entries.map(e => Object.keys(e)), Array.from({ length: 12 }, () => ['wishId', 'author', 'wishBytes', 'wishText']));
  assert.equal(JSON.stringify(judgingView(snapshot)).includes('origin'), false);
  assert.ok(calls().every(call => call.blockHash === H0));
  assert.equal(result.winners[0].prizeWei, '1000');
  assert.equal(result.winners[9].prizeWei, '1007');
  const report = await validateResult(client, opts, snapshot, result);
  assert.equal(report.settlementReady, true, JSON.stringify(report.problems));
  assert.deepEqual(report.settleArgs.wishIds, Array.from({ length: 10 }, (_, i) => String(i)));
  assert.equal(report.unsigned, true);
});

test('page shortfall aborts export', async () => {
  const f = fixture(); f.shortPage();
  await assert.rejects(exportSnapshot(f.client, { ...opts, blockNumber: 100n, pageSize: 5 }), /INCOMPLETE_PAGE: start 5/);
});

test('validation reports incomplete onchain pagination after the bound export', async () => {
  const f = await setup(); f.shortPage();
  const report = await validateResult(f.client, opts, f.snapshot, f.result);
  assert.ok(codes(report).includes('INCOMPLETE_PAGINATION'));
  assert.equal(report.settlementReady, false);
});

test('export rejects repeated authors across free and purchased pages', async () => {
  const f = fixture(); f.entries[7].author = f.entries[0].author;
  await assert.rejects(exportSnapshot(f.client, { ...opts, blockNumber: 100n, pageSize: 5 }), /DUPLICATE_AUTHOR/);
});

test('original arbitrary wish bytes survive ABI decoding', () => {
  const encoded = encodeFunctionResult({ abi: ABI, functionName: 'wishesPage', result: [{ author: addr(10), wish: 'A' }] });
  const pos = encoded.lastIndexOf('41');
  const damagedUtf8 = `${encoded.slice(0, pos)}ff${encoded.slice(pos + 2)}`;
  assert.deepEqual(decodeWishPage(damagedUtf8), [{ author: addr(10), wishBytes: '0xff' }]);
});

test('replaced canonical block aborts the export', async () => {
  const f = fixture();
  const original = f.client.request;
  f.client.request = async arg => {
    const answer = await original(arg);
    if (arg.method !== 'eth_call') return answer;
    const { functionName } = decodeFunctionData({ abi: ABI, data: arg.params[0].data });
    if (functionName === 'wishesPage') f.reorg();
    return answer;
  };
  await assert.rejects(exportSnapshot(f.client, { ...opts, blockNumber: 100n, pageSize: 5 }), /BLOCK_REORG/);
});

test('validation reports a replaced snapshot block', async () => {
  const f = await setup(); f.reorg();
  const report = await validateResult(f.client, opts, f.snapshot, f.result);
  assert.ok(codes(report).includes('BLOCK_REORG'));
  assert.equal(report.settlementReady, false);
});

for (const [name, mutate, reason] of [
  ['duplicate winner ID', p => { p.winners[1].wishId = '0'; p.winners[1].author = p.winners[0].author; }, 'DUPLICATE_WINNER'],
  ['missing winner row', p => { p.winners.pop(); }, 'WINNER_COUNT'],
  ['out of range ID', p => { p.winners[0].wishId = '12'; }, 'WINNER_RANGE'],
  ['wrong author', p => { p.winners[0].author = addr(99); }, 'WINNER_AUTHOR'],
  ['wrong prize', p => { p.winners[9].prizeWei = '1006'; }, 'PRIZE_AMOUNT'],
  ['wrong policy', p => { p.policySha256 = SLOT; }, 'RESULT_POLICY'],
  ['wrong judge', p => { p.judge = addr(99); }, 'RESULT_JUDGE'],
  ['wrong shares', p => { p.winnerSharesBps[0] = 900; }, 'RESULT_SHARES'],
  ['wrong chain', p => { p.source.chainId = 1; }, 'RESULT_SOURCE'],
  ['wrong contract', p => { p.source.contract = addr(99); }, 'RESULT_SOURCE'],
  ['wrong block hash', p => { p.block.hash = H1; }, 'RESULT_BLOCK'],
  ['wrong digest', p => { p.snapshotDigest = H1; }, 'RESULT_DIGEST'],
]) {
  test(`rejects ${name}: ${reason}`, async () => {
    const { client, snapshot, result } = await setup();
    mutate(result);
    const report = await validateResult(client, opts, snapshot, result);
    assert.equal(report.settlementReady, false);
    assert.ok(codes(report).includes(reason), JSON.stringify(report.problems));
  });
}

test('rejects a self-consistent substituted wish snapshot after onchain reread', async () => {
  const { client, snapshot, result } = await setup();
  snapshot.entries[0].wishBytes = '0x41';
  snapshot.digest = digestSnapshot(snapshot);
  result.snapshotDigest = snapshot.digest;
  const report = await validateResult(client, opts, snapshot, result);
  assert.ok(codes(report).includes('ONCHAIN_SNAPSHOT_MISMATCH'));
});

test('rejects incomplete pagination and missing original IDs', async () => {
  const { client, snapshot, result } = await setup();
  snapshot.pagination.pages.pop();
  snapshot.entries.splice(5, 1);
  snapshot.digest = digestSnapshot(snapshot); result.snapshotDigest = snapshot.digest;
  const report = await validateResult(client, opts, snapshot, result);
  assert.ok(codes(report).includes('INCOMPLETE_PAGINATION'));
  assert.ok(codes(report).includes('SNAPSHOT_ENTRY'));
});

test('malformed page manifest and terms produce a rejection report', async () => {
  const { client, snapshot, result } = await setup();
  snapshot.pagination.pages[1] = null;
  snapshot.commitments.judge = null;
  snapshot.digest = digestSnapshot(snapshot); result.snapshotDigest = snapshot.digest;
  const report = await validateResult(client, opts, snapshot, result);
  assert.ok(codes(report).includes('INCOMPLETE_PAGINATION'));
  assert.ok(codes(report).includes('SNAPSHOT_COMMITMENTS'));
});

test('refuses pre-cutoff, unset terms, refunding, timeout and changed treasury', async () => {
  for (const [name, change, reason] of [
    ['before cutoff', f => { f.state.deadline = 130n; f.state.settlementEnd = 230n; }, 'SNAPSHOT_BEFORE_CUTOFF'],
    ['unset policy', f => { f.state.judgingPolicySha256 = `0x${'0'.repeat(64)}`; }, 'TERMS_UNSET'],
    ['unlaunched', f => { f.state.launched = false; }, 'TERMS_UNSET'],
    ['refunding', f => { f.state.outcome = 2; f.state.refundsAvailable = true; }, 'OUTCOME_CLOSED'],
    ['timeout', f => { f.state.settlementEnd = 121n; f.state.settlementWindow = 21n; }, 'TIMING_OR_OUTCOME'],
    ['treasury changed', f => { f.changeCurrent(s => { s.treasury = 10008n; }); }, 'STATE_CHANGED'],
  ]) {
    const f = fixture();
    if (name === 'treasury changed') {
      const snap = await exportSnapshot(f.client, { ...opts, blockNumber: 100n, pageSize: 5 });
      const p = proposal(snap);
      change(f);
      const report = await validateResult(f.client, opts, snap, p);
      assert.ok(codes(report).includes(reason), name);
      continue;
    }
    change(f);
    const snap = await exportSnapshot(f.client, { ...opts, blockNumber: 100n, pageSize: 5 });
    const report = await validateResult(f.client, opts, snap, proposal(snap));
    assert.ok(codes(report).includes(reason), `${name}: ${JSON.stringify(report.problems)}`);
  }
});

test('rejects changed current policy, judge, shares and outcome after an otherwise valid snapshot', async () => {
  for (const [change, reason] of [
    [s => { s.judgingPolicySha256 = SLOT; }, 'STATE_CHANGED'],
    [s => { s.judge = addr(99); }, 'STATE_CHANGED'],
    [s => { s.shares = [10000, 0, 0, 0, 0, 0, 0, 0, 0, 0]; }, 'STATE_CHANGED'],
    [s => { s.outcome = 2; s.refundsAvailable = true; }, 'TIMING_OR_OUTCOME'],
  ]) {
    const f = await setup();
    f.changeCurrent(change);
    const report = await validateResult(f.client, opts, f.snapshot, f.result);
    assert.ok(codes(report).includes(reason), JSON.stringify(report.problems));
    assert.equal(report.settlementReady, false);
  }
});

test('rounding to a non-final last-positive index matches settle()', async () => {
  const f = fixture();
  f.state.shares = [3333, 0, 6667, 0, 0, 0, 0, 0, 0, 0];
  f.state.treasury = 1n;
  const snapshot = await exportSnapshot(f.client, { ...opts, blockNumber: 100n, pageSize: 5 });
  const p = proposal(snapshot);
  assert.deepEqual(p.winners.map(w => w.prizeWei), ['0', '0', '1', '0', '0', '0', '0', '0', '0', '0']);
  assert.equal((await validateResult(f.client, opts, snapshot, p)).settlementReady, true);
});

test('payout boundary: only first share positive gets all wei; zero-share rows receive zero', async () => {
  const f = fixture(); f.state.shares = [10000, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const snapshot = await exportSnapshot(f.client, { ...opts, blockNumber: 100n, pageSize: 5 });
  const p = proposal(snapshot);
  assert.deepEqual(p.winners.map(w => w.prizeWei), ['10007', '0', '0', '0', '0', '0', '0', '0', '0', '0']);
  assert.equal((await validateResult(f.client, opts, snapshot, p)).settlementReady, true);
});

test('snapshot digest and imported ABI are bound', async () => {
  const { snapshot } = await setup();
  assert.equal(snapshot.source.abiSha256, ABI_SHA256);
  assert.deepEqual(inspectSnapshot(snapshot), []);
  snapshot.entries[0].wishBytes = '0xdeadbeef';
  assert.ok(inspectSnapshot(snapshot).some(p => p.code === 'SNAPSHOT_DIGEST'));
});

async function cliRoundTrip(t, version) {
  const f = fixture(version, version === 2 ? 2 : 0);
  mkdirSync('test/scratch', { recursive: true });
  const dir = mkdtempSync('test/scratch/judging-cli-');
  const snapshotPath = `${dir}/snapshot.json`, resultPath = `${dir}/result.json`, reportPath = `${dir}/report.json`;
  const sourceArgs = ['--rpc', 'http://synthetic.invalid', '--chain', String(CHAIN), '--contract', f.opts.contract];
  if (version === 2) sourceArgs.push('--version', '2');
  const exported = await runCli(['export', ...sourceArgs, '--block', '100', '--page-size', '5', '--out', snapshotPath], f.client);
  assert.equal(exported.exitCode, 0);
  const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
  assert.equal(snapshot.entries.length, 12);
  assert.equal(JSON.parse(readFileSync(`${snapshotPath}.view.json`, 'utf8')).entries.length, 12);
  writeFileSync(resultPath, JSON.stringify(proposal(snapshot)));
  const validated = await runCli(['validate', ...sourceArgs, '--snapshot', snapshotPath, '--result', resultPath, '--report', reportPath], f.client);
  assert.equal(validated.exitCode, 0);
  assert.equal(JSON.parse(readFileSync(reportPath, 'utf8')).settlementReady, true);
  const bad = proposal(snapshot);
  bad.winners[1].wishId = bad.winners[0].wishId;
  bad.winners[1].author = bad.winners[0].author;
  const badResultPath = `${dir}/result-invalid.json`, badReportPath = `${dir}/report-invalid.json`;
  writeFileSync(badResultPath, JSON.stringify(bad));
  const rejected = await runCli(['validate', ...sourceArgs, '--snapshot', snapshotPath, '--result', badResultPath, '--report', badReportPath], f.client);
  assert.equal(rejected.exitCode, 2);
  assert.ok(codes(JSON.parse(readFileSync(badReportPath, 'utf8'))).includes('DUPLICATE_WINNER'));
  assert.ok(f.calls().some(call => call.functionName === 'wishesPage'));
  t.diagnostic(`synthetic V${version} CLI digest=${snapshot.digest} ready exit=0; invalid exit=2 (${rejected.summary.problems.map(p => p.code).join(', ')})`);
}

test('synthetic V1 legacy CLI export and validation round trip', t => cliRoundTrip(t, 1));
test('synthetic V2 explicit CLI export and validation round trip', t => cliRoundTrip(t, 2));

test('archived live V1 snapshot still has its original schema and digest', () => {
  const bytes = readFileSync(new URL('./evidence/sepolia-12294117.snapshot.json', import.meta.url));
  const snapshot = JSON.parse(bytes);
  assert.deepEqual(inspectSnapshot(snapshot), []);
  assert.equal(snapshot.digest, '0x051d2e4592c671d67d346ccb611082b56e599c107ec1e7ed9f870b29684066b5');
});

async function checkCase(t, f, expected) {
  const { snapshot, result } = await setup(f);
  const report = await validateResult(f.client, f.opts, snapshot, result);
  assert.equal(report.unsigned, true);
  assert.equal(report.settlementReady, expected.length === 0, JSON.stringify(report.problems));
  assert.deepEqual(codes(report), expected);
  assert.equal(report.checkedAtBlock.hash, H1);
  assert.equal(report.format, 'imd-judging-validation-v2');
  if (expected.length) assert.equal(report.settleArgs, null);
  t.diagnostic(`synthetic V2 rule=${snapshot.commitments.failureRule} digest=${snapshot.digest} ${expected.join(', ') || 'ready'}`);
  return { snapshot, result };
}

for (const rule of [0, 2]) {
  test(`synthetic V2 rule ${rule}: ready at inclusive deadline with zero-share rows and rounding dust`, async t => {
    const f = fixture(2, rule);
    f.times(100n, 100n);
    f.state.shares = [3333, 0, 3333, 3334, 0, 0, 0, 0, 0, 0];
    const { snapshot, result } = await checkCase(t, f, []);
    assert.deepEqual(snapshot.source, {
      chainId: CHAIN, contract: V2_CONTRACT, abiSha256: V2_ABI_SHA256,
      contractVersion: 2, runtimeCodeKeccak256: keccak256(runtimes[2]),
    });
    assert.equal(snapshot.commitments.termsFrozen, true);
    assert.equal(snapshot.commitments.shortfallDeclared, false);
    assert.deepEqual(result.winners.map(w => w.prizeWei), ['3335', '0', '3335', '3337', '0', '0', '0', '0', '0', '0']);
    assert.equal(judgingView(snapshot).format, 'imd-judging-view-v2');
    assert.equal(snapshot.entries[5].wishBytes, '0x5b62797465ff');
    assert.equal(judgingView(snapshot).entries[5].wishText, '[byte\ufffd');
    for (const row of judgingView(snapshot).entries) {
      assert.deepEqual(Object.keys(row), ['wishId', 'author', 'wishBytes', 'wishText']);
    }
    const wrongDust = clone(result);
    wrongDust.winners[3].prizeWei = '3336';
    wrongDust.winners[9].prizeWei = '1';
    assert.deepEqual(codes(await validateResult(f.client, f.opts, snapshot, wrongDust)), ['PRIZE_AMOUNT', 'PRIZE_AMOUNT']);
  });

  test(`synthetic V2 rule ${rule}: snapshot one second before deadline`, async t => {
    const f = fixture(2, rule);
    f.times(99n, 100n);
    await checkCase(t, f, ['SNAPSHOT_BEFORE_CUTOFF']);
  });

  test(`synthetic V2 rule ${rule}: declared shortfall at the snapshot`, async t => {
    const f = fixture(2, rule);
    f.state.shortfallDeclared = true;
    f.state.outcome = rule === 0 ? 2 : 0;
    f.state.refundsAvailable = rule === 0;
    await checkCase(t, f, rule === 0
      ? ['SHORTFALL_DECLARED', 'OUTCOME_CLOSED', 'TIMING_OR_OUTCOME']
      : ['SHORTFALL_DECLARED']);
  });

  test(`synthetic V2 rule ${rule}: declaration after export and before timeout`, async t => {
    const f = fixture(2, rule);
    f.changeCurrent(s => {
      s.shortfallDeclared = true;
      s.outcome = rule === 0 ? 2 : 0;
      s.refundsAvailable = rule === 0;
    });
    await checkCase(t, f, rule === 0
      ? ['STATE_CHANGED', 'SHORTFALL_DECLARED', 'TIMING_OR_OUTCOME']
      : ['STATE_CHANGED', 'SHORTFALL_DECLARED']);
  });

  test(`synthetic V2 rule ${rule}: exclusive settlement end and opened refunds`, async t => {
    const f = fixture(2, rule);
    f.times(199n, 199n);
    await checkCase(t, f, []);
    f.times(199n, 200n);
    f.changeCurrent(s => { s.refundsAvailable = true; });
    await checkCase(t, f, ['TIMING_OR_OUTCOME']);
    f.times(200n, 201n);
    f.state.refundsAvailable = true;
    await checkCase(t, f, ['SNAPSHOT_AFTER_WINDOW', 'OUTCOME_CLOSED', 'TIMING_OR_OUTCOME']);
  });

  test(`synthetic V2 rule ${rule}: fewer than ten wishes at the deadline`, async () => {
    const f = fixture(2, rule);
    const { result } = await setup(f);
    f.state.wishCount = 9n;
    f.state.refundsAvailable = rule === 0;
    const snapshot = await exportFixture(f);
    result.snapshotDigest = snapshot.digest;
    const report = await validateResult(f.client, f.opts, snapshot, result);
    assert.equal(report.settlementReady, false);
    assert.ok(codes(report).includes('ENTRY_SHORTFALL'));
    assert.ok(codes(report).includes('WINNER_RANGE'));
    assert.equal(snapshot.finance.refundsAvailable, rule === 0);
  });
}

test('synthetic V2 deferred declaration still blocks settlement when refunds open at timeout', async t => {
  const f = fixture(2, 2);
  f.state.shortfallDeclared = true;
  f.times(199n, 200n);
  f.changeCurrent(s => { s.refundsAvailable = true; });
  await checkCase(t, f, ['SHORTFALL_DECLARED', 'TIMING_OR_OUTCOME']);
});

test('synthetic V2 missing freeze and changed frozen terms fail closed', async t => {
  const f = fixture(2, 2);
  f.state.termsFrozen = false;
  f.state.launched = false;
  await checkCase(t, f, ['TERMS_NOT_FROZEN', 'TERMS_UNSET', 'TIMING_OR_OUTCOME']);
  f.state.termsFrozen = true;
  f.state.launched = true;
  f.changeCurrent(s => { s.termsFrozen = false; });
  await checkCase(t, f, ['STATE_CHANGED', 'TERMS_NOT_FROZEN']);
});

test('explicit selection rejects unsupported versions, runtimes, chains, addresses and rules', async () => {
  const v1 = fixture();
  const v2 = fixture(2, 2);
  for (const [f, overrides, reason] of [
    [v1, { version: 2 }, /UNSUPPORTED_CONTRACT/],
    [v2, { version: 1 }, /UNSUPPORTED_CONTRACT/],
    [v2, { version: 3 }, /UNSUPPORTED_VERSION/],
    [v2, { chainId: 1 }, /CHAIN_MISMATCH/],
    [v2, { contract: addr(99) }, /UNSUPPORTED_CONTRACT/],
  ]) await assert.rejects(exportSnapshot(f.client, { ...f.opts, ...overrides, blockNumber: 100n }), reason);

  const original = v2.client.request;
  v2.client.request = arg => arg.method === 'eth_getCode' ? runtimes[2].replace(/^0x../, '0xff') : original(arg);
  await assert.rejects(exportFixture(v2), /UNSUPPORTED_CONTRACT/);
  v2.client.request = original;
  v1.state.failureRule = 2;
  v2.state.failureRule = 1;
  await assert.rejects(exportFixture(v1), /UNSUPPORTED_RULE/);
  await assert.rejects(exportFixture(v2), /UNSUPPORTED_RULE/);
});

test('V2 validation rejects source bindings and cross-version result formats', async () => {
  const f = await setup(fixture(2, 2));
  const validate = (s, p, o = f.opts) => validateResult(f.client, o, s, p);
  for (const overrides of [{ version: 1 }, { chainId: 1 }, { contract: addr(99) }]) {
    assert.deepEqual(codes(await validate(f.snapshot, f.result, { ...f.opts, ...overrides })), ['SOURCE_MISMATCH']);
  }
  for (const overrides of [{ abiSha256: ABI_SHA256 }, { contractVersion: 1 }, { runtimeCodeKeccak256: 'invalid' }]) {
    const snapshot = clone(f.snapshot);
    Object.assign(snapshot.source, overrides);
    snapshot.digest = digestSnapshot(snapshot);
    assert.deepEqual(codes(await validate(snapshot, proposal(snapshot))), ['SNAPSHOT_SOURCE']);
  }
  assert.deepEqual(codes(await validate(f.snapshot, { ...f.result, format: RESULT_FORMAT })), ['RESULT_FORMAT']);
  assert.deepEqual(codes(await validate(f.snapshot, { ...f.result, source: { ...f.result.source, abiSha256: ABI_SHA256 } })), ['RESULT_SOURCE']);
  f.client.getChainId = async () => 1;
  assert.deepEqual(codes(await validate(f.snapshot, f.result)), ['CHAIN_MISMATCH']);
});

test('V2 canonical reread rejects substituted raw wishes, flags, supported rules and runtime hashes', async () => {
  const f = await setup(fixture(2, 2));
  for (const mutate of [
    s => { s.entries[5].wishBytes = '0xff'; },
    s => { s.commitments.termsFrozen = false; },
    s => { s.commitments.shortfallDeclared = true; },
    s => { s.commitments.failureRule = 0; },
    s => { s.source.runtimeCodeKeccak256 = H1; },
  ]) {
    const snapshot = clone(f.snapshot);
    mutate(snapshot);
    assert.ok(codes(await validateResult(f.client, f.opts, snapshot, f.result)).includes('SNAPSHOT_DIGEST'));
    snapshot.digest = digestSnapshot(snapshot);
    assert.deepEqual(codes(await validateResult(f.client, f.opts, snapshot, proposal(snapshot))), ['ONCHAIN_SNAPSHOT_MISMATCH']);
  }
  for (const field of ['termsFrozen', 'shortfallDeclared']) {
    const snapshot = clone(f.snapshot);
    delete snapshot.commitments[field];
    snapshot.digest = digestSnapshot(snapshot);
    assert.deepEqual(codes(await validateResult(f.client, f.opts, snapshot, proposal(snapshot))), ['SNAPSHOT_COMMITMENTS']);
  }
});

test('V2 validation rejects incomplete pages, duplicate entry IDs and authors', async () => {
  const f = await setup(fixture(2, 2));
  for (const [mutate, reason] of [
    [s => { s.pagination.pages[1].returned--; }, 'INCOMPLETE_PAGINATION'],
    [s => { s.entries[1].id = s.entries[0].id; }, 'SNAPSHOT_ENTRY'],
    [s => { s.entries[7].author = s.entries[0].author; }, 'DUPLICATE_AUTHOR'],
  ]) {
    const snapshot = clone(f.snapshot);
    mutate(snapshot);
    snapshot.digest = digestSnapshot(snapshot);
    assert.deepEqual(codes(await validateResult(f.client, f.opts, snapshot, proposal(snapshot))), [reason]);
  }
  f.shortPage();
  assert.deepEqual(codes(await validateResult(f.client, f.opts, f.snapshot, f.result)), ['INCOMPLETE_PAGINATION']);
});

test('V2 validation rejects invalid ten-winner vectors', async () => {
  const f = await setup(fixture(2, 2));
  for (const [mutate, reason] of [
    [p => { p.winners.push(p.winners[0]); }, 'WINNER_COUNT'],
    [p => { p.winners.pop(); }, 'WINNER_COUNT'],
    [p => { p.winners[0].wishId = '01'; }, 'WINNER_ID'],
    [p => { p.winners[1].wishId = '0'; p.winners[1].author = p.winners[0].author; }, 'DUPLICATE_WINNER'],
    [p => { p.winners[0].wishId = '12'; }, 'WINNER_RANGE'],
    [p => { p.winners[0].author = p.winners[1].author; }, 'WINNER_AUTHOR'],
    [p => { p.winners[0].prizeWei = '-1'; }, 'PRIZE_FORMAT'],
  ]) {
    const result = clone(f.result);
    mutate(result);
    assert.deepEqual(codes(await validateResult(f.client, f.opts, f.snapshot, result)), [reason]);
  }
});

test('V2 current revalidation rejects changed shares, commitments and unsupported rules', async () => {
  const f = await setup(fixture(2, 2));
  for (const [mutate, reason] of [
    [s => { s.judgingPolicySha256 = SLOT; }, 'STATE_CHANGED'],
    [s => { s.judgingPolicyURI = 'ipfs://changed-policy'; }, 'STATE_CHANGED'],
    [s => { s.slotData = [2, POLICY]; }, 'STATE_CHANGED'],
    [s => { s.judge = addr(99); }, 'STATE_CHANGED'],
    [s => { s.shares = [10000, 0, 0, 0, 0, 0, 0, 0, 0, 0]; }, 'STATE_CHANGED'],
    [s => { s.failureRule = 0; }, 'STATE_CHANGED'],
    [s => { s.failureRule = 1; }, 'UNSUPPORTED_RULE'],
    [s => { s.treasury++; }, 'STATE_CHANGED'],
  ]) {
    f.changeCurrent(mutate);
    assert.deepEqual(codes(await validateResult(f.client, f.opts, f.snapshot, f.result)), [reason]);
  }
  f.state.shares[0]--;
  const snapshot = await exportFixture(f);
  f.changeCurrent(() => {});
  assert.deepEqual(codes(await validateResult(f.client, f.opts, snapshot, proposal(snapshot))), ['TERMS_UNSET']);
});

test('V2 rejects reorgs of either anchor during current reads', async () => {
  for (const reorg of ['reorg', 'reorgCurrent']) {
    const f = await setup(fixture(2, 2));
    const original = f.client.request;
    f.client.request = async arg => {
      const answer = await original(arg);
      if (arg.method === 'eth_call' && arg.params[1].blockHash === H1) {
        const { functionName, args } = decodeFunctionData({ abi: V2_ABI, data: arg.params[0].data });
        if (functionName === 'winnerSharesBps' && args[0] === 9n) f[reorg]();
      }
      return answer;
    };
    const report = await validateResult(f.client, f.opts, f.snapshot, f.result);
    assert.deepEqual(codes(report), ['BLOCK_REORG']);
    assert.equal(report.checkedAtBlock, null);
    assert.equal(report.settleArgs, null);
  }
});

test('V2 requires the same runtime at the current canonical block', async () => {
  const f = await setup(fixture(2, 2));
  const original = f.client.request;
  f.client.request = arg => arg.method === 'eth_getCode' && arg.params[1].blockHash === H1
    ? runtimes[1]
    : original(arg);
  const report = await validateResult(f.client, f.opts, f.snapshot, f.result);
  assert.deepEqual(codes(report), ['UNSUPPORTED_CONTRACT']);
  assert.equal(report.checkedAtBlock, null);
  assert.equal(report.settleArgs, null);
});
