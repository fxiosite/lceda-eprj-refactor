# EprjRefactor 工程落地与仓库规划（Roadmap）

> 配套立项方案：[eprj-refactor-proposal.md](file:///Volumes/m2d1/ai/ai-docs/jlc-knowledge/eprj-refactor-proposal.md)  
> 实战经验基座：[lceda-cli-pcb-playbook.md](file:///Volumes/m2d1/ai/ai-docs/jlc-knowledge/lceda-cli-pcb-playbook.md) / [BREATH-555-CLI实战复盘与避坑指南.md](file:///Volumes/m2d1/ai/ai-docs/jlc-knowledge/55呼吸灯板/BREATH-555-CLI实战复盘与避坑指南.md)

---

## 一、技术栈与仓库结构选型

### 1.1 为什么推荐纯 TypeScript (Node.js 20+) Monorepo
- `lceda-pro invoke` 在渲染进程内直接执行 JavaScript，555 实战已沉淀了完整的 JS/ESM 驱动脚本；
- 使用 **TypeScript + Node.js（pnpm workspace）** 可以一套类型系统打通 `.eprj3` 离线解析器、`lceda-pro` 进程驱动、约束守卫、CLI 命令行、以及多模型评测器（通过 OpenAI-compatible / Anthropic / Gemini SDK），零跨语言胶水成本，且易于打包发布为 `npx eprj-refactor` 与标准 Agent Skill。

### 1.2 推荐仓库目录结构
```text
eprj-refactor/
├── README.md                       # 含 #嘉立创EDA AI生态热身赛、一键复现、加权验收表
├── BENCHMARK.md                    # 10+ 厂商模型实测汇总表与复现命令
├── package.json / pnpm-workspace.yaml
├── packages/
│   ├── eprj3-parser/               # 离线确定性内核：解析 .eprj3 / .esch2 / .epcb2 行记录流
│   │   ├── src/
│   │   │   ├── record-stream.ts    # 行记录解析器（header||body|）
│   │   │   ├── circuit-graph.ts    # 构建器件/引脚/网络/PCB 几何 CircuitGraph
│   │   │   ├── diff.ts             # AST 级语义 Diff（增删改器件、网络变化、坐标偏移）
│   │   │   └── snapshot.ts         # 目录级快照 + SHA-256 校验与无损回滚
│   │   └── test/                   # 使用 BREATH-555 作为首个 Golden 测试集
│   ├── lceda-driver/               # lceda-pro V4.1+ 确定性封装（沉淀 555 全部 10 个避坑点）
│   │   └── src/
│   │       ├── session.ts          # headless/GUI 会话管理、openProject、activate、waitForReady
│   │       ├── parts.ts            # LCSC 实库检索 + 强制回读校验 + 引脚几何探测
│   │       ├── sch-ops.ts          # 局部器件替换/新增/删除、通道正交连线、NC 标记、文字防压线
│   │       ├── pcb-ops.ts          # force=true 同步导入、锁定坐标保底、自动布线、双面铺铜、严格 DRC
│   │       ├── netlist.ts          # 网表拉取与预期拓扑集合比对
│   │       └── exporter.ts         # 分级导出（<8MB 直出 / >=8MB 3MB 分块写盘）
│   ├── refactor-core/              # 业务引擎：影响分析、约束锁 Guard、事务编排、ECO 生成
│   │   └── src/
│   │       ├── lock-guard.ts       # refactor-lock.yaml 解析与板框/孔位/器件/网络 0 偏移校验
│   │       ├── planner-schema.ts   # Zod 强类型改版计划 Schema（供各厂商 LLM 输出）
│   │       ├── transaction.ts      # 快照 → 执行 → 三重门禁 → 迭代/回滚事务闭环
│   │       └── eco-report.ts       # 生成 Markdown + JSON 结构化 ECO 变更单
│   ├── cli/                        # 用户与 Agent 统一入口：eprj-refactor
│   │   └── commands: inspect / plan / apply / verify / diff / rollback / bench
│   └── bench/                      # 多模型自动化评测框架（读 models.yaml，落盘完整日志）
├── skills/
│   └── eprj-refactor/
│       └── SKILL.md                # 跨平台标准 Agent Skill（Claude Code / Codex / Trae / Antigravity）
├── cases/                          # 开源真实 .eprj3 测试工程与锁定配置
│   ├── T1-breath555-upgrade/       # 复用已跑通的 BREATH-555 工程 + refactor-lock.yaml
│   ├── T2-microusb-to-typec/
│   ├── T3-mcu-i2c-sensor/
│   ├── E1-constraint-conflict/
│   └── E2-missing-part/
└── docs/
    ├── architecture.md
    ├── eprj3-format-notes.md       # 基于 lceda-pro doc format 整理的解析说明
    └── playbook.md                 # 沉淀自 555 实战的 CLI 工程规范
```

---

## 二、M1 启动前必须先跑通的 3 个最小技术探针（PoC）

555 实战验证了“从零生成”，而改版的核心挑战是**“增量修改不破坏原工程”**。在写大块业务代码前，建议用 `BREATH-555` 副本先做 3 个 10 分钟级探针验证：

1. **探针 P1（`.eprj3` 离线解析 vs 在线网表真值对齐）**
   - 用 Node 脚本解析 `55呼吸灯板/BREATH-555/sch/Schematic1/P1.esch2` 和 `pcb/PCB1.epcb2`，提取 42 颗器件、坐标、封装、板框尺寸，并与 `breath555_netlist.enet` 对照，确认 100% 一致。
2. **探针 P2（原理图局部替换器件 API 验证）**
   - 在 `BREATH-555` 副本中通过 `lceda-pro invoke` 将 `R3`（3kΩ 0603）原地替换为 `2.4kΩ` 0603（或将 `C2` 0805 换为 0603），验证：保留原位号/连线不破坏邻近导线，ERC 仍为 0 Error 且 30 网络拓扑 100% 一致。
3. **探针 P3（PCB 增量 `importChanges` 坐标保持验证）**
   - 在探针 P2 修改原理图后，执行 `eda.pcb_Document.importChanges(schUuid, true)`，实测核验：
     - 未改动器件（如 `J1`、`SW1`、`LED3–LED10`）与板框坐标是否保持 **0 偏移**；
     - 被替换封装的器件（如 0805 → 0603）是原地替换还是落到板外，以及是否只需局部重布或全板重布 + 重建铺铜即可收敛到严格 DRC 0 Error。

---

## 三、分周执行计划与 Git Commit 节奏

为满足评审“真实、连续开发历史”的要求，按周拆解为可验证的小步提交：

| 周次 | 里程碑 | 关键交付与 Commit 节点 |
| :--- | :--- | :--- |
| **W1（12月上旬）** | **M0 收口 + 探针验证** | 创建公开 GitHub 仓库；提交 `README.md`、立项文档、`cases/T1-breath555/`；跑通探针 P1/P2/P3 并记录技术结论 |
| **W2–W3（12月中下旬）** | **M1 确定性内核** | 完成 `eprj3-parser`（含单测与 `BREATH-555` Golden 对照）、`snapshot` 回滚、`lock-guard` 约束锁；抽离 555 脚本为 `lceda-driver` SDK |
| **W4–W5（1月上中旬）** | **M2 增量改版与 ECO** | 实现 `refactor-core` 事务引擎与 `cli`（`inspect/apply/verify/diff/rollback`）；依次打通 T1（`BREATH-555`）、T2、T3 及异常用例 E1/E2，输出标准 ECO 报告 |
| **W6（1月下旬）** | **M3 Skill + 多模型评测** | 编写 `skills/eprj-refactor/SKILL.md`；跑通 `bench` 自动化评测，实测 ≥ 10 家国内外+本地模型，整理 `BENCHMARK.md` 与原始日志 |
| **W7（2月上旬，2.12 前）** | **M4 社区实测与提交** | 邀请外部开发者试用并响应 Issue/PR；录制实机端到端演示视频；逐项核对防踩坑清单与加权验收表后正式提交 |
