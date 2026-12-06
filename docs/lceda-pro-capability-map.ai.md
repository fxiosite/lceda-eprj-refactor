# lceda-pro 能力速查（AI 精简版）

ver=4.1.126.e878aa07
api=pro-api/0.3.99.0eaabe05/api-types.d.ts (151 classes)
src=Contents/Resources/app/cli-node.js
scope=CLI + EDA API 中与 .eprj3 解析、改版闭环、KiCad 迁移相关部分
full=./lceda-pro-capability-map.md

## CLI

语法: `lceda-pro [global] <cmd> [flags]`
global: `--help` `--search K` `--mcp stdio|http [--host H --port P --token T --cors C]`

| cmd | flags | semantics |
| --- | --- | --- |
| open | --path P --headless | 返回 session；.eprj3 目录工程与磁盘双向同步；无 --path 开空白编辑器 |
| session list | - | 含用户 GUI 打开的窗口（origin=cli/user） |
| session close | --session ID --destroy | 批量脚本必带 --destroy，否则泄漏编辑器窗口 |
| session abort | --session ID | 唯一能丢弃卡死窗口的方式 |
| mode query/switch | --target offline\|half_offline | 即时生效并写 config.json；online 不可切 |
| invoke | --session ID --code\|--code-file F --fn run --args J --ext-uuid eda --timeout MS | 执行 JS；ok=true 仅表示代码跑了 |
| functions | --session ID | 列出会话扩展命令空间 |
| doc api | --class-name C --method-name M --search K | eda 命名空间自省（互斥使用） |
| doc external | --session ID --class-name G | 扩展注入 API，需会话 |
| doc format | --class-name T --search K | 设计格式类型（如 EStrokeStyle） |
| format validate | --file F --lenient --no-schema --max-problems N | 官方校验 eprj3 记录流；ok=false 有 ERROR；给行号/字段/修复提示 |
| doctor/ping/stop | - | 端点诊断/探活/停止 |

MCP: 仅 3 个元工具 `lceda-pro.help` `lceda-pro.discover` `lceda-pro.call`，协议 2025-06-18。渐进披露，勿逐命令硬编码。

### CLI 阻断（实测）

- 现象: GUI 常开时 `session list` `doc api` `doctor` 全部挂起(50s+)，无第二主进程。
- 证据: `$TMPDIR/JLCEDAProd0849036.sock` 存在(GUI 建)，不应答；桥依赖 LCEDA_CLI_CTX，仅 CLI 拉起时注入。
- 结论: CLI 必须自己拉起实例。用法=先退出 GUI → 再跑 CLI；GUI 常开时不可接管现有会话。

## EDA API（仅迁移相关）

分层: editor 层=`SCH_*`/`PCB_*` 基础类，限当前打开文档；source 层=`DMT_Source*`/`SCH_Source*`，按 ID 寻址、强制异步落盘、无需打开工程。

前置: `DMT_SourceProject.virtualOpenProject({cPath})`；关闭 `closeVirtualProject`；查询 `getAllVirtualOpenedProjects`。

| class.methods | use |
| --- | --- |
| SCH_SourceDrc.check(id)→{passed,violations} | headless ERC |
| SCH_SourceNetlist.getNetlistInRegion(opts) | 区域网表，子图守恒 |
| SCH_SourceNet.getConnections(opts) | 图元连接关系 |
| SCH_SourcePin.* | 引脚几何/属性读写 |
| SCH_Netlist.getNetlist(type?)/setNetlist(type,text,netType?) | 原理图网表读写 |
| PCB_Net.getNetlist(type?)/setNetlist(type,netlist)/getAllPrimitivesByNet(net,types?) | PCB 网表读写+按网取图元 |
| PCB_Drc.checkDetailed(opts)→{state,totalCount,failedItems,violations,groups}/getDrcResult() | 结构化 DRC 门禁 |
| PCB_Drc.(netRules/netByNetRules/regionRules/netClass/differentialPair/equalLengthNetGroup/padPairGroup).overwrite*/create* | 规则体系重建，承接 KiCad 约束 |
| SCH_Drc.check(strict,ui,verbose)→{type:fatalError\|error\|warn,rule,primitives,net}[] | editor 层 ERC 明细 |
| SCH_ManufactureData.getNetlistFile(type)/getBomFile/getAltiumDesignerFile/getDisaSymbolFile/getPngFile/getSvgFile | 权威导出 |
| PCB_ManufactureData.getGerberFile/getBomFile/getNetlistFile/getPickAndPlaceFile/getIpcD356AFile/getIpc2581CFile/getOpenDatabaseDoublePlusFile/getDsnFile/getTestPointFile/getDxfFile/getPdfFile/getAltiumDesignerFile/getPadsFile | 制造/验收导出面 |
| LIB_Device.getByLcscIds(ids)/searchByProperties(props)/batchSearchDevices(opts) | 精确绑定 C 编号 |
| LIB_Symbol/LIB_Footprint.getDocumentSource/updateDocumentSource/getGeometry/searchByProperties | 库源码读写 |
| SYS_FileManager.setDocumentSource/getDocumentSource/importProjectByProjectFile(file,type)/importLibrary | 源码级改文档、工程/库导入 |
| SYS_FileSystem.saveFileToFileSystem(uri,blob)/readFileFromFileSystem/listFilesOfFileSystem/getProjectsPaths | 导出文件落盘，无对话框 |
| DMT_SourceSchematic.addPage/removePage/updatePage/addSchematic/removeSchematic | 图页增删，清空模板页 |
| DMT_SourcePcb.addPcb/updatePcb/removePcb | PCB 文档增删改 |
| DMT_SourceBoard.addBoard/getBoard/getAllBoards/removeBoard | 板级(原理图+PCB)组合 |
| SYS_Help.* | 运行时自省 eda/format/external |

## 事实（每条自包含）

- F1 网表可写: PCB_Net.setNetlist/SCH_Netlist.setNetlist → 断连可“回灌网表”修，不必逐段补线。
- F2 headless ERC 可行: virtualOpenProject + SCH_SourceDrc.check，不依赖可见窗口。
- F3 PCB DRC 结构化: checkDetailed 的 state/totalCount/failedItems/groups 可作客观门禁。
- F4 导出面: 含 IPC-D-356A/IPC-2581C/ODB++/DSN/测试点/DXF/PDF/Altium/PADS/DISA。
- F5 BOM 精确绑定: getByLcscIds + searchByProperties(supplierId/partNumber/partCode/value/footprintName)。
- F6 客户端无 KiCad 入口: SYS_FormatConversion 仅 Altium/DISA；importProjectByProjectFile 仅 JLCEDA/EasyEDA/Altium/Protel。KiCad→.eprj3 只能 GUI 导入或自研转换器。
- F7 官方校验: format validate 做整流 schema/引用校验，可作写盘前门禁。
- F8 空页可删: DMT_SourceSchematic.removePage。
- F9 MCP 渐进披露: 仅 help/discover/call，适合 Agent Skill 自发现。
- F10 API 本地特性: PCB_Dfm 仅私有化构建；DMT_Folder/Team/Workspace 仅在线模式。

## 行动

- P0: format validate 纳入所有 .esch2/.epcb2 生成门禁。
- P0: BOM 绑定改 getByLcscIds/searchByProperties 精确回读（修 17 处错绑）。
- P1: PCB_Net.getNetlist 三方差分（.enet/KiCad/PCB），必要时 setNetlist 回灌。
- P1: virtualOpenProject+SCH_SourceDrc.check 跑 headless ERC，探针 CI 化。
- P1: PCB_Drc.checkDetailed 输出 JSON 门禁，替代口头“0 Error”。
- P2: 验收加 IPC-D-356A/IPC-2581C 对账；LIB_Symbol/Footprint 源码读写；--mcp http 接 Qoder。

## 风险

- CLI 侧能力需“退出 GUI 由 CLI 拉起”环境复测。
- virtualOpenProject.cPath/projectId 取值、setNetlist netType 语义与副作用未实测。
- API 版本随客户端升级可能变；本文对应 4.1.126.e878aa07。
