# 嘉立创 EDA CLI 无参考从零画板标准作业规范（Playbook）

> **适用范围**：基于 `lceda-pro` CLI（嘉立创 EDA 专业版 V4.1+）的 AI 辅助从零原理图绘制、PCB 布局布线、DRC 闭环验收与生产制造文件导出。  
> **核心理念**：不依赖参考截图，通过 **Spec-First + Probe-First + Wire-First + 双重网表/DRC 闭环** 的确定性约束体系，保证原理图可读性、电气零错误与 PCB 零违例交付。

---

## 一、全流程 6 步标准范式

```mermaid
flowchart TD
    S1["1. Spec-First<br/>锁定分块 / BOM / 预期网表真值 / NC 清单"] --> S2["2. Probe-First<br/>回读立创器件属性 + 探测真实引脚几何"]
    S2 --> S3["3. Wire-First<br/>分块布局 + 块内正交导线直连 + 通道隔离"]
    S3 --> S4{"4. 双重电气门禁<br/>ERC 0 Error 且<br/>导出网表 == 预期真值?"}
    S4 -->|否: 定位错连/漏连| S3
    S4 -->|是| S5["5. PCB 两阶段闭环<br/>导入封装 → 布局 DRC 0 违例 → 布线/铺铜/丝印 → 严格 DRC 0 违例"]
    S5 --> S6["6. 标准化交付<br/>分块导出制造文件 + 可见 GUI 窗口置顶预览"]
```

---

## 二、各阶段强制约束与执行细则

### 阶段 1：Spec-First —— 用结构化规格替代“参考图”
在调用任何绘图 API 之前，先在本地敲死 4 份确定性规格：
1. **功能分块表**：按信号流将电路划分为 `2×2` 或 `2×3` 的虚线功能区（例如：输入接口 → 电源管理 → 保护电路 → 核心控制 → 驱动/负载），预先分配每个分块的坐标包围盒。
2. **BOM 与封装规格表**：明确每颗器件的封装形态（如 `0603`、`0805`、`SOT-23-6`、`SOIC-8`、卧贴/立贴连接器），优先选用嘉立创基础库且带 3D STEP 模型的立创商城 C 编号。
3. **预期网表真值表（Expected Netlist）**：逐条写明每个网络的完整 `位号.引脚号` 集合，作为阶段 4 自动化验收的唯一真值。
4. **显式 NC 清单**：明确列出所有有意悬空的引脚（如未用的 USB 数据脚、固定焊盘、芯片悬空脚等）。

---

### 阶段 2：Probe-First —— 先校验器件与引脚几何，绝不盲猜
1. **严禁凭记忆硬编码立创 C 编号**：
   - 调用 `eda.lib_Device.getByLcscIds()` / `search()` 后，脚本必须回读校验 `name`、`footprintName`、`has3d` 与预期一致，防止错料。
2. **严禁假设符号默认朝向与引脚坐标**：
   - 不同厂商器件的引脚方向差异很大（如不同品牌 LED 的阳极 A / 阴极 K 默认方向可能相反）；
   - 先对每类器件执行一次轻量探测，通过 `comp.getAllPins()` 记录每个引脚相对锚点的 `(dx, dy)` 与方向；
   - 根据真实引脚坐标自动决定 `rotation` / `mirror`；
   - 若符号引脚相对锚点存在半格偏移（如 `±5`、`±15`、`±35`），相应将器件锚点偏移 `5`（如 `y=695`），确保所有引脚落在 `10 mil` 标准栅格上，避免 `NETOBJECTONGRID` 警告。

---

### 阶段 3：Wire-First —— 原理图强制“块内直连 + 通道隔离”
彻底告别 AI 画图常见的“满屏碎片化网络标签”和“垂直干线意外短路”：
1. **导线优先，极少网络标签与地线符号**：
   - 同一功能块内及相邻功能块之间的引脚必须使用 `getAllPins()` 返回的**原始精确坐标**绘制正交导线直连；
   - **同区共用电源/地母线**：严禁在每颗阻容/芯片下方都单独挂一个 `GND`/`VCC` 符号！同一行或同一功能区必须先拉一条**共享顶部 `VCC` 母线**与**共享底部 `GND` 母线**，整行只挂 **1 个 `VCC` 与 1 个 `GND` 符号**；仅对远距离跨区回绕信号（如跨整页的 `MOTOR_N`）使用 `NetPort`。
2. **独立走线通道（Channel Allocation）**：
   - 为每条垂直干线 / 水平干线分配互不冲突的 X/Y 坐标槽位，绝不让两条不同网络的垂直线复用同一 X 坐标；
   - 绕线时避开元件另一端引脚，禁止导线穿过分立阻容的另一侧焊盘。
3. **单点网络命名**：
   - 连接电源/地符号或端口的导线不重复传入 `net` 参数；局部命名网络（如 `CC1`、`B-`、`LED_K`）仅在主干线上命名一次，消除 `ONENETNAME` 重复标注警告。
4. **显式标记 No-Connect**：
   - 清理工程中可能存在的重名/多余 Schematic，保证 `Schematic1` 唯一；
   - 保存后通过 `eda.sch_SourcePin.setNoConnect()` 逐一为所有悬空引脚打上 NC 标记，并调用 `waitForAllDocsConsistent()` 等待异步落盘刷新。

---

### 阶段 4：双重电气门禁 —— ERC 0 Error + 网表真值 100% 匹配
1. **运行原理图 ERC**：调用 `eda.sch_Drc.check(true, false, true)`，要求 `error` 与 `fatalError` 为 **0**。
2. **运行网表真值比对（关键兜底）**：
   - ERC 0 Error **不等于**电路连接正确（例如两个普通 IO/功能引脚意外短接，ERC 可能不报错）；
   - 必须调用 `eda.sch_Netlist.getNetlist()` 解析实际导出的全部网络，与阶段 1 的**预期网表真值表**做集合 Diff：器件数、总引脚数、网络数、NC 引脚数、以及每条网络的引脚集合必须 **100% 一致**，否则阻断进入 PCB 阶段。

---

### 阶段 5：PCB 两阶段闭环 —— 先清布局冲突，再做布线与严格 DRC
> **坐标单位红线**：PCB 单位为 **`1 mil`**（`1 mm = 39.37007874 mil`），原理图单位为 **`10 mil`**，二者相差 **10 倍**，切勿混用。

1. **规范化同步导入**：
   - 确认 Board 唯一且正确关联当前 `schUuid` 与 `pcbUuid`（如游离则用 `dmt_Board.createBoard(schUuid, pcbUuid)` 重建绑定）；
   - 调用 `eda.pcb_Document.importChanges(schUuid, true)`（**必须传 `force = true`** 以跳过 GUI 弹窗避免 CLI 超时阻塞）。
2. **板框与参数化分区布局**：
   - 在板框层（Layer `11`）用 `pcb_MathPolygon.createPolygon(['R', ...])` + `pcb_PrimitivePolyline.create` 绘制圆角矩形板框；
   - 按「板边接插件/开关（信号引脚朝板内、安装孔距板边 ≥ 12 mil）→ 核心 IC 与电源模块 → 就近去耦电容 → 规则功能阵列（极坐标/矩阵参数化生成）」完成摆放。
3. **阶段一：布局 DRC（布线前）**：
   - 运行 `eda.pcb_Drc.check(true, false, true)`，过滤掉 `Connection Error`，专门检查 `Clearance Error`（SMD 焊盘间距 `>= 6 mil`、板框到焊盘/通孔间距等）；
   - 必须先将布局间距违例清零，再进入布线。
4. **阶段二：布线、铺铜、丝印与严格 DRC**：
   - 调用 `eda.pcb_Document.autoRouting()`（45° 拐角 + `COMPLETION` 优先）完成双层自动布线，确认 `failedNets.length === 0` 且 `ratlineCount === 0`；
   - 在顶层（Layer `1`）与底层（Layer `2`）创建内缩板框 `0.5 mm` 的实心 `GND` 铺铜（`preserveSilos: false`），并执行 `rebuildCopperRegion()`；
   - 在顶层丝印层（Layer `3`）空旷区添加板名、版本、接口与开关丝印；
   - 运行最终严格 DRC：`eda.pcb_Drc.check(true, false, false)` 必须返回 **`true`**，且详细列表长度为 **`0`**。

---

### 阶段 6：标准化制造导出与可见窗口交付
1. **分级导出制造文件**：
   - 小文件（`< 8 MB`，如 Gerber `.zip`、BOM `.xlsx`、Pick&Place `.xlsx`、PDF、Netlist）可直接通过 `lceda-pro invoke` 返回 base64 写盘；
   - 大文件（`>= 8 MB`，如 3D STEP 装配体、交互式 BOM `.html`）受 CLI 单次 IPC 返回 **8 MB 上限**限制，必须先暂存至渲染进程 `globalThis` 缓冲，再按 **`3 MB` 分块拉取**并流式写入磁盘，完成后释放缓冲。
2. **切换至可见客户端窗口交付**：
   - 批处理完成后关闭 `--headless true` 会话，释放工程锁；
   - 在用户桌面已打开的可见 GUI 会话中执行 `dmt_Project.openProject(projectUuid)`，打开原理图页与 PCB 页并 `zoomToBoardOutline()`，最后调用 `lceda-pro activate` 将客户端窗口置顶呈现。

---

## 三、常见 CLI 高频避坑速查表

| 场景 | 正确做法 | 错误做法 / 坑点 |
| :--- | :--- | :--- |
| 创建本地 `.eprj3` 工程 | `dmt_Project.createProject(..., 'eprj3')` + `openProject()` | 对不存在路径直接 `lceda-pro open --path` |
| 原理图转 PCB（CLI） | `pcb_Document.importChanges(schUuid, true)` | 省略 `force=true` 导致弹窗卡死超时 |
| 设置悬空引脚 NC | 先确保工程内无重名 Schematic，再调 `sch_SourcePin.setNoConnect` | 存在两份 `Schematic1` 报 `INTERNAL_ERROR` |
| 验证原理图无短路 | `sch_Drc.check` + `sch_Netlist.getNetlist` 双重核对 | 仅看 ERC 0 Error，漏掉合法引脚误连 |
| 导出 3D STEP / iBOM | `3 MB` 分块传输写盘 | 单次返回全量 base64 触发 `RESULT_TOO_LARGE` |
| 异步写盘后立即读取 | 调用 `waitForReady()` / `waitForAllDocsConsistent()` | 写完立刻读拿到过期缓存数据 |

---

## 四、视觉排版与丝印细节规范（ERC / DRC 查不出的坑）

ERC 和 DRC 只校验电气连接与铜皮焊盘安全间距，以下 3 类“视觉与工艺细节”必须靠确定性几何规则补齐：

1. **原理图文字排版铁律（0 压线 + 空间紧凑）**：
   - **优先上下排布**：默认将位号放器件上方、参数值放器件下方，居中贴近器件本体；
   - **冲突再紧凑横排**：仅当上方或下方被走线/邻近器件占据时，才合并到空旷一侧同行横排，且两者之间仅留**约 1 个空格间距（`12–14 units`）**，避免拉太宽浪费画布；
   - **自动化压线清零**：通过 `eda.sch_PrimitiveAttribute.getAll()` 读取全部 `Designator` / `Name` 坐标，与全部正交导线线段做 AABB 碰撞检测，要求重叠数为 **0**。
2. **PCB 本体外廓与丝印余量红线**：
   - 焊盘 DRC 通过不代表器件视觉不打架——封装外廓、自带位号丝印和自定义丝印都可能重叠或探出板框；
   - **经验安全间距**：
     - 同向并排 `0603` 阻容/LED 行距 **`>= 3.0 mm`**；
     - `SOT-23` / `SOT-23-6` 与周边阻容中心距 **`>= 4.5 mm`**；
     - 非板边器件中心距板框边缘 **`>= 3.2 mm`**（确保元件上方自带的位号丝印也稳落板内，不探出板外）；
     - 自定义功能丝印（如 `ON / OFF`、`CHG / OK`）距开关/接插件中心 **`>= 3.5–4.5 mm`**。
3. **布局微调后的强一致闭环**：
   - 每次调整 PCB 元件坐标后，必须完整重跑 **`布局 → 自动布线 + 双面铺铜 → 丝印同步 → 严格 DRC（0 违例）`**；
   - 所有视觉细节在可见 GUI 窗口确认定稿后，再统一重新导出最终版 `Gerber / BOM / PnP / 3D STEP`，杜绝设计文件与下单文件失步。

