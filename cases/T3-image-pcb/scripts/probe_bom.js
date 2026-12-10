const env = {
  version: eda.sys_Environment.getEditorCurrentVersion(),
  isClient: eda.sys_Environment.isClient(),
  isHalfOfflineMode: eda.sys_Environment.isHalfOfflineMode(),
  projectsPaths: await eda.sys_FileSystem.getProjectsPaths(),
};

const queries = [
  { key: 'NE555', q: 'NE555DR' },
  { key: 'MOS9926', q: '9926B' },
  { key: 'SS14', q: 'SS14 SMA' },
  { key: 'PTC2A', q: '1812 2A PTC' },
  { key: 'CAP100U', q: '100uF 25V' },
  { key: 'CAP100N', q: '100nF 0603' },
  { key: 'CAP10N', q: '10nF 0603' },
  { key: 'R1K', q: '1k 0603' },
  { key: 'R10R', q: '10R 0603' },
  { key: 'R100K', q: '100k 0603' },
  { key: 'D1N4148', q: '1N4148W SOD-123' },
  { key: 'LED0603', q: '0603 绿光 LED' },
  { key: 'POT100K', q: 'WH148 B100K' },
  { key: 'TERM4P', q: 'KF301-5.08-4P' },
];

const results = {};
for (const item of queries) {
  const hits = await eda.lib_Device.search(item.q, undefined, undefined, undefined, 5, 1);
  results[item.key] = (hits || []).map(d => ({
    lcsc: d.supplierId,
    name: d.name,
    footprint: d.footprintName,
    uuid: d.uuid,
    libUuid: d.libraryUuid,
  }));
}

return { env, results };
