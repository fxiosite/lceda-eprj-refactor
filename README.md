# EprjRefactor (`lceda-eprj-refactor`)

> **面向嘉立创 EDA（`.eprj3` & `lceda-pro` CLI）的 AI 工程迁移、局部改版与 ECO 闭环引擎**  
> **参赛话题**：`#嘉立创EDA AI生态热身赛`  
> **参赛赛道**：AI Agent 赛道（独立 Agent + 跨平台 Agent Skill + 确定性 TypeScript 工具核）

---

## 一、项目简介与核心痛点

在硬件研发与开源硬件迭代中，最核心的两类高频痛点是：
1. **已有工程改版（占日常工作 80%+）**：BOM 降本换型、接口升级（Micro-USB → Type-C）、局部功能扩展时，原理图/PCB/BOM 极易失步；通用 AI 直接改图易误移已锁定的板框/安装孔/板边接口、幻觉编造立创 C 编号；更隐蔽的是 **原理图 ERC 0 Error 不等于电路正确**（合法引脚误短接 ERC 不报错）。
2. **传统非 AI 工程迁移治理（如 GitHub KiCad 工程 → `.eprj3`）**：原生导入后立创商城 C 编号绑定率为 0%，且常伴随大量 ERC 警告、PCB 断连、线宽规则违例与网表失步，无法直接给 AI 改版或嘉立创 SMT 下单。

**EprjRefactor** 将软件工程的 **“AST 解析 + 子图切片 + 约束锁 + 事务化重构 + 语义 Diff/ECO + 自动化回归门禁”** 引入嘉立创 EDA，通过 **`.eprj3` 离线确定性解析 + `lceda-pro` V4.1+ CLI 在线闭环**，实现跨生态迁移与原生改版的安全交付。

---

## 二、核心架构

```mermaid
flowchart LR
    S1["1. Parse & Slice<br/>离线解析 .eprj3 / .esch2 / .epcb2<br/>构建 CircuitGraph + 子图切片"] --> S2["2. Lock & Snapshot<br/>加载 refactor-lock.yaml<br/>目录快照 + SHA-256"]
    S2 --> S3["3. Plan & Pre-check<br/>LLM 输出结构化 RefactorPlan<br/>约束预检 + 立创实库回读"]
    S3 --> S4["4. Dual-Track Apply<br/>轨道A: 行级定向 Patch + format validate<br/>轨道B: lceda-pro API 增量修改"]
    S4 --> S5["5. Verify & ECO/Rollback<br/>ERC + 网表守恒 + 严格 DRC + 约束锁<br/>通过→ECO / 失败→修复或无损回滚"]
```

---

## 三、核心目标与加权验收表

| 编号 | 核心目标 | 验收标准（量化指标） | 权重 | 当前状态 |
| :--- | :--- | :--- | :---: | :---: |
| **G1** | **`.eprj3` 离线解析与影响面分析** | 依据 `lceda-pro doc format` 解析 `.eprj3`（`.esch2`/`.epcb2`），输出器件、封装、板框与网表拓扑，与 CLI 导出网表对照准确率 **100%** | **20%** | ✅ 已完成（单测全过） |
| **G2** | **自然语言驱动的三端联动改版与遗留硬件迁移治理** | 通过 `lceda-pro` CLI 实质修改本地工程，完成 T1–T3（`BREATH-555` 改版、`T2` 饮水机驱动板 Type-C 升级、`T3` 烧毁绕线机实物板逆向复活与防烧毁改版）及 `hack_amp` KiCad 迁移立创化，实现 SCH/PCB/BOM 联动更新 | **25%** | ✅ 已跑通 T1 + T2 + T3 + `hack_amp` 全闭环 |
| **G3** | **三重门禁与锁定约束守卫闭环** | 最终交付达到 **ERC 0 Error、严格 DRC 0 Error、未涉改网络拓扑 100% 守恒**，且所有声明锁定约束坐标偏移为 **0** | **25%** | ✅ `BREATH-555` & `hack_amp` 均达 0 Error |
| **G4** | **结构化 ECO 变更单与异常安全回滚** | 自动输出 Markdown + JSON 标准 ECO；遇约束冲突、短路指令或不存在料号（E1/E2）拦截报错并无损回滚（SHA-256 一致） | **15%** | ✅ 事务引擎 + CLI + E1/E2 回滚闭环完成 |
| **G5** | **多厂商模型兼容性实测与 Skill 生态集成** | 提供统一评测套件与标准 Agent Skill，同一代码版本 + 同一测试集实测通过 **≥ 10 家全球模型厂商**，公开完整日志 | **15%** | ✅ 已完成（实测 16 模型 / **13 家 3/3 全通过**，详见 [BENCHMARK.md](BENCHMARK.md)） |

---

## 四、首批基准工程展示（`T1: BREATH-555`）

首个开源 `.eprj3` 基准工程 `BREATH-555`（42 器件 / 125 引脚 / 30 网络 / ERC 0 Error / 严格 DRC 0 Error / 61×30mm R3 双层板）已实测跑通并入库，供离线解析、约束锁守卫与改版回归验收：

| 原理图（`Schematic1` · 6 分块导线直连） | PCB（`PCB1` · 8-LED 放射环 + 双面 GND 铺铜） |
| :---: | :---: |
| ![BREATH-555 原理图](images/Schematic1.png) | ![BREATH-555 PCB](images/pcb1.png) |

---

## 五、仓库结构

```text
lceda-eprj-refactor/
├── packages/
│   ├── eprj3-parser/        # 离线 .eprj3 / .esch2 / .epcb2 行记录流解析、CircuitGraph、语义 Diff、快照/SHA-256
│   ├── refactor-core/       # Constraint Guard 约束锁、RefactorPlan Schema/预检、事务化闭环引擎、ECO 生成
│   ├── lceda-driver/        # lceda-pro V4.1+ CLI 驱动封装（Headless 会话、实库回读、原位换料与 DRC 闭环）
│   ├── kicad5-migrator/     # KiCad 5 cache-lib 确定性拆分、PCB 铜箔/过孔只读对账、7 条 BOM 语义校验门禁
│   ├── cli/                 # 统一命令行入口 `eprj-refactor`（inspect / diff / verify / precheck / snapshot / rollback / kicad-*）
│   └── bench/               # 多厂商模型自动化评测套件（原生支持 OpenAI 兼容 / Anthropic / Gemini / Ollama 本地）
├── skills/
│   └── eprj-refactor/
│       └── SKILL.md         # 跨平台标准 Agent Skill（Claude Code / Codex / Antigravity / Trae / Qoder）
├── cases/
│   ├── T1-breath555/        # 基准工程 T1：555 呼吸灯板（42 器件 / 30 网络 / ERC & DRC 0 Error）
│   ├── T2-microusb-to-typec/# 基准工程 T2：2015 家用饮水机电机驱动板（Micro-USB → Type-C 16P + CC1/CC2 下拉升级，ERC/DRC 0 Error & 14 锁 0 偏移）
│   └── T3-image-pcb/        # 实战工程 T3：烧毁小绕线机调速板逆向复活与防烧毁改版（无源码照片 OCR → v1 基线 → 11 项缺陷审查修复 → v2 + ECO，ERC/DRC 0 Error）
├── images/                  # 基准工程原理图与 PCB 实机渲染图
├── docs/                    # 立项方案、路线图、CLI Playbook、KiCad 5 迁移加固实测
└── README.md
```

> KiCad 5 迁移加固（cache-lib 拆分 / 铜箔对账 / BOM 语义校验）实测见 [docs/kicad5-migration-hardening.md](docs/kicad5-migration-hardening.md)。

---

## 六、快速开始（当前已可运行）

环境要求：**Node.js >= 22.18**（推荐 Node 24+，零额外依赖即可直接运行 TypeScript 测试与解析器），可选安装 **嘉立创 EDA 专业版 V4.1+**（`lceda-pro` CLI）。

```bash
# 1. 克隆仓库
git clone https://github.com/fxiosite/lceda-eprj-refactor.git
cd lceda-eprj-refactor

# 2. 运行离线解析器与 BREATH-555 真值对照测试（探针 P1）
npm test

# 3. 使用统一 CLI 检视 T1 基准工程 BREATH-555 的 .eprj3 结构摘要（支持 --json）
npm run cli -- inspect cases/T1-breath555/project --json

# 4. 查看全部 CLI 子命令（inspect / diff / verify / precheck / snapshot / rollback / kicad-*）
npm run cli -- --help

# 5. 运行多厂商模型评测套件（内置 11 厂商模板；--include-mock 可零 Key 自测全流程）
npm run bench -- --models packages/bench/models.example.yaml --include-mock

# 6. 真机运行 T1 原位改版闭环探针（需安装嘉立创 EDA 专业版 V4.1+，在隔离临时副本上运行，不污染源工程）
npm run probe:t1
```

---

## 七、相关文档

- [多厂商模型兼容性实测报告（BENCHMARK）](BENCHMARK.md)
- [立项方案（Proposal）](docs/proposal.md)
- [工程落地路线图（Roadmap）](docs/roadmap.md)
- [嘉立创 EDA CLI 实战作业规范（Playbook）](docs/playbook.md)
- [lceda-pro 4.1.126 能力地图](docs/lceda-pro-capability-map.md)（[AI 精简版](docs/lceda-pro-capability-map.ai.md)）
