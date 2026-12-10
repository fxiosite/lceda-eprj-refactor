// probe_v2_bom.js - Probe upgraded BOM devices for v2 (P0+P1+P2 fixes)
const queries = [
  { key: 'SS34',     q: 'SS34 SMA' },
  { key: 'R4K7',     q: '0603WAF4701T5E' },
  { key: 'C1N',      q: '0603 1nF 50V' },
  { key: 'R330',     q: '0603WAF3300T5E' },
  { key: 'R220',     q: '0603WAF2200T5E' },
  { key: 'ZD10V',    q: 'BZT52C10 SOD-123' },
  { key: 'RK097N',   q: 'RK097N' },
];

const results = {};
for (const item of queries) {
  const hits = await eda.lib_Device.search(item.q, undefined, undefined, undefined, 5, 1);
  results[item.key] = (hits || []).map(d => ({
    lcsc: d.supplierId,
    name: d.name,
    footprint: d.footprintName,
    uuid: d.uuid,
  }));
}

// Also verify classic basic library IDs
const basicIds = [
  'C8678',   // SS34 SMA
  'C23162',  // 4.7k 0603
  'C1588',   // 1nF 0603
  'C23138',  // 330R 0603
  'C22962',  // 220R 0603
  'C8062',   // BZT52C10 SOD-123
  'C9900057895', // RK097NS G N
];
const basicRes = await eda.lib_Device.getByLcscIds(basicIds);

return {
  basic: (basicRes || []).map((d, i) => ({
    req: basicIds[i],
    lcsc: d?.supplierId,
    name: d?.name,
    footprint: d?.footprintName,
  })),
  searched: results,
};
