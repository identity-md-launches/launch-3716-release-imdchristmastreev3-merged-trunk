import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { keccak256 } from 'viem';

export function sha256(bytes) {
  return `0x${createHash('sha256').update(bytes).digest('hex')}`;
}

function version(number, abiFile, rules, runtimeTemplateHash, beneficiaryOffsets) {
  const abiPath = fileURLToPath(new URL(abiFile, import.meta.url));
  const bytes = readFileSync(abiPath);
  return {
    number, abiPath, abi: JSON.parse(bytes.toString('utf8')), abiSha256: sha256(bytes),
    rules, runtimeTemplateHash, beneficiaryOffsets,
    snapshotFormat: `imd-judging-snapshot-v${number}`,
    resultFormat: `imd-judging-result-v${number}`,
    viewFormat: `imd-judging-view-v${number}`,
    validationFormat: `imd-judging-validation-v${number}`,
  };
}

// solc 0.8.30, Cancun, optimizer 200, metadata.bytecodeHash = "none".
// Offsets come from evm.deployedBytecode.immutableReferences for feeBeneficiary.
const v1 = version(1, '../../public/abi/ImdChristmasTree.json', [0],
  '0xc3ded20c6ff146d6e7e106c7ef8baddd2d10ed058d75fb1cfa29280691ea514e',
  [1279, 3465, 9689]);
const v2 = version(2, '../../../deployments/abi/v2/ImdChristmasTreeV2.json', [0, 2],
  '0x20d7044eaf7bfe59bbe24fe638629678bacf078e34ec888e57541dc14845c7c5',
  [1481, 3511, 10902]);

export function contractVersion(number) {
  if (number === 1) return v1;
  if (number === 2) return v2;
  throw new Error('UNSUPPORTED_VERSION: select contract version 1 or 2');
}

export function snapshotVersion(format) {
  return [v1, v2].find(version => version.snapshotFormat === format);
}

export async function readRuntime(client, version, contract, blockHash) {
  const raw = await client.request({
    method: 'eth_getCode', params: [contract, { blockHash, requireCanonical: true }],
  });
  const unsupported = () => new Error(`UNSUPPORTED_CONTRACT: runtime does not match V${version.number}`);
  if (typeof raw !== 'string' || !/^0x(?:[0-9a-fA-F]{2})+$/.test(raw)) throw unsupported();
  const runtime = Buffer.from(raw.slice(2), 'hex');
  const template = Buffer.from(runtime);
  let beneficiary;
  for (const start of version.beneficiaryOffsets) {
    const word = runtime.subarray(start, start + 32).toString('hex');
    const match = /^0{24}([0-9a-f]{40})$/.exec(word);
    if (!match || /^0+$/.test(match[1]) || (beneficiary && beneficiary !== `0x${match[1]}`)) throw unsupported();
    beneficiary = `0x${match[1]}`;
    template.fill(0, start, start + 32);
  }
  if (keccak256(template) !== version.runtimeTemplateHash) throw unsupported();
  return { beneficiary, runtimeCodeKeccak256: keccak256(runtime) };
}
