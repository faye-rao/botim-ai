# GRAS UI 需求清单

> 基准版本：`5df7b37`（feat(web): GRAS alerts/rules UI polish）  
> 来源：产品 prototype review 意见 + 2026-04-29 截图  
> 日期：2026-04-29

---

## 1. Rules 页面 — 新增 / 编辑规则功能

**背景**  
当前 Rules 列表（`web/pages/rules/index.tsx`）为只读视图，无法在 UI 创建或修改规则。

### 1.1 入口

- [ ] 列表页标题区右侧添加 **"Add Rule"** 按钮
- [ ] 每行末尾添加 **"Edit"** 操作（点击打开同一个 Modal，带预填值）

### 1.2 表单字段

表单复用 `Modal` 或 `Drawer`（Mantine 9），按 Layer 分组展示：

| 字段 | 类型 | 说明 |
|------|------|------|
| `name` | TextInput | 规则名称，必填 |
| `description` | Textarea | 规则描述，必填 |
| `category` | Select | 与现有 `CATEGORY_OPTIONS` 对齐 |
| `layer` | SegmentedControl | `L1` / `L2` / `L1+L2` |
| `severity` | Select | `Critical / High / Medium / Low` |
| `default_action` | Select | `Allow / Block / Route / Fallback` |
| `status` | Select | `Active / Disabled / Shadow` |
| **Layer 1 配置**（当 layer 含 L1 时展示） | | |
| `l1_patterns` | TagsInput | 正则 / 关键词列表 |
| `l1_threat_type` | TextInput | 对应截图 `threat_type` |
| `l1_case_sensitive` | Switch | 大小写匹配 |
| **Layer 2 配置**（当 layer 含 L2 时展示） | | |
| `l2_confidence_threshold` | NumberInput | 0–1，置信度阈值 |
| `l2_model` | TextInput / Select | 使用的 LLM 或分类模型 |

### 1.3 API 需求

- **后端**：`POST /gras/rules`（新增）、`PUT /gras/rules/{rule_id}`（编辑）
- **Schema**：在 `api/gras/schemas.py` 新增 `RuleCreateRequest` / `RuleUpdateRequest`
- **前端客户端**：在 `web/lib/gras.ts` 新增 `createRule` / `updateRule`，不允许页面内 inline `fetch`

---

## 2. Rules 页面 — 重命名 "Pending" 列

**背景**  
`web/pages/rules/index.tsx:195` 的列头 `"Pending"` 含义不明，指的是"待审核 alert 数量"。

- [ ] 将列头 **"Pending"** 改为 **"Awaiting Review"**
- [ ] 对应 tooltip / aria-label 同步更新（如有）

---

## 3. Alert Details 页面 — Guardrail Analysis 面板增强

### 3.1 补充 L1 / L2 分析字段

截图显示 guardrail API 实际返回的字段比 `AlertDetail` schema 中 `l1_result` / `l2_result` 包含的更多。

**L1 Result 缺失字段**（`api/gras/schemas.py:L1Result`）：

| 字段 | 截图来源 | 含义 |
|------|---------|------|
| `confidence` | `"confidence": 0.99` | L1 匹配置信度 |
| `detected_pattern` | `"detected_pattern": "Rule match: ..."` | 命中的具体模式路径 |
| `threat_type` | `"threat_type": "SecurityThreat #BLC_HIJACKING..."` | 威胁类型标签 |
| `message` | `"message": "Rule matching attempt detected"` | 可读说明 |

**L2 Result 缺失字段**（`api/gras/schemas.py:L2Result`）：

| 字段 | 截图来源 | 含义 |
|------|---------|------|
| `threat_type` | `"threat_type": "Title_hijacking"` | L2 威胁类型 |
| `message` | `"message": "Turn property..."` | L2 可读说明 |

**Actions**：
- [ ] `api/gras/schemas.py`：`L1Result` 新增 `confidence: float | None`、`detected_pattern: str | None`、`threat_type: str | None`、`message: str | None`
- [ ] `api/gras/schemas.py`：`L2Result` 新增 `threat_type: str | None`、`message: str | None`
- [ ] `web/lib/gras.ts`：同步更新 `L1Result` / `L2Result` TypeScript 接口
- [ ] `web/pages/alerts/[alertId].tsx`：`GuardrailAnalysis` 组件展示上述字段（字段存在时渲染，`null` 时跳过）

### 3.2 展示完整规则描述

`AlertRuleEmbed`（`schemas.py:141`）已包含 `description` 字段，但 `GuardrailAnalysis` 组件未渲染。

- [ ] 在 "Triggered Rule" 区块下方增加 `rule.description` 展示（`Text size="sm"`）

### 3.3 处理时延（Latency）

- [ ] `AlertDetail` schema 新增 `processing_time_ms: int | None`（后端在生成 alert 时记录）
- [ ] `GuardrailAnalysis` 组件末尾展示：`Processing Time: {x} ms`（字段存在时）

### 3.4 提升 Guardrail Analysis 面板视觉权重

**当前状态**：面板位于右侧侧边栏，`flex: "1 1 380px", maxWidth: 520`，Session Replay 占主要宽度。

- [ ] 将布局改为上下两区块：**Guardrail Analysis 置顶全宽**，Session Replay 在下方
- [ ] 或：提升右侧侧边栏比例，将 `flex` 从 `380px` 调整至 `480px`，并移除 `maxWidth: 520` 限制
- [ ] 对 Guardrail Analysis 卡片加重边框或背景色，与 Mantine `theme.ts` 保持一致（两种配色方案均测试）

---

## 4. Alerts 列表页面 — 可视化统计

**背景**  
当前页面仅有纯表格，无法快速感知 alert 分布。

- [ ] 在过滤器上方添加 **统计摘要行**，包含三组 Donut Chart（Mantine `@mantine/charts`）：

| 图表 | 维度 | 说明 |
|------|------|------|
| By Rule | `rule_name` (Top 5 + Other) | 哪条规则触发最多 |
| By Category | `category` | 各类型威胁占比 |
| By Decision | `review_decision` + Pending | 审核结论分布 |

- [ ] 统计数据来源：新增 `GET /gras/alerts/aggregate` 端点，接受与 `/gras/alerts` 相同的过滤参数，返回以上三组聚合数据
- [ ] 图表响应过滤器变化（和表格联动，同一套参数）
- [ ] 在 `web/lib/gras.ts` 新增 `getAlertAggregate` 客户端函数

---

## 依赖 & 优先级建议

```
P0（影响理解 / 核心功能）
  ├─ 3.1  L1/L2 字段补全（schema + UI）
  ├─ 3.2  规则描述展示
  └─ 2    "Pending" 列重命名

P1（体验提升）
  ├─ 3.4  Guardrail Analysis 视觉权重
  ├─ 3.3  处理时延展示
  └─ 4    Alerts 统计图表

P2（功能扩展）
  └─ 1    Add/Edit Rule Modal
```

---

## 受影响文件

| 文件 | 变更类型 |
|------|---------|
| `api/gras/schemas.py` | 扩展 `L1Result`、`L2Result`、`AlertDetail`；新增 `RuleCreateRequest` |
| `api/routes/gras.py` | 新增 `POST /rules`、`PUT /rules/{id}`、`GET /alerts/aggregate` |
| `api/gras/store.py` | 新增 rule 写操作、alert 聚合查询 |
| `web/lib/gras.ts` | 同步 schema；新增 `createRule`、`updateRule`、`getAlertAggregate` |
| `web/pages/rules/index.tsx` | 列名重命名；Add/Edit 入口 |
| `web/pages/rules/[ruleId].tsx` | 可选：Edit 入口复用 |
| `web/pages/alerts/index.tsx` | 统计图表区块 |
| `web/pages/alerts/[alertId].tsx` | `GuardrailAnalysis` 字段扩充；布局调整 |
| `web/components/gras/Badges.tsx` | 无预期变更 |
