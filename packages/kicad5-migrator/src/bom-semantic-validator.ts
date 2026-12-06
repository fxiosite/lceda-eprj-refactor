export type ComponentCategory =
  | 'capacitor'
  | 'resistor'
  | 'potentiometer'
  | 'inductor'
  | 'diode'
  | 'led'
  | 'transistor'
  | 'ic'
  | 'connector'
  | 'switch'
  | 'unknown';

export type MountingStyle = 'smd' | 'tht' | 'unknown';

export type SemanticRuleId =
  | 'value-unit'
  | 'category'
  | 'footprint'
  | 'rating'
  | 'polarity'
  | 'mpn'
  | 'existence';

export interface ParsedElectricalValue {
  quantity: 'capacitance' | 'resistance' | 'inductance';
  baseValue: number; // Farads, Ohms, or Henries
  raw: string;
}

export interface BomTargetSpec {
  designator: string;
  value: string;
  packageHint?: string;
  pcbFootprint?: string;
  category?: ComponentCategory;
  expectedMpn?: string;
  pinCount?: number;
  polarity?: 'polarized' | 'non-polarized';
  pin1Role?: string;
}

export interface LcscCandidateDevice {
  supplierId?: string;
  name?: string;
  manufacturerId?: string;
  manufacturer?: string;
  footprintName?: string;
  category?: string;
  description?: string;
  value?: string;
  voltageRating?: string;
  pinCount?: number;
  polarity?: 'polarized' | 'non-polarized';
  pin1Role?: string;
}

export interface SemanticViolation {
  rule: SemanticRuleId;
  message: string;
  expected?: string;
  actual?: string;
}

export interface BomValidationResult {
  ok: boolean;
  designator: string;
  supplierId: string;
  shouldWriteSupplierPart: boolean;
  violations: SemanticViolation[];
}

export interface BatchBomValidationResult {
  ok: boolean;
  total: number;
  passed: number;
  failed: number;
  results: BomValidationResult[];
  bindErrors: Array<{
    designator: string;
    supplierId: string;
    violations: SemanticViolation[];
  }>;
}

const SMD_IMPERIAL_CODES = new Set(['0201', '0402', '0603', '0805', '1206', '1210', '1812', '2010', '2512']);

export function parseElectricalValue(text: string): ParsedElectricalValue | null {
  if (!text) return null;

  // Capacitance: pF, nF, uF, µF, μF, mF
  const capMatch = text.match(/\b(\d+(?:\.\d+)?)\s*(p|n|u|µ|μ|m)F\b/i);
  if (capMatch) {
    const num = Number.parseFloat(capMatch[1]);
    const unit = capMatch[2].toLowerCase();
    const mult =
      unit === 'p' ? 1e-12 :
      unit === 'n' ? 1e-9 :
      unit === 'm' ? 1e-3 :
      1e-6;
    return { quantity: 'capacitance', baseValue: num * mult, raw: capMatch[0] };
  }

  // Inductance: nH, uH, µH, μH, mH, H
  const indMatch = text.match(/\b(\d+(?:\.\d+)?)\s*(n|u|µ|μ|m)?H\b/i);
  if (indMatch) {
    const num = Number.parseFloat(indMatch[1]);
    const unit = (indMatch[2] ?? '').toLowerCase();
    const mult =
      unit === 'n' ? 1e-9 :
      unit === 'm' ? 1e-3 :
      unit === '' ? 1 :
      1e-6;
    return { quantity: 'inductance', baseValue: num * mult, raw: indMatch[0] };
  }

  // Resistance: 3.3R, 3R3, 10K, 10kΩ, 4.7M, 100Ω, 100ohm, B20K
  const resRNotation = text.match(/\b(\d+)R(\d+)\b/);
  if (resRNotation) {
    const num = Number.parseFloat(`${resRNotation[1]}.${resRNotation[2]}`);
    return { quantity: 'resistance', baseValue: num, raw: resRNotation[0] };
  }

  const resMatch = text.match(/(?:^|[^A-Za-z0-9])B?(\d+(?:\.\d+)?)\s*(mΩ|mohm|kΩ|kohm|K|MΩ|Mohm|M|Ω|ohm|R)(?=$|[^A-Za-z0-9])/i);
  if (resMatch) {
    const num = Number.parseFloat(resMatch[1]);
    const rawUnit = resMatch[2];
    const lowerUnit = rawUnit.toLowerCase();
    let mult = 1;
    if (lowerUnit === 'mω' || lowerUnit === 'mohm') {
      mult = rawUnit[0] === 'M' ? 1e6 : 1e-3;
    } else if (rawUnit === 'M') {
      mult = 1e6;
    } else if (lowerUnit.startsWith('k')) {
      mult = 1e3;
    } else if (lowerUnit === 'r' || lowerUnit === 'ω' || lowerUnit === 'ohm') {
      mult = 1;
    } else {
      return null;
    }
    return { quantity: 'resistance', baseValue: num * mult, raw: resMatch[0].trim() };
  }

  return null;
}

export function parseVoltageRating(text: string): number | null {
  if (!text) return null;
  // Match explicit voltage like "25V", "63V", "100V", "16V", "6.3V", or electrolytic codes like "16VB", "25VB"
  const m = text.match(/(?:^|[^0-9.])(\d+(?:\.\d+)?)\s*V(?:DC|AC|B)?(?=$|[^A-Za-z0-9])/i)
    ?? text.match(/([0-9]{1,3})VB(?=[0-9])/i);
  if (!m) return null;
  const v = Number.parseFloat(m[1]);
  return Number.isFinite(v) && v > 0 ? v : null;
}

export function inferCategoryFromDesignator(designator: string, value = ''): ComponentCategory {
  const upper = designator.trim().toUpperCase();
  const valUpper = value.trim().toUpperCase();
  if (/^LED\d*/.test(upper)) return 'led';
  if (/^D\d+/.test(upper)) {
    return valUpper.includes('LED') ? 'led' : 'diode';
  }
  if (/^RV\d+/.test(upper) || /^VR\d+/.test(upper) || /^POT\d+/.test(upper)) return 'potentiometer';
  if (/^C\d+/.test(upper)) return 'capacitor';
  if (/^R\d+/.test(upper)) return 'resistor';
  if (/^L\d+/.test(upper) || /^FB\d+/.test(upper)) return 'inductor';
  if (/^Q\d+/.test(upper)) return 'transistor';
  if (/^U\d+/.test(upper) || /^IC\d+/.test(upper)) return 'ic';
  if (/^SW\d+/.test(upper) || /^S\d+/.test(upper) || /^K\d+/.test(upper)) return 'switch';
  if (/^(J|P|CON|CN|X|H)\d+/.test(upper)) return 'connector';
  return 'unknown';
}

export function inferCategoryFromCandidate(candidate: LcscCandidateDevice): ComponentCategory {
  const fp = (candidate.footprintName ?? '').toUpperCase();
  const name = (candidate.name ?? '').toUpperCase();
  const mpn = (candidate.manufacturerId ?? '').toUpperCase();
  const cat = (candidate.category ?? '').toUpperCase();
  const desc = (candidate.description ?? '').toUpperCase();
  const combined = `${cat} ${desc} ${name} ${mpn}`;

  // Strong footprint signals first
  if (/(^|[^A-Z])(VFBGA|TFBGA|LFBGA|BGA|HTSSOP|TSSOP|MSOP|SSOP|QFN|DFN|LQFP|TQFP|SOIC|SOP|DIP)-\d+/.test(fp)) {
    return 'ic';
  }
  if (/(^|[^A-Z])LED[-_]/.test(fp) || combined.includes('发光二极管')) return 'led';
  if (/(^|[^A-Z])(SOD|SMA|SMB|SMC|DO-\d+)/.test(fp) || /\b[1I]N4148|\bSS[1235][246]\b/.test(combined)) {
    return 'diode';
  }
  if (/(^|[^A-Z])RES-ADJ/.test(fp) || combined.includes('电位器') || combined.includes('POTENTIOMETER')) {
    return 'potentiometer';
  }
  if (/(^|[^A-Z])(CAP-|C(0201|0402|0603|0805|1206|1210|1812|2512)\b)/.test(fp)) return 'capacitor';
  if (/(^|[^A-Z])(RES-|R(0201|0402|0603|0805|1206|1210|2010|2512)\b)/.test(fp)) return 'resistor';
  if (/(^|[^A-Z])(IND-|L(0402|0603|0805|1206)\b)/.test(fp)) return 'inductor';
  if (/(^|[^A-Z])(SW-|KEY-)/.test(fp)) return 'switch';
  if (/(^|[^A-Z])(CONN-|DC-IN-|AUDIO-|USB-|HDR-|HEADER)/.test(fp)) return 'connector';
  if (/(^|[^A-Z])(SOT-23|SOT-89|SOT-223|TO-92|TO-220|TO-252)/.test(fp)) {
    if (combined.includes('LDO') || combined.includes('78L') || combined.includes('7805') || combined.includes('AMS1117') || combined.includes('HT75')) {
      return 'ic';
    }
    return 'unknown';
  }

  // Fallback to category/description text
  if (cat.includes('CAPACITOR') || cat.includes('电容')) return 'capacitor';
  if (cat.includes('RESISTOR') || cat.includes('电阻')) return 'resistor';
  if (cat.includes('INDUCTOR') || cat.includes('电感')) return 'inductor';
  if (cat.includes('DIODE') || cat.includes('二极管')) return 'diode';
  if (cat.includes('CONNECTOR') || cat.includes('连接器')) return 'connector';
  if (cat.includes('SWITCH') || cat.includes('开关')) return 'switch';
  if (cat.includes('FLASH') || cat.includes('MCU') || cat.includes('AMPLIFIER') || cat.includes('REGULATOR') || cat.includes('IC')) {
    return 'ic';
  }

  return 'unknown';
}

export function extractSmdPackageCode(text: string): string | null {
  if (!text) return null;
  const matches = text.toUpperCase().match(/(?:^|[^0-9])(0201|0402|0603|0805|1206|1210|1812|2010|2512)(?=$|[^0-9])/g);
  if (!matches) return null;
  for (const m of matches) {
    const code = m.replace(/[^0-9]/g, '');
    if (SMD_IMPERIAL_CODES.has(code)) return code;
  }
  return null;
}

export function inferMountingStyle(footprintText: string): MountingStyle {
  if (!footprintText) return 'unknown';
  const upper = footprintText.toUpperCase();
  if (/(^|[^A-Z])(TH|THT|DIP|RADIAL|AXIAL|PINHEADER|P\d\.\d+MM.*VERTICAL|THROUGHHOLE)/.test(upper) || upper.includes('-TH_') || upper.includes('_TH_')) {
    return 'tht';
  }
  if (
    upper.includes('-SMD_') ||
    upper.includes('_SMD') ||
    upper.includes('SMD') ||
    /(^|[^A-Z])(VFBGA|BGA|QFN|DFN|LQFP|HTSSOP|TSSOP|SOIC|SOP|SOT-|SOD-|SMA|SMB|SMC)/.test(upper) ||
    extractSmdPackageCode(upper) !== null
  ) {
    return 'smd';
  }
  return 'unknown';
}

export function extractPinCountFromFootprint(footprintText: string): number | null {
  if (!footprintText) return null;
  const upper = footprintText.toUpperCase();
  const icMatch = upper.match(/(?:VFBGA|TFBGA|BGA|HTSSOP|TSSOP|MSOP|SSOP|QFN|DFN|LQFP|TQFP|SOIC|SOP|DIP|SOT-89|SOT-23)-(\d+)/);
  if (icMatch) return Number.parseInt(icMatch[1], 10);
  const connMatch = upper.match(/(?:^|[_-])(\d+)P(?:[_-]|$)/);
  if (connMatch) return Number.parseInt(connMatch[1], 10);
  return null;
}

function normalizeToken(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function extractMpnCore(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Ignore pure electrical passive descriptions like "100nF 50V", "10kΩ", "10uH", "LED 3mm", "B20K"
  if (/^\d+(?:\.\d+)?\s*(pF|nF|uF|µF|mF|nH|uH|µH|mH|H|R|Ω|kΩ|K|MΩ|M)\b/i.test(trimmed)) {
    return null;
  }
  if (/^B\d+[KM]?$/i.test(trimmed) || /^LED\b/i.test(trimmed)) {
    return null;
  }
  // Take first token that looks like a part number (has letters and digits, len >= 4)
  const firstToken = trimmed.split(/\s+/)[0];
  const norm = normalizeToken(firstToken);
  if (norm.length >= 4 && /[A-Z]/.test(norm) && /\d/.test(norm)) {
    // Strip common single-letter package suffix on classic ICs like NE5532P -> NE5532
    if (/^[A-Z]{2,}\d{3,}[A-Z]$/.test(norm) && !norm.endsWith('2') && !norm.endsWith('4')) {
      return norm.slice(0, -1);
    }
    return norm;
  }
  return null;
}

function categoriesCompatible(expected: ComponentCategory, actual: ComponentCategory): boolean {
  if (expected === 'unknown' || actual === 'unknown') return true;
  if (expected === actual) return true;
  if (expected === 'led' && actual === 'diode') return true;
  if (expected === 'potentiometer' && actual === 'resistor') return true;
  return false;
}

export function validateBomBinding(
  target: BomTargetSpec,
  candidate: LcscCandidateDevice | null | undefined,
): BomValidationResult {
  const violations: SemanticViolation[] = [];
  const supplierId = candidate?.supplierId?.trim() ?? '';

  // Rule 0 / Existence
  if (!candidate || !supplierId) {
    violations.push({
      rule: 'existence',
      message: `No valid LCSC candidate device resolved for ${target.designator}`,
    });
    return {
      ok: false,
      designator: target.designator,
      supplierId,
      shouldWriteSupplierPart: false,
      violations,
    };
  }

  const targetCategory = target.category ?? inferCategoryFromDesignator(target.designator, target.value);
  const candidateCategory = inferCategoryFromCandidate(candidate);

  // Rule 1: Value & unit normalization (especially cross-quantity protection like 10uF vs 10uH)
  const targetVal = parseElectricalValue(target.value);
  if (targetVal) {
    // Cross-check target value quantity against designator category (e.g. L2 labeled "10uF")
    if (
      (targetCategory === 'inductor' && targetVal.quantity !== 'inductance') ||
      (targetCategory === 'capacitor' && targetVal.quantity !== 'capacitance') ||
      (targetCategory === 'resistor' && targetVal.quantity !== 'resistance')
    ) {
      violations.push({
        rule: 'value-unit',
        message: `Target value "${target.value}" (${targetVal.quantity}) conflicts with component category "${targetCategory}"`,
        expected: targetCategory,
        actual: targetVal.raw,
      });
    }

    const candValText = [candidate.value, candidate.description, candidate.name].filter(Boolean).join(' ');
    const candVal = parseElectricalValue(candValText);
    if (candVal) {
      if (candVal.quantity !== targetVal.quantity) {
        violations.push({
          rule: 'value-unit',
          message: `Candidate physical quantity "${candVal.quantity}" (${candVal.raw}) conflicts with target "${targetVal.quantity}" (${targetVal.raw})`,
          expected: targetVal.raw,
          actual: candVal.raw,
        });
      } else {
        const relDiff = Math.abs(candVal.baseValue - targetVal.baseValue) / Math.max(targetVal.baseValue, 1e-18);
        if (relDiff > 0.05) {
          violations.push({
            rule: 'value-unit',
            message: `Candidate value "${candVal.raw}" deviates from target "${targetVal.raw}"`,
            expected: targetVal.raw,
            actual: candVal.raw,
          });
        }
      }
    }
  }

  // Rule 2: Component category match
  if (!categoriesCompatible(targetCategory, candidateCategory)) {
    violations.push({
      rule: 'category',
      message: `Candidate category "${candidateCategory}" (${candidate.name ?? ''} / ${candidate.footprintName ?? ''}) conflicts with target "${targetCategory}"`,
      expected: targetCategory,
      actual: candidateCategory,
    });
  }

  // Rule 3: Footprint / mounting / pin count consistency
  const targetFpText = `${target.packageHint ?? ''} ${target.pcbFootprint ?? ''}`.trim();
  const candFpText = candidate.footprintName ?? '';
  const targetMount = inferMountingStyle(targetFpText);
  const candMount = inferMountingStyle(candFpText);
  if (targetMount !== 'unknown' && candMount !== 'unknown' && targetMount !== candMount) {
    violations.push({
      rule: 'footprint',
      message: `Mounting style mismatch: target is ${targetMount.toUpperCase()} (${targetFpText}), candidate is ${candMount.toUpperCase()} (${candFpText})`,
      expected: targetMount,
      actual: candMount,
    });
  }

  const targetSmdCode = extractSmdPackageCode(targetFpText);
  const candSmdCode = extractSmdPackageCode(candFpText);
  if (targetSmdCode && candFpText) {
    if (candMount === 'tht') {
      // Already reported above if targetMount was smd, add explicit package code mismatch if needed
      if (targetMount !== 'smd') {
        violations.push({
          rule: 'footprint',
          message: `SMD package ${targetSmdCode} is incompatible with THT footprint ${candFpText}`,
          expected: targetSmdCode,
          actual: candFpText,
        });
      }
    } else if (candSmdCode && candSmdCode !== targetSmdCode) {
      violations.push({
        rule: 'footprint',
        message: `SMD package code mismatch: target ${targetSmdCode}, candidate ${candSmdCode} (${candFpText})`,
        expected: targetSmdCode,
        actual: candSmdCode,
      });
    } else if (!candSmdCode && /(SOD-|SOT-|BGA|QFN|SOIC|TSSOP|HTSSOP|DIP-)/i.test(candFpText)) {
      violations.push({
        rule: 'footprint',
        message: `SMD passive package ${targetSmdCode} is incompatible with footprint ${candFpText}`,
        expected: targetSmdCode,
        actual: candFpText,
      });
    }
  }

  const targetPins = target.pinCount ?? extractPinCountFromFootprint(targetFpText);
  const candPins = candidate.pinCount ?? extractPinCountFromFootprint(candFpText);
  if (targetPins !== null && candPins !== null && targetPins !== candPins) {
    violations.push({
      rule: 'footprint',
      message: `Pin count mismatch: target expects ${targetPins} pins, candidate footprint has ${candPins}`,
      expected: String(targetPins),
      actual: String(candPins),
    });
  }

  // Rule 4: Voltage / electrical rating (candidate must be >= target)
  const targetVoltage = parseVoltageRating(target.value);
  if (targetVoltage !== null) {
    const candVoltage =
      parseVoltageRating(candidate.voltageRating ?? '') ??
      parseVoltageRating(candidate.description ?? '') ??
      parseVoltageRating(candidate.name ?? '') ??
      parseVoltageRating(candidate.manufacturerId ?? '');
    if (candVoltage !== null && candVoltage < targetVoltage) {
      violations.push({
        rule: 'rating',
        message: `Voltage rating insufficient: candidate ${candVoltage}V < target ${targetVoltage}V`,
        expected: `>= ${targetVoltage}V`,
        actual: `${candVoltage}V`,
      });
    }
  }

  // Rule 5: Polarity & pin1 mapping
  if (target.polarity && candidate.polarity && target.polarity !== candidate.polarity) {
    violations.push({
      rule: 'polarity',
      message: `Polarity mismatch: target is ${target.polarity}, candidate is ${candidate.polarity}`,
      expected: target.polarity,
      actual: candidate.polarity,
    });
  }
  if (target.pin1Role && candidate.pin1Role) {
    if (normalizeToken(target.pin1Role) !== normalizeToken(candidate.pin1Role)) {
      violations.push({
        rule: 'polarity',
        message: `Pin 1 role mismatch: target expects "${target.pin1Role}", candidate has "${candidate.pin1Role}"`,
        expected: target.pin1Role,
        actual: candidate.pin1Role,
      });
    }
  }

  // Rule 6: MPN reverse-check for active/mechanical parts or explicit expectedMpn
  const expectedMpnCore = target.expectedMpn
    ? normalizeToken(target.expectedMpn)
    : (['ic', 'diode', 'transistor', 'switch', 'connector'].includes(targetCategory)
        ? extractMpnCore(target.value)
        : null);

  if (expectedMpnCore) {
    const candIdentity = normalizeToken(
      `${candidate.name ?? ''} ${candidate.manufacturerId ?? ''} ${candidate.footprintName ?? ''}`,
    );
    // Allow minor connector family aliases like 2EDG5.08-2P <-> KF2EDGK-5.08-2P / DB2EVC-5.08-2P
    const coreAlt = expectedMpnCore.startsWith('2EDG') ? '2EDG' : expectedMpnCore;
    if (!candIdentity.includes(coreAlt)) {
      violations.push({
        rule: 'mpn',
        message: `MPN reverse-check failed: candidate "${candidate.name ?? candidate.manufacturerId ?? ''}" does not contain expected model "${target.expectedMpn ?? target.value}"`,
        expected: expectedMpnCore,
        actual: candidate.name ?? candidate.manufacturerId ?? '',
      });
    }
  }

  const ok = violations.length === 0;
  return {
    ok,
    designator: target.designator,
    supplierId,
    shouldWriteSupplierPart: ok,
    violations,
  };
}

export function validateBomBindings(
  items: Array<{ target: BomTargetSpec; candidate: LcscCandidateDevice | null | undefined }>,
): BatchBomValidationResult {
  const results = items.map(({ target, candidate }) => validateBomBinding(target, candidate));
  const bindErrors = results
    .filter((r) => !r.ok)
    .map((r) => ({
      designator: r.designator,
      supplierId: r.supplierId,
      violations: r.violations,
    }));
  const passed = results.length - bindErrors.length;
  return {
    ok: bindErrors.length === 0,
    total: results.length,
    passed,
    failed: bindErrors.length,
    results,
    bindErrors,
  };
}
