import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseElectricalValue,
  parseVoltageRating,
  validateBomBinding,
  validateBomBindings,
} from '../src/bom-semantic-validator.ts';

describe('BOM semantic validator (7-rule gate)', () => {
  it('normalizes capacitance, resistance, inductance and voltage units accurately', () => {
    const cap1 = parseElectricalValue('1uF 63V');
    const cap2 = parseElectricalValue('1000nF');
    const cap3 = parseElectricalValue('0.001mF');
    assert.ok(cap1 && cap2 && cap3);
    assert.equal(cap1.quantity, 'capacitance');
    assert.ok(Math.abs(cap1.baseValue - cap2.baseValue) < 1e-12);
    assert.ok(Math.abs(cap1.baseValue - cap3.baseValue) < 1e-12);

    const res1 = parseElectricalValue('3.3Ω');
    const res2 = parseElectricalValue('3R3');
    const res3 = parseElectricalValue('10kΩ');
    const res4 = parseElectricalValue('10K');
    assert.ok(res1 && res2 && res3 && res4);
    assert.equal(res1.baseValue, 3.3);
    assert.equal(res2.baseValue, 3.3);
    assert.equal(res3.baseValue, 10000);
    assert.equal(res4.baseValue, 10000);

    const ind = parseElectricalValue('10uH');
    assert.ok(ind);
    assert.equal(ind.quantity, 'inductance');
    assert.ok(Math.abs(ind.baseValue - 10e-6) < 1e-12);

    assert.equal(parseVoltageRating('1000uF 25V'), 25);
    assert.equal(parseVoltageRating('NXA16VB1000M10*16_LO'), 16);
  });

  it('rejects 10uF labeled on an inductor (cross-quantity protection)', () => {
    const res = validateBomBinding(
      { designator: 'L2', value: '10uF', packageHint: 'IND-SMD' },
      {
        supplierId: 'C2452998',
        name: 'CDRH127NP-100MC',
        manufacturerId: 'CDRH127NP-100MC',
        footprintName: 'IND-SMD_L12.0-W12.0_CDRH127NP',
      },
    );
    assert.equal(res.ok, false);
    assert.equal(res.shouldWriteSupplierPart, false);
    assert.ok(res.violations.some((v) => v.rule === 'value-unit'));
  });

  it('intercepts all 6 misbound specs (17 designators) from hack_amp S2 regression', () => {
    const misboundCases = [
      // C1, C2: 1uF 63V film cap -> Micron NAND Flash VFBGA-63
      ...['C1', 'C2'].map((d) => ({
        target: { designator: d, value: '1uF 63V', packageHint: 'CAP-TH', pinCount: 2 },
        candidate: {
          supplierId: 'C20485565',
          name: 'MT29F1G16ABBDAHC-IT:D',
          manufacturerId: 'MT29F1G16ABBDAHC-IT:D',
          footprintName: 'VFBGA-63_L13.0-W10.5-P0.80-BL',
        },
        expectedRules: ['category', 'footprint'],
      })),
      // C6, C7, C31, C32: 1000uF 25V -> 1000uF 16V
      ...['C6', 'C7', 'C31', 'C32'].map((d) => ({
        target: { designator: d, value: '1000uF 25V', packageHint: 'CAP-TH' },
        candidate: {
          supplierId: 'C346939',
          name: 'NXA16VB1000M10*16_LO',
          manufacturerId: 'NXA16VB1000M10*16_LO',
          footprintName: 'CAP-TH_BD10.0-P5.00-D1.0-FD',
        },
        expectedRules: ['rating'],
      })),
      // C33-C36: 680nF 50V 1206 -> CAPD25F10 THT 25.4mm
      ...['C33', 'C34', 'C35', 'C36'].map((d) => ({
        target: { designator: d, value: '680nF 50V', packageHint: '1206' },
        candidate: {
          supplierId: 'C9900012295',
          name: 'CAPD25F10',
          manufacturerId: 'CAPD25F10',
          footprintName: 'CAP-TH_BD25.4-P10.00-D2.3-FD',
        },
        expectedRules: ['footprint'],
      })),
      // C37-C40: 10nF 100V 0805 -> IN4148WT SOD-523 diode
      ...['C37', 'C38', 'C39', 'C40'].map((d) => ({
        target: { designator: d, value: '10nF 100V', packageHint: '0805' },
        candidate: {
          supplierId: 'C9900015724',
          name: 'IN4148WT',
          manufacturerId: 'IN4148WT',
          footprintName: 'SOD-523_L1.2-W0.8-LS1.6-FD',
        },
        expectedRules: ['category', 'footprint'],
      })),
      // U1: 78L12 -> HT7550-1(LX) 5V LDO
      {
        target: { designator: 'U1', value: '78L12', packageHint: 'SOT-89' },
        candidate: {
          supplierId: 'C32710639',
          name: 'HT7550-1(LX)',
          manufacturerId: 'HT7550-1(LX)',
          footprintName: 'SOT-89-3_L4.5-W2.5-P1.50-LS4.2-BR',
        },
        expectedRules: ['mpn'],
      },
      // U2, U3: NE5532P -> STC15W101 MCU
      ...['U2', 'U3'].map((d) => ({
        target: { designator: d, value: 'NE5532P', packageHint: 'DIP-8' },
        candidate: {
          supplierId: 'C183068',
          name: 'STC15W101-35I-DIP8',
          manufacturerId: 'STC15W101-35I-DIP8',
          footprintName: 'DIP-8_L10.1-W6.3-P2.54-LS7.6-BL',
        },
        expectedRules: ['mpn'],
      })),
    ];

    assert.equal(misboundCases.length, 17);
    const batch = validateBomBindings(misboundCases);
    assert.equal(batch.ok, false);
    assert.equal(batch.failed, 17);
    assert.equal(batch.passed, 0);

    for (let i = 0; i < misboundCases.length; i++) {
      const r = batch.results[i];
      assert.equal(r.shouldWriteSupplierPart, false, `${r.designator} must block Supplier Part write`);
      for (const expectedRule of misboundCases[i].expectedRules) {
        assert.ok(
          r.violations.some((v) => v.rule === expectedRule),
          `${r.designator} should fail rule "${expectedRule}", got: ${JSON.stringify(r.violations)}`,
        );
      }
    }
  });

  it('passes valid hack_amp bindings with zero false positives', () => {
    const validCases = [
      {
        target: { designator: 'C3', value: '100nF 50V', packageHint: '0805' },
        candidate: { supplierId: 'C38141', name: '0805B104K500NT', manufacturerId: '0805B104K500NT', footprintName: 'C0805' },
      },
      {
        target: { designator: 'C10', value: '47uF 25V', packageHint: 'CAP-SMD' },
        candidate: { supplierId: 'C30034', name: 'RVT1E470M0605', manufacturerId: 'RVT1E470M0605', footprintName: 'CAP-SMD_BD6.3-L6.6-W6.6-FD' },
      },
      {
        target: { designator: 'R1', value: '10kΩ', packageHint: '0805' },
        candidate: { supplierId: 'C38522', name: '0805W8F1002T5E', manufacturerId: '0805W8F1002T5E', footprintName: 'R0805' },
      },
      {
        target: { designator: 'D1', value: 'SS34', packageHint: 'SMA' },
        candidate: { supplierId: 'C9900004127', name: 'SS34-SMA', manufacturerId: 'SS34-SMA', footprintName: 'SMA_L4.3-W2.6-LS5.2-RD' },
      },
      {
        target: { designator: 'D2', value: 'LED 3mm', packageHint: 'LED-TH' },
        candidate: { supplierId: 'C9900011189', name: 'Φ3mm直插红色发光二极管', manufacturerId: 'Φ3mm直插红色发光二极管', footprintName: 'LED-TH_BD4.0-P2.50-RD_RED' },
      },
      {
        target: { designator: 'L1', value: '10uH', packageHint: 'IND-SMD' },
        candidate: { supplierId: 'C2452998', name: 'CDRH127NP-100MC', manufacturerId: 'CDRH127NP-100MC', footprintName: 'IND-SMD_L12.0-W12.0_CDRH127NP' },
      },
      {
        target: { designator: 'U4', value: 'TPA3116D2', packageHint: 'HTSSOP-32' },
        candidate: { supplierId: 'C2865736', name: 'TPA3116D2DAD', manufacturerId: 'TPA3116D2DAD', footprintName: 'HTSSOP-32_L11.0-W6.1-P0.65-LS8.1-BL' },
      },
      {
        target: { designator: 'SW1', value: 'MTS-102', packageHint: 'SW-TH' },
        candidate: { supplierId: 'C9900166555', name: 'MTS-102', manufacturerId: 'MTS-102', footprintName: 'SW-TH_MTS-102-1' },
      },
      {
        target: { designator: 'RV1', value: 'B20K', packageHint: 'RES-ADJ-TH' },
        candidate: { supplierId: 'C9900272306', name: 'RV9022NOTB25B7.0B20k', manufacturerId: 'RV9022NOTB25B7.0B20k', footprintName: 'RES-ADJ-TH_RV9022NOTB25B7.0B20K' },
      },
      {
        target: { designator: 'CON1', value: 'DC-005', packageHint: 'DC-IN-TH' },
        candidate: { supplierId: 'C9900017043', name: 'DC-005-5.5*2.5', manufacturerId: 'DC-005-5.5*2.5', footprintName: 'DC-IN-TH_DC-005-2' },
      },
      {
        target: { designator: 'P2', value: 'PJ-328', packageHint: 'AUDIO-SMD' },
        candidate: { supplierId: 'C22355830', name: 'PJ-328', manufacturerId: 'PJ-328', footprintName: 'AUDIO-SMD_PJ-328-5A' },
      },
      {
        target: { designator: 'P3', value: '2EDG5.08-2P', packageHint: 'CONN-TH' },
        candidate: { supplierId: 'C9900089420', name: 'KF2EDGK-5.08-2P', manufacturerId: 'KF2EDGK-5.08-2P', footprintName: 'CONN-TH_2P-P5.08_DB2EVC-5.08-2P-BK' },
      },
    ];

    const batch = validateBomBindings(validCases);
    assert.equal(batch.ok, true, `Unexpected violations: ${JSON.stringify(batch.bindErrors, null, 2)}`);
    assert.equal(batch.passed, validCases.length);
  });

  it('checks polarity and pin1 role consistency', () => {
    const res = validateBomBinding(
      { designator: 'D1', value: 'SS34', polarity: 'polarized', pin1Role: 'K' },
      { supplierId: 'C9900004127', name: 'SS34-SMA', footprintName: 'SMA_L4.3-W2.6-LS5.2-RD', polarity: 'polarized', pin1Role: 'A' },
    );
    assert.equal(res.ok, false);
    assert.ok(res.violations.some((v) => v.rule === 'polarity'));
  });
});
