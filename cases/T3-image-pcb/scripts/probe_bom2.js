const knownIds = [
  'C695838',   // NE555DR SOP-8
  'C2681881',  // 9926B SOP-8
  'C2920036',  // SS14 SMA
  'C9900020787', // 1812 2A PTC
  'C9900006957', // 1N4148W SOD-123
  'C2286',     // 0603 Red LED
  'C72043',    // 0603 Green LED
  'C21190',    // 0603 1k
  'C22859',    // 0603 10R
  'C25803',    // 0603 100k
  'C14663',    // 0603 100nF
  'C57112',    // 0603 10nF
  'C53436012', // RV09BF-40-20K-B100K (green-style vertical/horizontal B100K pot)
];
const byId = await eda.lib_Device.getByLcscIds(knownIds);

const searchQueries = [
  { key: 'TERM4P_A', q: 'KF301' },
  { key: 'TERM4P_B', q: 'WJ301V-5.08-4P' },
  { key: 'TERM4P_C', q: 'KF128-5.08-4P' },
  { key: 'CAP100U_TH', q: '100uF 25V 6.3' },
  { key: 'POT_GREEN', q: 'RK097N B100K' },
];
const searched = {};
for (const item of searchQueries) {
  const hits = await eda.lib_Device.search(item.q, undefined, undefined, undefined, 5, 1);
  searched[item.key] = (hits || []).map(d => ({
    lcsc: d.supplierId,
    name: d.name,
    footprint: d.footprintName,
    uuid: d.uuid,
  }));
}

return {
  byId: (byId || []).map(d => ({
    lcsc: d.supplierId,
    name: d.name,
    footprint: d.footprintName,
    uuid: d.uuid,
  })),
  searched,
};
