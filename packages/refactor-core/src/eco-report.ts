import type { CircuitDiff } from '../../eprj3-parser/src/diff.ts';
import type { GuardResult } from './lock-guard.ts';

export interface GateStatus {
  ercErrors: number | null;
  drcErrors: number | null;
  netlistConserved: boolean | null;
}

export interface EcoReportInput {
  ecoId: string;
  timestampIso: string;
  intent: string;
  beforeSha256: string;
  afterSha256: string;
  rolledBack: boolean;
  diff: CircuitDiff;
  guard: GuardResult;
  gates?: GateStatus;
}

export interface EcoReportJson {
  ecoId: string;
  timestampIso: string;
  projectName: string;
  intent: string;
  status: 'PASSED' | 'ROLLED_BACK' | 'FAILED';
  hashes: {
    beforeSha256: string;
    afterSha256: string;
    losslessRollbackVerified: boolean;
  };
  guard: GuardResult;
  gates: GateStatus;
  summary: {
    bomAdded: number;
    bomRemoved: number;
    bomModified: number;
    pcbMoved: number;
    boardOutlineChanged: boolean;
    netsAdded: number;
    netsRemoved: number;
    netsModified: number;
  };
  diff: CircuitDiff;
}

export function generateEcoReport(input: EcoReportInput): {
  json: EcoReportJson;
  markdown: string;
} {
  const gates: GateStatus = input.gates ?? {
    ercErrors: null,
    drcErrors: null,
    netlistConserved: null,
  };

  const gatesPass =
    (gates.ercErrors === null || gates.ercErrors === 0) &&
    (gates.drcErrors === null || gates.drcErrors === 0) &&
    (gates.netlistConserved === null || gates.netlistConserved === true);

  const status: EcoReportJson['status'] = input.rolledBack
    ? 'ROLLED_BACK'
    : input.guard.passed && gatesPass
      ? 'PASSED'
      : 'FAILED';

  const json: EcoReportJson = {
    ecoId: input.ecoId,
    timestampIso: input.timestampIso,
    projectName: input.diff.projectName,
    intent: input.intent,
    status,
    hashes: {
      beforeSha256: input.beforeSha256,
      afterSha256: input.afterSha256,
      losslessRollbackVerified: input.rolledBack && input.beforeSha256 === input.afterSha256,
    },
    guard: input.guard,
    gates,
    summary: {
      bomAdded: input.diff.bom.added.length,
      bomRemoved: input.diff.bom.removed.length,
      bomModified: input.diff.bom.modified.length,
      pcbMoved: input.diff.pcb.moved.length,
      boardOutlineChanged: input.diff.pcb.boardOutlineChanged,
      netsAdded: input.diff.nets.added.length,
      netsRemoved: input.diff.nets.removed.length,
      netsModified: input.diff.nets.modified.length,
    },
    diff: input.diff,
  };

  const md: string[] = [];
  md.push(`# ECO 变更单：${input.ecoId}`);
  md.push('');
  md.push(`- **工程名称**：\`${json.projectName}\``);
  md.push(`- **改版意图**：${input.intent}`);
  md.push(`- **时间**：${input.timestampIso}`);
  md.push(`- **最终状态**：**${status}**`);
  md.push(`- **改前 SHA-256**：\`${input.beforeSha256}\``);
  md.push(`- **改后 SHA-256**：\`${input.afterSha256}\``);
  if (input.rolledBack) {
    md.push(
      `- **无损回滚校验**：${json.hashes.losslessRollbackVerified ? '✅ 100% 一致' : '❌ 哈希不一致'}`,
    );
  }
  md.push('');

  md.push('## 一、门禁与约束锁验收');
  md.push('');
  md.push('| 校验项 | 状态 | 详情 |');
  md.push('| :--- | :---: | :--- |');
  md.push(
    `| **Constraint Guard（约束锁）** | ${input.guard.passed ? '✅ PASS' : '❌ FAIL'} | 板框锁=${input.guard.checkedLocks.boardOutline}，锁定器件=${input.guard.checkedLocks.componentCount}，受保护网络=${input.guard.checkedLocks.protectedNetCount}，违例=${input.guard.violations.length} |`,
  );
  md.push(
    `| **原理图 ERC** | ${gates.ercErrors === null ? '— 未执行' : gates.ercErrors === 0 ? '✅ 0 Error' : `❌ ${gates.ercErrors} Error`} | — |`,
  );
  md.push(
    `| **PCB 严格 DRC** | ${gates.drcErrors === null ? '— 未执行' : gates.drcErrors === 0 ? '✅ 0 Error' : `❌ ${gates.drcErrors} Error`} | — |`,
  );
  md.push(
    `| **网表拓扑守恒** | ${gates.netlistConserved === null ? '— 未执行' : gates.netlistConserved ? '✅ 100% 守恒' : '❌ 存在偏移'} | — |`,
  );
  md.push('');

  if (input.guard.violations.length > 0) {
    md.push('### 约束锁违例明细');
    md.push('');
    for (const v of input.guard.violations) {
      md.push(`- \`[${v.code}]\` **${v.target}**：${v.message}`);
    }
    md.push('');
  }

  md.push('## 二、BOM 器件变更明细');
  md.push('');
  if (
    input.diff.bom.added.length === 0 &&
    input.diff.bom.removed.length === 0 &&
    input.diff.bom.modified.length === 0
  ) {
    md.push('_无 BOM 器件变更。_');
  } else {
    md.push('| 动作 | 位号 | 变更明细 |');
    md.push('| :--- | :--- | :--- |');
    for (const c of input.diff.bom.added) {
      md.push(`| 新增 | \`${c.designator}\` | ${c.name} (${c.supplierPart || '未绑定 LCSC'}) |`);
    }
    for (const c of input.diff.bom.removed) {
      md.push(`| 删除 | \`${c.designator}\` | ${c.name} (${c.supplierPart || '未绑定 LCSC'}) |`);
    }
    for (const m of input.diff.bom.modified) {
      const desc = m.changes.map((ch) => `\`${ch.field}\`: ${ch.before} → ${ch.after}`).join('; ');
      md.push(`| 替换/修改 | \`${m.designator}\` | ${desc} |`);
    }
  }
  md.push('');

  md.push('## 三、PCB 坐标与板框变更');
  md.push('');
  md.push(`- **板框（Layer 11）**：${input.diff.pcb.boardOutlineChanged ? '⚠️ 已变化' : '✅ 0 偏移'}`);
  if (input.diff.pcb.moved.length === 0) {
    md.push('- **器件位移**：无位移器件。');
  } else {
    md.push('');
    md.push('| 位号 | 位移距离 (mil) | ΔX / ΔY (mil) | 旋转变化 (°) |');
    md.push('| :--- | :---: | :---: | :---: |');
    for (const mv of input.diff.pcb.moved) {
      md.push(
        `| \`${mv.designator}\` | ${mv.distanceMil} | ${mv.deltaXMil} / ${mv.deltaYMil} | ${mv.deltaAngleDeg} |`,
      );
    }
  }
  md.push('');

  md.push('## 四、网络拓扑变更');
  md.push('');
  if (
    input.diff.nets.added.length === 0 &&
    input.diff.nets.removed.length === 0 &&
    input.diff.nets.modified.length === 0
  ) {
    md.push('_全部网络拓扑 100% 守恒，无变化。_');
  } else {
    for (const n of input.diff.nets.added) md.push(`- 新增网络：\`${n}\``);
    for (const n of input.diff.nets.removed) md.push(`- 删除网络：\`${n}\``);
    for (const m of input.diff.nets.modified) {
      md.push(
        `- 网络 \`${m.net}\`：+${m.addedPins.join(', ') || '无'} / -${m.removedPins.join(', ') || '无'}`,
      );
    }
  }
  md.push('');

  return { json, markdown: md.join('\n') };
}
