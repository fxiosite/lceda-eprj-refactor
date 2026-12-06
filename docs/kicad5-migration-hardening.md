# KiCad 5 → 嘉立创 EDA 迁移加固报告（真实工程实测反哺）

> 以 `lceda-hack-amp` 的 KiCad 5 原工程为真值，验证一次完整迁移（S1 导入 / S2 立创化）的结论，并沉淀为 `lceda-eprj-refactor` 的通用离线模块。
>
> 验证环境：KiCad `10.0.5`（`kicad-cli` 源工程对照）、嘉立创 EDA Pro `4.1.126.e878aa07`（`HALF_OFFLINE`）、Node.js 24。数据源：`source/kicad/`（73 器件 / 51 网络 / 1181 段铜 / 294 via）、`project/`（S1 → S2 → 当前 HEAD）。

---

## 一、结论总览：哪些成立、哪些不成立

| # | 原结论 | 实测 | 判定 |
| :-- | :--- | :--- | :---: |
| 1 | `*-cache.lib` 需确定性拆分（LibCool 11 / amp-rescue 4 / power 3），否则 108 个符号静默丢失 | 拆分结果 11/4/3，引用符号 18/18 全部命中，原始 Windows 绝对路径被 `${KIPRJMOD}` 相对路径替代 | ✅ |
| 2 | PCB 板框 99.50 × 75.90 mm，坐标精确 | `eprj3-parser` 读出 1968.50–5885.83 × −5431.10–−2442.91 mil，换算一致 | ✅ |
| 3 | PCB 网表 51/51 网络、引脚集合 100% 守恒 | 与 `amp.net` 逐网比对一致 | ✅ |
| 4 | S1 直接导入丢失 **185 段**铜走线；via 未被恢复 | 精确对账为 **188 段**缺失（其中 4 段长度 <1 mil，按 >1 mil 口径为 184 段）；via 缺 **1 个**（GND） | 🟡 数量近似，口径未说明 |
| 5 | S2 恢复 185 段走线，修复 23 处 Connection Error | S1 993 段 → S2 1158 段（**+165**）；与源精确匹配仅 **+140**；当前仍缺 **48 段**源铜，且新增 **25 段**非源走线；GND via 仍缺 1 个 | ❌ 数字与结果均不成立 |
| 6 | 73/73 立创 C 编号绑定，实库回读校验、0 幻觉 | 绑定均存在，但 **17 个位号语义错料**（见第二节）；“verified” 仅代表料号存在 | ❌ 只验证了存在性 |
| 7 | 修复 `L2/L3/L4` 的 `10uF` → `10uH` | 原理图 `Value` 与 PCB `Name` 仍为 `10uF`；只改了 `Supplier Part`/`Footprint` | ❌ 未修复 |
| 8 | 原理图 ERC 11 Fatal → 0 Error | 11 个 `MISSFOOTPRINT` 的封装 UUID 已补齐（离线 73/73 均可解析）；但 `s2-lcsc-bom-binding.json` 的 `ercAfter` 仍记录 11 fatal / 100 warn，与报告矛盾 | 🟡 需在线复跑（本轮 `lceda-pro open` 因工程已在 GUI 会话中占用而阻塞） |
| 9 | 严格 DRC 86 → 1 Error | 未复跑；离线铜箔对账仍存在 48 段缺口与 25 段非源走线，无法证明“CU 100% 恢复” | 🟡 |
| 10 | `eprj3-parser` 继承 DEVICE META 后 BOM 73/73 | BOM 73/73 成立；但 instance 的 `Footprint: null` 会覆盖 DEVICE META，修复前 footprint 仅 18/73 | ✅（已修复，见第三节） |

---

## 二、S2 BOM 绑定语义错误清单（17/73 位号）

`verifiedBound: 73` 的判定只调用了器件存在性回读；以下条目的目标规格与回读器件明显不符：

| 位号 | 目标规格 | 实际绑定 | 问题 |
| :--- | :--- | :--- | :--- |
| `C1`, `C2` | 1uF 63V 薄膜（MKS2 / WIMA） | `MT29F1G16ABBDAHC-IT:D`（Micron NAND Flash，VFBGA-63） | 器件类别完全错误；原理图属性已写入 `Manufacturer=micron` |
| `C33`–`C36` | 680nF 50V 1206 | `CAPD25F10`（THT，Φ25.4 mm） | 封装/体积与 PCB 0805 焊盘冲突，无法贴片 |
| `C37`–`C40` | 10nF 100V 0805 | `IN4148WT`（SOD-523 二极管） | 器件类别错误 |
| `C6`, `C7`, `C31`, `C32` | 1000uF **25V** | `NXA16VB1000M10*16_LO`（1000uF **16V**） | 耐压不足 |
| `U1` | 78L12（12V LDO） | `HT7550-1(LX)`（5V LDO） | 输出电压错误 |
| `U2`, `U3` | NE5532P（双运放 DIP-8） | `STC15W101-35I-DIP8`（MCU） | 器件类别错误 |

**根因假设**：关键词检索（如 `680nF 50V 1206`）直接取 `results[0]`，未校验名称/封装/耐压/器件类别；精确 MPN 检索的 21 个规格则全部正确。绑定流程必须把“存在性回读”升级为“语义回读”。

### 通用语义校验规则（建议固化到绑定门禁）

1. **数值归一化**：解析 `1uF / 1000nF / 0.001mF / 1R / 10K / 10kΩ`，比较容差/阻值/感值；`10uF` 与 `10uH` 不可互换。
2. **器件类别匹配**：由符号名前缀或引脚数推断 `C/R/L/D/Q/U/J/SW/RV`，与 LCSC 器件类目比对。
3. **封装一致性**：LCSC 器件 `footprintName` 与工程 PCB footprint 的焊盘数、外形尺寸、贴装方式（SMD/THT）必须兼容；`1206` 与 `Φ25.4 mm THT` 判失败。
4. **额定值**：容值相同但耐压低于目标值判失败（`16V` vs `25V`）。
5. **丝印/极性**：二极管、电解电容、IC 的 pin1/极性映射必须与 PCB 封装一致。
6. **MPN 反查**：关键词检索命中后，用器件名称反查其 MPN 是否包含目标型号（`78L12`、`NE5532`）；不包含则拒绝。
7. **失败即回滚**：任一规则失败则保留原属性并记录 `bindErrors`，禁止写入 `Supplier Part`。

---

## 三、通用离线模块（已入库）

### 3.1 `packages/kicad5-migrator` · sanitizer

`sanitizeKicad5Project(sourceDir, outDir)`：

1. 从 `*.sch` 收集真实引用 `L <lib>:<symbol>`（而非猜测下划线位置）；
2. 解析 `*-cache.lib` 的 `DEF … ENDDEF` 块，用“引用精确匹配 → 唯一库前缀匹配 → 首下划线兜底”解析 `<lib>_<symbol>`，兜底项进入 `unresolvedSymbols`；
3. 每个库生成独立 `<lib>.lib`（仅重写 `DEF` 名称），生成 `${KIPRJMOD}/<lib>.lib` 的 `sym-lib-table`；
4. 重写 `.pro` 的 `[eeschema/libraries]`，移除 Windows 绝对路径；
5. 引用但缓存中不存在的符号进入 `missingSymbols`，作为导入前门禁。

在 `hack_amp` 上复现：`LibCool:11 / amp-rescue:4 / power:3`，`missing=[]`、`unresolved=[]`。

### 3.2 `packages/kicad5-migrator` · copper audit

`auditCopper(kicadPcbPath, epcb2Path, opts)` 以 KiCad 为真值对账 PCB 铜箔：

- 坐标：`x_mil = x_mm / 0.0254`，`y_mil = -y_mm / 0.0254`；图层 `F.Cu=1 / B.Cu=2 / In<n>.Cu=2+n`；via 记录在 `layerId=12`；
- 线段按 `net + layerId` 分组，无序端点匹配（默认容差 1 mil），宽差 >0.5 mil 单独记 `widthMismatches`；
- via 按 `net + 中心坐标` 匹配（默认 1 mil），尺寸差异不阻断匹配；
- 输出 `missingSegments / extraSegments / widthMismatches / missingVias`。

实测（源 1181 段 / 294 via）：

| 版本 | 板载段数 | 缺失段 | 多余段 | 缺 via |
| :--- | ---: | ---: | ---: | ---: |
| S1（HEAD~1） | 993 | 188 | 0 | 1 |
| S2（HEAD） | 1158 | 48 | 25 | 1 |

S2 仍缺的 48 段集中在 `VCC/B.Cu`（26 段）与 `Net-(C19-Pad1)/F.Cu`（13 段），其余为 `/IN_R`、`C20/C21/C22/C33/C36`；多余段集中在同样的网络，说明是“局部改线”而非“精确复原”。若这些网络由铺铜或改线保证连通，应以在线 DRC/网表为最终门禁，但不能宣称“源铜 100% 恢复”。

> 该模块是只读审计。写回动作建议由 `lceda-driver` 按审计结果生成 `pcb_PrimitiveLine.create` / via 创建计划，复用 `refactor-lock.yaml` 与快照回滚。

### 3.3 `packages/eprj3-parser` · 属性继承修复

KiCad 导入会在实例上写 `Footprint: null` / `Value: ""`，原实现 `{...deviceAttrs, ...instanceAttrs}` 会用空串覆盖 `DEVICE META` 的非空值，导致离线解析仅 18/73 个 footprint。已改为“空实例值不覆盖非空继承值”，并新增合成 fixture 回归测试。修复后 `hack_amp` 的 BOM 73/73 均能解析出 footprint。

### 3.4 空模板文档

`createProject` + `Existing Project` 会残留 `sch/Schematic1/P1.esch2`、`pcb/PCB1.epcb2`，解析器会将其计入 `schematics`/`schComponents`（110 vs 109）。迁移流程应在导入后按“无位号、仅图框”规则识别并清理空模板，或在解析层提供 `excludeTemplateDocs` 视图；清理动作需走快照回滚。

---

## 四、建议的迁移门禁流水线

```text
G0 源工程真值抽取      netlist 引脚集合 / 铜段+via / 板框 / BOM 规格
G1 kicad5-sanitizer    cache-lib 拆分 + 相对 sym-lib-table + .pro 修复
G2 导入与清理          删除空模板文档，确认有效文档集合
G3 离线对账            51 网 100% / 板框 0 偏移 / copper audit 缺口清单
G4 立创化绑定          语义校验 7 条规则，失败不写入
G5 ERC                 0 Error（含 MISSFOOTPRINT=0）
G6 严格 DRC + 网表      0 Error + 未涉改网络 100% 守恒
G7 ECO + 快照           SHA-256 可回滚
```

门禁原则：**“存在性回读”不等于“语义正确”**；**“在线 DRC 通过”不等于“源铜完整恢复”**。两者必须分别有可复现的离线证据。

---

## 五、复现命令

```bash
# 解析器全量测试（含 DEVICE META 继承回归）
node --test packages/*/test/*.test.ts

# sanitizer + copper audit 单元测试
node --test packages/kicad5-migrator/test/*.test.ts

# 真实工程对账
node -e "
import('./packages/kicad5-migrator/src/index.ts').then(({ sanitizeKicad5Project, auditCopper }) => {
  console.log(sanitizeKicad5Project('/path/to/kicad5', '/tmp/sanitized'));
  console.log(auditCopper('/path/to/amp.kicad_pcb', '/path/to/amp.epcb2'));
});"
```

---

## 六、遗留风险

1. **在线 ERC/DRC 未能复跑**：工程已在 GUI 会话中打开，`lceda-pro open` 阻塞超时；需在空闲会话或关闭现有窗口后复核 `ERC 0` 与 `DRC 1 Error` 的实际类型。
2. **S2 的 BOM 错料必须重绑**：17 个位号涉及电源、运放、功放输入耦合等关键位置，按当前工程直接下单会贴错料。
3. **`L2`–`L4` 的 Value 仍是 `10uF`**：BOM 若按 Value/Comment 导出，会与 `10uH` 的 MPN 冲突。
4. **铜箔只读审计未覆盖铺铜**：`VCC` 缺口可能由 zone 覆盖，需结合 `rebuildAllCopperRegions` 与在线 DRC 判断。
5. **`extraSegments` 未做 DRC 归因**：25 段非源走线可能是刻意改线，需在 ECO 中标注来源，避免误回滚。
