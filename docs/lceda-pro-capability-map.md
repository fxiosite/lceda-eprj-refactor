# lceda-pro 4.1.126 能力地图与本项目可利用面

> 实测来源：`/Applications/嘉立创EDA(专业版).app`（`4.1.126.e878aa07`）
> - CLI 实现：`Contents/Resources/app/cli-node.js`
> - 静态 API 类型：`assets/pro-api/0.3.99.0eaabe05/api-types.d.ts`（151 个公有类，594 个声明）

本文只记录“这版客户端里真实存在什么”，以及对本项目（离线解析 + CLI 闭环 + KiCad 迁移治理）可直接利用/暂不可用的部分。

---

## 一、CLI 命令树（`/opt/app/bin/lceda-pro` → Electron 入口）

所有命令都是 `lceda-pro <argv...>`，全局参数：`--help`、`--search <kw>`、`--mcp stdio|http [--host] [--port] [--token] [--cors]`。

| 命令 | 关键参数 | 说明 |
| :--- | :--- | :--- |
| `activate` | `--new-window` | 拉起并聚焦服务窗口（本版为 stub） |
| `open` | `--path <工程>`、`--headless` | 打开工程返回 session id；`.eprj3` 目录工程与磁盘双向同步；省略 `--path` 得到空白编辑器 |
| `session list` | — | 列出所有会话（origin=cli/user、工程路径、窗口标题）；**用户 GUI 打开的窗口也在列表里** |
| `session close` | `--session <id>`、`--destroy` | 关闭会话；批量脚本必须带 `--destroy`，否则每次 `open` 泄漏一个完整编辑器窗口 |
| `session abort` | `--session <id>` | 强杀会话（唯一能丢掉卡死窗口的方式） |
| `mode query` / `mode switch` | `--target offline\|half_offline` | 运行模式即时切换并写入 `config.json`；`online` 不可切换 |
| `invoke` | `--session`、`--code`/`--code-file`、`--fn`（默认 `run`）、`--args`、`--ext-uuid`（默认 `eda`）、`--timeout` | 在编辑器命令空间执行 JS；`ok:true` 只代表代码跑了，不代表业务成功 |
| `functions` | `--session` | 列出会话可见的扩展命令空间 |
| `doc api` | `--class-name`/`--method-name`/`--search` | 渐进式查询 `eda` 命名空间（类/方法/关键字） |
| `doc external` | `--session`、`--class-name` | 查询扩展注入的 `external` 命名空间（须有会话） |
| `doc format` | `--class-name`/`--search` | 查询设计格式类型（如 `EStrokeStyle`） |
| `format validate` | `--file`、`--lenient`、`--no-schema`、`--max-problems` | 官方校验 eprj3 记录流：结构/JSON/DOCHEAD/必填字段/跨原子引用；逐条给出行号+字段+修复提示；`ok=false` 即有 ERROR |
| `doctor` / `ping` / `stop` | — | 端点探活、优雅停止 |

`--mcp stdio|http` 暴露的是 3 个渐进式元工具（MCP 协议 `2025-06-18`）：

- `lceda-pro.help`：按命令路径返回摘要与 inputSchema
- `lceda-pro.discover`：按关键字检索命令
- `lceda-pro.call`：执行命令

即 MCP 不逐个命令建工具，而是“先 help/discover 再 call”，适合做成 Agent Skill 的自发现入口。

### 已知阻断：CLI 连不上“已在运行的 GUI 实例”

实测环境：GUI 于 10:29 启动并保持运行；`$TMPDIR` 下存在 `JLCEDAProd0849036.sock`（10:30 创建）；但 `session list`、`doc api --search drc`、`doctor` 全部挂起（50s+ 无输出、无退出），也没有派生出第二个 `LCEDA-Pro` 主进程。

从 `cli-node.js` 的执行路径看：CLI 先探测端点（`k2(endpointName)`），只有端点不存在时才 `spawn` 一个带 CLI 上下文的客户端；而 GUI 启动的实例虽然创建了同名 socket，却未启用 CLI 桥（桥依赖 `LCEDA_CLI_CTX`，只在经 CLI 拉起时注入）。CLI 连上后等不到应答，就一直阻塞。

**结论**：这套 CLI 目前只能用“CLI 自己拉起实例”的方式工作。要用它跑本项目探针，需先退出 GUI（避免未保存改动），再执行 CLI 命令；`doctor` 是官方诊断入口。**在 GUI 常开的情况下不要指望 CLI 能接管现有会话。**

---

## 二、EDA API 分层（迁移相关）

API 分为两层：

1. **编辑器层**（`SCH_*` / `PCB_*` 基础类）：只作用于“当前打开的文档页”，需要可见/活动编辑器。
2. **源数据层**（`DMT_Source*`、`SCH_Source*`、`SCH_SourcePrimitive*`、`PCB_SourcePrimitive*`）：按数据标识寻址，**不依赖前端打开对应工程**，`DMT_SourceProject.virtualOpenProject({ cPath })` 虚拟打开后即可读写，且接口强制异步落盘。

本项目中值得直接调用的类：

| 类 | 关键方法 | 用途 |
| :--- | :--- | :--- |
| `DMT_SourceProject` | `virtualOpenProject` / `closeVirtualProject` / `getAllVirtualOpenedProjects` | 无窗口打开 `.eprj3` 目录工程，作为所有 Source 操作的前置 |
| `SCH_SourceDrc` | `check(ISCH_SourceIdentity)` → `{passed, violations}` | 源数据层业务 DRC，**不需要打开原理图页** |
| `SCH_SourceNetlist` | `getNetlistInRegion(options)` | 按区域取网表（可做子图守恒校验） |
| `SCH_SourceNet` | `getConnections(options)` | 某个图元的网络连接关系 |
| `SCH_SourcePin` | 引脚几何/属性读写 | 引脚级影响面分析 |
| `SCH_Netlist` | `getNetlist(type?)` / `setNetlist(type, text, netType?)` | **网表可写**：用权威网表回灌修正失步 |
| `PCB_Net` | `getNetlist(type?)` / `setNetlist(type, netlist)` / `getAllPrimitivesByNet` | PCB 侧网表读写、按网络取图元 |
| `PCB_Drc` | `checkDetailed(opts)` → `{state,totalCount,failedItems,violations,groups}`；`getDrcResult()`；完整规则配置读写 | 机器可判定的 DRC 门禁；可映射 KiCad 约束 |
| `PCB_Drc`（规则） | 网络类/差分对/等长组/焊盘对组 CRUD、`overwriteNetRules`、`overwriteRegionRules` | 迁移时重建 PCB 约束体系 |
| `SCH_Drc` | `check(strict, ui, verbose)` → `ISCH_DrcError[]` | 编辑器层 ERC 明细（`fatalError/error/warn` + rule + net） |
| `SCH_ManufactureData` | `getNetlistFile(type)`、`getBomFile(...)`、`getAltiumDesignerFile`、`getDisaSymbolFile`、`getPngFile`/`getSvgFile` | 权威导出（网表/BOM/Altium/DISA/位图） |
| `PCB_ManufactureData` | `getGerberFile`、`getPickAndPlaceFile`、`getBomFile`、`getNetlistFile`、`getIpcD356AFile`、`getIpc2581CFile`、`getOpenDatabaseDoublePlusFile`、`getDsnFile`、`getTestPointFile`、`getDxfFile`、`getPdfFile`、`getAltiumDesignerFile`、`getPadsFile`、`getDisaFootprintFile` | 制造/验证导出面远超我们当前用的 `.enet` |
| `LIB_Device` | `getByLcscIds(ids)`、`searchByProperties(props)`、`batchSearchDevices` | **按 C 编号精确取件**，替代模糊搜索 |
| `LIB_Symbol` / `LIB_Footprint` | `getDocumentSource` / `updateDocumentSource` / `getGeometry` / `searchByProperties` | 直接读写库符号/封装源码与几何 |
| `SYS_FileManager` | `setDocumentSource`/`getDocumentSource`、`importProjectByProjectFile(file, type)`、`getProjectFile`、`importLibrary` | 源码级改文档；工程/库导入 |
| `SYS_FileSystem` | `saveFileToFileSystem(uri, blob)`、`readFileFromFileSystem`、`listFilesOfFileSystem`、`getEdaPath/getProjectsPaths` | 把导出 `File` 落盘（无对话框） |
| `DMT_SourceSchematic` | `addPage` / `removePage` / `updatePage` / `addSchematic` / `removeSchematic` | 清理导入产生的空模板页、增删图页 |
| `DMT_SourcePcb` | `addPcb` / `updatePcb` / `removePcb` | PCB 文档级增删改 |
| `DMT_SourceBoard` | `addBoard` / `getBoard` / `getAllBoards` / `removeBoard` | “原理图 + PCB”板级组合管理 |
| `SYS_Help` | 渐进式披露 `eda` / `format` / `external` | 让 Agent Skill 在运行时自省 API |

---

## 三、新发现（对本项目最相关的几条）

1. **网表是可写的，不只是可导出的**：`PCB_Net.setNetlist` / `SCH_Netlist.setNetlist`。KiCad 迁移中“原理图正确但 PCB 断连”的问题，可以从“逐段补线”转为“以原理图网表为准回灌 PCB 网络”，再由 DRC 兜底。这比我们现在的行级补线更接近 EDA 原生语义。
2. **源数据层 DRC 可无窗口执行**：`SCH_SourceDrc.check` 返回 `{passed, violations}`，配合 `virtualOpenProject` 就能在 headless 下跑 ERC，不必依赖可见窗口或已打开的图页（也绕开了 `open` 超时）。
3. **PCB DRC 有结构化结果和完整规则 API**：`checkDetailed` 的 `state/totalCount/failedItems/groups` 可以做成客观门禁；网络类、差分对、等长组、焊盘对组可编程重建，用于承接 KiCad 的约束信息。
4. **制造导出面很宽**：除 Gerber/BOM/坐标外，还有 IPC-D-356A、IPC-2581C、ODB++、DSN、测试点、DXF、PDF、Altium/PADS/DISA 符号封装导出。做迁移验收时可用 IPC-D-356A/2581C 做第三方可读的网表/连接性对账。
5. **C 编号可精确绑定**：`getByLcscIds` 支持单个/批量，`searchByProperties` 支持 `supplierId/partNumber/partCode/value/footprintName` 等字段。hack_amp 的 17 处错绑（C1/C2 绑到 NAND、C37–C40 绑到二极管等）应改用精确 ID 回读，而不是模糊搜索。
6. **库符号/封装源码可直接读写**：`LIB_Symbol.updateDocumentSource` 与 `getGeometry`，意味着 KiCad cache-lib 拆分后的符号可以不经 GUI 写进工程库；结合 `SYS_FileManager.importLibrary` 可做“库级迁移”。
7. **官方没有 KiCad 转换入口**：`SYS_FormatConversion` 只有 Altium Designer 与 T/DISA 两组方法；`importProjectByProjectFile` 的 type 也只覆盖 JLCEDA/EasyEDA/Altium/Protel。**KiCad → `.eprj3` 只能走 GUI 导入或我们自己的转换器**，这条结论现在有客户端 API 层面的一手证据。
8. **官方格式校验器可用**：`format validate` 会校验整条记录流（多 DOCHEAD）并给出行号/字段/提示。我们目前只做解析，没有做官方 schema 层校验；把它纳入生成门禁可以提前拦截写坏的文件。
9. **文档/图页可编程增删**：`DMT_SourceSchematic.removePage` 可清掉导入产生的空模板页；`addPage` 可在迁移时补齐图页。
10. **MCP 是渐进式暴露**：`--mcp http` 只给 help/discover/call 三个工具，适合直接接进 Agent Skill 做命令自发现，而不是硬编码命令表。

---

## 四、落到两条流水线的建议

| 优先级 | 动作 | 目标 |
| :---: | :--- | :--- |
| P0 | `format validate` 纳入所有生成/改写 `.esch2/.epcb2` 的门禁 | 写坏文件在落盘前暴露（G1/G4） |
| P0 | BOM 绑定改用 `getByLcscIds` + `searchByProperties` 精确回读 | 修掉 hack_amp 17 处错绑，绑定率改为语义校验（G2） |
| P1 | 用 `PCB_Net.getNetlist` 与 `.enet`/KiCad 网表做三方差分；必要时 `setNetlist` 回灌 | 把“断连/失步”变成可修的确定性操作（G2/G3） |
| P1 | `virtualOpenProject` + `SCH_SourceDrc.check` 跑 headless ERC | 摆脱 GUI 会话依赖，探针可 CI 化（G3） |
| P1 | `PCB_Drc.checkDetailed` 输出 JSON 门禁，替代“0 Error”口头结论 | 门禁可审计（G3/G4） |
| P2 | 迁移验收加 IPC-D-356A / IPC-2581C 导出对账 | 第三方格式的连接性证据（G3） |
| P2 | `LIB_Symbol/Footprint.getDocumentSource` 读写库源码 | 库级迁移，减少 GUI 手工（G2） |
| P2 | `lceda-pro --mcp http` 接入 Qoder | Agent Skill 自发现（G5） |

---

## 五、未验证与风险

- **CLI 桥在 GUI 常开时不可用**（见第一节），以上 CLI 侧能力需要在“退出 GUI、由 CLI 拉起实例”的环境下复测。
- `virtualOpenProject` 的 `cPath` 与工程 `projectId` 的取值规则尚未实测；`setNetlist` 的 `netType` 语义与副作用（是否触发布线变更/规则重算）需要小工程验证后再用于真实改版。
- `PCB_Dfm` 仅私有化构建可用；`DMT_Folder/Team/Workspace` 仅在线模式可用，离线/半离线会失败。
- API 版本为 `0.3.99.0eaabe05`，随客户端升级可能变动；本文件对应客户端 `4.1.126.e878aa07`。
