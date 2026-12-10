import { decodeFunctionResult, encodeFunctionData, getAddress, isAddress } from 'viem';
import { contractVersion, readRuntime, sha256, snapshotVersion } from './versions.mjs';

export const { abiPath: ABI_PATH, abi: ABI, abiSha256: ABI_SHA256, snapshotFormat: FORMAT, resultFormat: RESULT_FORMAT } = contractVersion(1);
export const { abiPath: V2_ABI_PATH, abi: V2_ABI, abiSha256: V2_ABI_SHA256, snapshotFormat: V2_FORMAT, resultFormat: V2_RESULT_FORMAT } = contractVersion(2);
export const ZERO_HASH = `0x${'0'.repeat(64)}`;
export const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
export function digestSnapshot(snapshot) {
  const { digest: _digest, ...body } = snapshot;
  return sha256(Buffer.from(canonical(body), 'utf8'));
}
const dec = value => String(value);
const low = value => value.toLowerCase();
const positiveInt = value => Number.isSafeInteger(value) && value >= 0;
const decimal = value => typeof value === 'string' && value.length <= 78 && /^(0|[1-9][0-9]*)$/.test(value);
const hash = value => typeof value === 'string' && /^0x[0-9a-f]{64}$/.test(value);
const byteHex = value => typeof value === 'string' && /^0x(?:[0-9a-f]{2})*$/.test(value);
function address(value) { return typeof value === 'string' && isAddress(value, { strict: false }) && value === low(value); }
function problem(code, detail) { return { code, detail }; }

export async function assertCanonical(client, block) {
  const atHeight = await client.getBlock({ blockNumber: BigInt(block.number), includeTransactions: false });
  if (!atHeight.hash || atHeight.number !== BigInt(block.number) || low(atHeight.hash) !== low(block.hash)) throw new Error('BLOCK_REORG: block hash is no longer canonical at its height');
  return atHeight;
}

// Read the byte strings from the raw ABI result. Solidity strings are arbitrary bytes; a normal
// ABI string decoder can replace invalid UTF-8 and lose the bytes that the contract recorded.
export function decodeWishPage(raw) {
  if (typeof raw !== 'string' || !/^0x(?:[0-9a-fA-F]{2})*$/.test(raw)) throw new Error('Invalid wishesPage ABI response');
  const hex = raw.slice(2).toLowerCase();
  function word(at) {
    if (!Number.isSafeInteger(at) || at < 0 || at + 32 > hex.length / 2) throw new Error('Truncated wishesPage ABI response');
    return BigInt(`0x${hex.slice(at * 2, (at + 32) * 2)}`);
  }
  function offset(value) {
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Oversized wishesPage ABI offset');
    return Number(value);
  }
  const base = offset(word(0));
  const length = offset(word(base));
  if (length > 10000) throw new Error('Oversized wishesPage response');
  const heads = base + 32;
  if (heads + 32 * length > hex.length / 2) throw new Error('Truncated wishesPage heads');
  const out = [];
  for (let i = 0; i < length; i++) {
    const tuple = heads + offset(word(heads + i * 32));
    const authorWord = word(tuple);
    if (authorWord >> 160n) throw new Error('Invalid author ABI word');
    const author = low(getAddress(`0x${authorWord.toString(16).padStart(40, '0')}`));
    const stringAt = tuple + offset(word(tuple + 32));
    const byteLength = offset(word(stringAt));
    const from = stringAt + 32;
    if (from + byteLength > hex.length / 2) throw new Error('Truncated wish bytes');
    const wishBytes = `0x${hex.slice(from * 2, (from + byteLength) * 2)}`;
    out.push({ author, wishBytes });
  }
  return out;
}

function wishText(wishBytes) {
  return new TextDecoder('utf-8', { fatal: false }).decode(Buffer.from(wishBytes.slice(2), 'hex'));
}

function reader(client, contract, blockHash, abi) {
  return async (functionName, args = []) => {
    const data = encodeFunctionData({ abi, functionName, args });
    const raw = await client.request({ method: 'eth_call', params: [{ to: contract, data }, { blockHash, requireCanonical: true }] });
    if (typeof raw !== 'string' || raw === '0x') throw new Error(`${functionName}: empty pinned call`);
    return functionName === 'wishesPage' ? decodeWishPage(raw) : decodeFunctionResult({ abi, functionName, data: raw });
  };
}

async function readState(read, version, beneficiary) {
  const names = [
    'SLOT_COUNT', 'wishCount', 'ornamentCount', 'deadline', 'settlementWindow', 'settlementEnd', 'launched',
    'outcome', 'refundsAvailable', 'failureRule', 'failureRuleConfigured', 'judgingPolicySha256',
    'judgingPolicyURI', 'slotData', 'judge', 'owner', 'pendingOwner', 'feeBeneficiary', 'treasury',
  ];
  if (version.number === 2) names.push('termsFrozen', 'shortfallDeclared');
  const values = await Promise.all(names.map(name => read(name)));
  const state = Object.fromEntries(names.map((name, i) => [name, values[i]]));
  if (low(state.feeBeneficiary) !== beneficiary) throw new Error('UNSUPPORTED_CONTRACT: fee beneficiary differs from runtime');
  if (!version.rules.includes(Number(state.failureRule))) throw new Error(`UNSUPPORTED_RULE: V${version.number} rule ${state.failureRule}`);
  state.shares = await Promise.all(Array.from({ length: 10 }, (_, i) => read('winnerSharesBps', [BigInt(i)])));
  return state;
}

function stateFields(state, version) {
  return {
    counts: { wishCount: dec(state.wishCount), eligibleCount: dec(state.wishCount), ornamentCount: dec(state.ornamentCount), slotCount: Number(state.SLOT_COUNT) },
    cutoff: { deadlineUtc: dec(state.deadline), settlementWindowSeconds: dec(state.settlementWindow), settlementEndUtc: dec(state.settlementEnd) },
    commitments: {
      judgingPolicySha256: low(state.judgingPolicySha256), judgingPolicyURI: state.judgingPolicyURI,
      slotDataVersion: Number(state.slotData[0]), slotDataSha256: low(state.slotData[1]),
      judge: low(state.judge), winnerSharesBps: state.shares.map(Number),
      failureRule: Number(state.failureRule), failureRuleConfigured: state.failureRuleConfigured,
      launched: state.launched, outcome: Number(state.outcome),
      owner: low(state.owner), pendingOwner: low(state.pendingOwner), feeBeneficiary: low(state.feeBeneficiary),
      ...(version.number === 2 ? { termsFrozen: state.termsFrozen, shortfallDeclared: state.shortfallDeclared } : {}),
    },
    finance: { treasuryWei: dec(state.treasury), refundsAvailable: state.refundsAvailable },
  };
}

export async function exportSnapshot(client, { chainId, contract, version: number = 1, blockNumber, confirmations = 2, pageSize = 100 }) {
  const version = contractVersion(number);
  if (!positiveInt(chainId) || chainId === 0 || !isAddress(contract, { strict: false }) || low(contract) === ZERO_ADDRESS) throw new Error('Invalid chain or contract');
  if (!positiveInt(confirmations) || !positiveInt(pageSize) || pageSize < 1 || pageSize > 1000) throw new Error('Invalid confirmations or page size');
  const actualChain = await client.getChainId();
  if (actualChain !== chainId) throw new Error(`CHAIN_MISMATCH: expected ${chainId}, RPC returned ${actualChain}`);
  const head = await client.getBlockNumber();
  const chosen = blockNumber === undefined ? (head > BigInt(confirmations) ? head - BigInt(confirmations) : head) : BigInt(blockNumber);
  if (chosen < 0n || chosen > head) throw new Error('Requested block is outside the RPC chain height');
  const block = await client.getBlock({ blockNumber: chosen, includeTransactions: false });
  if (!block.hash || block.number !== chosen) throw new Error('Block has no matching hash or number');
  const pinned = { number: dec(chosen), hash: low(block.hash), timestampUtc: dec(block.timestamp), confirmations };
  const runtime = await readRuntime(client, version, contract, block.hash);
  const read = reader(client, contract, block.hash, version.abi);
  const state = await readState(read, version, runtime.beneficiary);
  const total = state.wishCount;
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Wish count exceeds safe indexing');
  const entries = [], pages = [];
  for (let start = 0n; start < total; start += BigInt(pageSize)) {
    const count = total - start < BigInt(pageSize) ? total - start : BigInt(pageSize);
    const page = await read('wishesPage', [start, count]);
    if (page.length !== Number(count)) throw new Error(`INCOMPLETE_PAGE: start ${start}, expected ${count}, received ${page.length}`);
    pages.push({ start: dec(start), requested: Number(count), returned: page.length });
    for (let i = 0; i < page.length; i++) {
      entries.push({ id: dec(start + BigInt(i)), author: page[i].author, wishBytes: page[i].wishBytes });
    }
  }
  const seen = new Set();
  for (const entry of entries) {
    if (seen.has(entry.author)) throw new Error(`DUPLICATE_AUTHOR: wish ${entry.id}`);
    seen.add(entry.author);
  }
  const atEnd = await assertCanonical(client, pinned);
  if (dec(atEnd.timestamp) !== pinned.timestampUtc) throw new Error('BLOCK_REORG: timestamp changed');
  const snapshot = {
    format: version.snapshotFormat,
    source: {
      chainId, contract: low(contract), abiSha256: version.abiSha256,
      ...(version.number === 2 ? { contractVersion: version.number, runtimeCodeKeccak256: runtime.runtimeCodeKeccak256 } : {}),
    },
    block: pinned,
    ...stateFields(state, version),
    pagination: { pageSize, pages },
    entries,
  };
  snapshot.digest = digestSnapshot(snapshot);
  return snapshot;
}

export function judgingView(snapshot) {
  const version = snapshotVersion(snapshot?.format);
  if (!version) throw new Error('SNAPSHOT_FORMAT: unknown snapshot format');
  return {
    format: version.viewFormat, snapshotDigest: snapshot.digest,
    entries: snapshot.entries.map(e => ({ wishId: e.id, author: e.author, wishBytes: e.wishBytes, wishText: wishText(e.wishBytes) })),
  };
}

export function inspectSnapshot(snapshot) {
  const issues = [];
  const add = (code, detail) => issues.push(problem(code, detail));
  const version = snapshotVersion(snapshot?.format);
  if (!version) return [problem('SNAPSHOT_FORMAT', 'Unknown snapshot format')];
  const source = snapshot.source;
  if (!source || !positiveInt(source.chainId) || source.chainId === 0 || !address(source.contract) || source.contract === ZERO_ADDRESS
    || source.abiSha256 !== version.abiSha256
    || (version.number === 2 && (source.contractVersion !== version.number || !hash(source.runtimeCodeKeccak256)))
    || (version.number === 1 && (source.contractVersion !== undefined || source.runtimeCodeKeccak256 !== undefined))) {
    add('SNAPSHOT_SOURCE', 'Invalid chain, contract, version, ABI or runtime binding');
  }
  if (!snapshot.block || !decimal(snapshot.block.number) || !hash(snapshot.block.hash) || !decimal(snapshot.block.timestampUtc) || !positiveInt(snapshot.block.confirmations)) add('SNAPSHOT_BLOCK', 'Missing block number/hash provenance');
  if (!snapshot.counts || !decimal(snapshot.counts.wishCount) || snapshot.counts.eligibleCount !== snapshot.counts.wishCount || !decimal(snapshot.counts.ornamentCount) || snapshot.counts.slotCount !== 10000) add('SNAPSHOT_COUNTS', 'Invalid recorded counts');
  if (!snapshot.cutoff || !decimal(snapshot.cutoff.deadlineUtc) || !decimal(snapshot.cutoff.settlementWindowSeconds) || !decimal(snapshot.cutoff.settlementEndUtc)) add('SNAPSHOT_CUTOFF', 'Invalid UTC cutoff or settlement window');
  if (
    !snapshot.commitments || !hash(snapshot.commitments.judgingPolicySha256)
    || typeof snapshot.commitments.judgingPolicyURI !== 'string'
    || !hash(snapshot.commitments.slotDataSha256)
    || !positiveInt(snapshot.commitments.slotDataVersion)
    || !address(snapshot.commitments.judge) || !address(snapshot.commitments.owner)
    || !address(snapshot.commitments.pendingOwner) || !address(snapshot.commitments.feeBeneficiary)
    || !positiveInt(snapshot.commitments.failureRule)
    || typeof snapshot.commitments.failureRuleConfigured !== 'boolean'
    || typeof snapshot.commitments.launched !== 'boolean'
    || !positiveInt(snapshot.commitments.outcome)
    || !Array.isArray(snapshot.commitments.winnerSharesBps)
    || snapshot.commitments.winnerSharesBps.length !== 10
    || !snapshot.commitments.winnerSharesBps.every(v => Number.isInteger(v) && v >= 0 && v <= 10000)
    || (version.number === 2 && (typeof snapshot.commitments.termsFrozen !== 'boolean' || typeof snapshot.commitments.shortfallDeclared !== 'boolean'))
    || (version.number === 1 && (snapshot.commitments.termsFrozen !== undefined || snapshot.commitments.shortfallDeclared !== undefined))
  ) add('SNAPSHOT_COMMITMENTS', 'Invalid policy, judge, shares or terms');
  if (positiveInt(snapshot.commitments?.failureRule) && !version.rules.includes(snapshot.commitments.failureRule)) {
    add('UNSUPPORTED_RULE', `V${version.number} does not support this failure rule`);
  }
  if (!snapshot.finance || !decimal(snapshot.finance.treasuryWei) || typeof snapshot.finance.refundsAvailable !== 'boolean') add('SNAPSHOT_FINANCE', 'Invalid treasury or refund flag');
  if (!Array.isArray(snapshot.entries) || !snapshot.pagination || !positiveInt(snapshot.pagination.pageSize) || snapshot.pagination.pageSize < 1 || snapshot.pagination.pageSize > 1000 || !Array.isArray(snapshot.pagination.pages)) {
    add('INCOMPLETE_PAGINATION', 'Missing entries or page manifest');
  } else if (snapshot.counts && decimal(snapshot.counts.wishCount)) {
    const count = BigInt(snapshot.counts.wishCount);
    if (BigInt(snapshot.entries.length) !== count) add('INCOMPLETE_PAGINATION', 'Entry count differs from onchain count');
    const expectedPages = count === 0n ? 0n : (count + BigInt(snapshot.pagination.pageSize) - 1n) / BigInt(snapshot.pagination.pageSize);
    if (BigInt(snapshot.pagination.pages.length) !== expectedPages) add('INCOMPLETE_PAGINATION', 'Page count is incomplete');
    for (let i = 0; i < snapshot.pagination.pages.length; i++) {
      const p = snapshot.pagination.pages[i];
      const start = BigInt(i) * BigInt(snapshot.pagination.pageSize);
      const length = Number(count - start < BigInt(snapshot.pagination.pageSize) ? count - start : BigInt(snapshot.pagination.pageSize));
      if (!p || p.start !== dec(start) || p.requested !== length || p.returned !== length) add('INCOMPLETE_PAGINATION', `Page ${i} is incomplete or out of order`);
    }
    const authors = new Set();
    for (let i = 0; i < snapshot.entries.length; i++) {
      const e = snapshot.entries[i];
      if (!e || e.id !== dec(i) || !address(e.author) || !byteHex(e.wishBytes)) add('SNAPSHOT_ENTRY', `Entry ${i} has invalid ID, author or wish bytes`);
      else if (authors.has(e.author)) add('DUPLICATE_AUTHOR', `Author repeated at wish ${i}`);
      else authors.add(e.author);
    }
  }
  if (!hash(snapshot.digest) || snapshot.digest !== digestSnapshot(snapshot)) add('SNAPSHOT_DIGEST', 'Canonical snapshot digest differs');
  return issues;
}

function same(a, b) { return canonical(a) === canonical(b); }

function inspectProposal(snapshot, proposal, version, add) {
  if (!proposal || proposal.format !== version.resultFormat) { add('RESULT_FORMAT', 'Result format must match the selected contract version'); return; }
  if (!same(proposal.source, snapshot.source)) add('RESULT_SOURCE', 'Result chain, contract or ABI differs from snapshot');
  if (!same(proposal.block, { number: snapshot.block.number, hash: snapshot.block.hash })) add('RESULT_BLOCK', 'Result block number/hash differs from snapshot');
  if (proposal.snapshotDigest !== snapshot.digest) add('RESULT_DIGEST', 'Result names another snapshot digest');
  if (proposal.policySha256 !== snapshot.commitments.judgingPolicySha256) add('RESULT_POLICY', 'Result policy commitment differs');
  if (proposal.judge !== snapshot.commitments.judge) add('RESULT_JUDGE', 'Result judge differs');
  if (!same(proposal.winnerSharesBps, snapshot.commitments.winnerSharesBps)) add('RESULT_SHARES', 'Result shares differ');
  if (!Array.isArray(proposal.winners) || proposal.winners.length !== 10) { add('WINNER_COUNT', 'Exactly ten ordered winners are required'); return; }
  const seen = new Set();
  const treasury = BigInt(snapshot.finance.treasuryWei);
  const shares = snapshot.commitments.winnerSharesBps;
  const validShares = shares.reduce((sum, share) => sum + share, 0) === 10000;
  const lastPositive = shares.findLastIndex(v => v !== 0);
  let remaining = treasury;
  for (let i = 0; i < 10; i++) {
    const w = proposal.winners[i];
    if (!decimal(w?.prizeWei)) add('PRIZE_FORMAT', `Winner ${i} prize is not unsigned integer wei`);
    if (validShares) {
      const expected = i === lastPositive ? remaining : treasury * BigInt(shares[i]) / 10000n;
      remaining -= expected;
      if (decimal(w?.prizeWei) && BigInt(w.prizeWei) !== expected) add('PRIZE_AMOUNT', `Winner ${i} expected ${expected} wei`);
    }
    if (!w || !decimal(w.wishId)) { add('WINNER_ID', `Winner ${i} has no integer wish ID`); continue; }
    if (seen.has(w.wishId)) add('DUPLICATE_WINNER', `Wish ID ${w.wishId} appears twice`);
    seen.add(w.wishId);
    const index = BigInt(w.wishId);
    if (index >= BigInt(snapshot.entries?.length ?? 0)) add('WINNER_RANGE', `Wish ID ${w.wishId} is out of range`);
    else if (w.author !== snapshot.entries[Number(index)].author) add('WINNER_AUTHOR', `Author differs for wish ID ${w.wishId}`);
  }
}

function inspectTerms(snapshot, version, add) {
  const c = snapshot.commitments;
  const cutoff = snapshot.cutoff;
  if (version.number === 2 && !c.termsFrozen) add('TERMS_NOT_FROZEN', 'V2 terms were not frozen at the snapshot');
  if (
    !c.launched || !c.failureRuleConfigured || c.judgingPolicySha256 === ZERO_HASH
    || c.slotDataVersion < 1 || c.slotDataSha256 === ZERO_HASH
    || c.judge === ZERO_ADDRESS || [c.owner, c.pendingOwner, c.feeBeneficiary].includes(c.judge)
    || c.winnerSharesBps.reduce((a, b) => a + b, 0) !== 10000
    || BigInt(cutoff.deadlineUtc) === 0n || BigInt(cutoff.settlementWindowSeconds) === 0n
    || BigInt(cutoff.settlementEndUtc) !== BigInt(cutoff.deadlineUtc) + BigInt(cutoff.settlementWindowSeconds)
  ) add('TERMS_UNSET', 'Launch, policy, judge, shares, slot data, deadline or refund terms are missing or invalid');
  if (BigInt(snapshot.block.timestampUtc) < BigInt(cutoff.deadlineUtc)) add('SNAPSHOT_BEFORE_CUTOFF', 'Snapshot predates the entry deadline');
  if (BigInt(snapshot.block.timestampUtc) >= BigInt(cutoff.settlementEndUtc)) add('SNAPSHOT_AFTER_WINDOW', 'Snapshot is at or after settlement timeout');
  if (BigInt(snapshot.counts.wishCount) < 10n) add('ENTRY_SHORTFALL', 'Fewer than ten wishes were recorded');
  if (c.shortfallDeclared) add('SHORTFALL_DECLARED', 'A declaration at the snapshot closed settlement');
  if (c.outcome !== 0 || snapshot.finance.refundsAvailable) add('OUTCOME_CLOSED', 'Snapshot outcome/refund state disallows settlement');
}

function inspectCurrent(snapshot, current, add) {
  if (!same(current.counts, snapshot.counts) || current.finance.treasuryWei !== snapshot.finance.treasuryWei) {
    add('STATE_CHANGED', 'Current counts or treasury differ from snapshot');
  }
  if (!same(current.cutoff, snapshot.cutoff) || !same(current.commitments, snapshot.commitments)) {
    add('STATE_CHANGED', 'Current terms or outcome differ from snapshot');
  }
  if (current.commitments.termsFrozen === false && snapshot.commitments.termsFrozen) {
    add('TERMS_NOT_FROZEN', 'V2 terms are unfrozen at the current block');
  }
  if (current.commitments.shortfallDeclared && !snapshot.commitments.shortfallDeclared) {
    add('SHORTFALL_DECLARED', 'A declaration since the snapshot closed settlement');
  }
  if (
    !current.commitments.launched || current.commitments.outcome !== 0 || current.finance.refundsAvailable
    || current.blockTime < BigInt(snapshot.cutoff.deadlineUtc) || current.blockTime >= BigInt(snapshot.cutoff.settlementEndUtc)
  ) add('TIMING_OR_OUTCOME', 'Current chain time, refund state or outcome disallows settlement');
}

function readFailure(error, fallback) {
  const message = String(error?.message ?? '');
  for (const code of ['BLOCK_REORG', 'CHAIN_MISMATCH', 'UNSUPPORTED_CONTRACT', 'UNSUPPORTED_RULE']) {
    if (message.includes(`${code}:`)) return code;
  }
  return message.includes('INCOMPLETE_PAGE:') ? 'INCOMPLETE_PAGINATION' : fallback;
}

export async function validateResult(client, { chainId, contract, version: number = 1 }, snapshot, proposal) {
  const version = contractVersion(number);
  const problems = inspectSnapshot(snapshot);
  const add = (code, detail) => problems.push(problem(code, detail));
  const report = {
    format: version.validationFormat, unsigned: true, snapshotDigest: snapshot?.digest ?? null,
    source: snapshot?.source ?? null, snapshotBlock: snapshot?.block ?? null,
    checkedAtBlock: null, settlementReady: false, problems, settleArgs: null,
  };
  if (problems.length) return report;
  if (snapshot.format !== version.snapshotFormat || snapshot.source.chainId !== chainId || typeof contract !== 'string' || snapshot.source.contract !== low(contract)) {
    add('SOURCE_MISMATCH', 'Selected version, chain or contract differs from snapshot');
    return report;
  }
  inspectProposal(snapshot, proposal, version, add);
  if (problems.length) {
    inspectTerms(snapshot, version, add);
    return report;
  }
  let actual;
  try {
    if (await client.getChainId() !== chainId) throw new Error('CHAIN_MISMATCH: RPC chain differs from selected chain');
    await assertCanonical(client, snapshot.block);
    actual = await exportSnapshot(client, { chainId, contract, version: number, blockNumber: snapshot.block.number, confirmations: snapshot.block.confirmations, pageSize: snapshot.pagination.pageSize });
  } catch (error) {
    add(readFailure(error, 'ONCHAIN_READ_FAILED'), 'Canonical snapshot could not be verified at the recorded block');
    return report;
  }
  if (actual.block.hash !== snapshot.block.hash) {
    add('BLOCK_REORG', 'Recorded snapshot block was replaced at its height');
    return report;
  }
  if (actual.digest !== snapshot.digest) {
    add('ONCHAIN_SNAPSHOT_MISMATCH', 'Snapshot differs from canonical onchain wishes, terms or balances');
    return report;
  }
  inspectTerms(snapshot, version, add);
  let current;
  try {
    const head = await client.getBlockNumber();
    const block = await client.getBlock({ blockNumber: head, includeTransactions: false });
    if (!block.hash || block.number !== head || head < BigInt(snapshot.block.number) || block.timestamp < BigInt(snapshot.block.timestampUtc)) {
      throw new Error('Current block is inconsistent with snapshot');
    }
    const runtime = await readRuntime(client, version, contract, block.hash);
    if (version.number === 2 && runtime.runtimeCodeKeccak256 !== snapshot.source.runtimeCodeKeccak256) {
      add('STATE_CHANGED', 'Current runtime differs from snapshot');
    }
    const read = reader(client, contract, block.hash, version.abi);
    current = { ...stateFields(await readState(read, version, runtime.beneficiary), version), blockTime: block.timestamp };
    await assertCanonical(client, snapshot.block);
    await assertCanonical(client, { number: dec(head), hash: block.hash });
    report.checkedAtBlock = { number: dec(head), hash: low(block.hash), timestampUtc: dec(block.timestamp) };
  } catch (error) {
    add(readFailure(error, 'CURRENT_READ_FAILED'), 'Current canonical state could not be verified');
    return report;
  }
  inspectCurrent(snapshot, current, add);
  report.settlementReady = problems.length === 0;
  if (report.settlementReady) report.settleArgs = { wishIds: proposal.winners.map(w => w.wishId) };
  return report;
}
