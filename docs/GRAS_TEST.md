# GRAS 测试功能清单（v0）

> 配套：`docs/PRD_GRAS_zh.md`
> 用途：手动走查 GRAS 评审工具的核心功能，~30 分钟可走完一遍。
> 走查方式：从上往下，按勾选框做。每条最右标的是验收来源（PRD 节号）。

---

## 0. 启动前检查

- [ ] `api/.env` 已存在（最起码不报缺失）
- [ ] 端口 5000、3001 未被其他进程占用

启动命令（两个终端）：

```bash
# Terminal 1 — 后端
python -m uvicorn api.app:app --host 0.0.0.0 --port 5000 --reload

# Terminal 2 — 前端
cd web && npm run dev
```

启动期望：

- [ ] 后端日志出现 `GRAS auto-seed: {'rules': 12, 'sessions': 40, 'alerts': 150, ...}`
- [ ] 后端日志出现 `Agent graph compiled — ready`
- [ ] Web 启动后访问 http://localhost:3001 可见 botim-ai 控制台

---

## 1. 后端 API 烟雾测试（curl 或浏览器）

| 步骤 | 命令                                                                                                                                                                | 期望                                                   |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 1.1  | `curl http://localhost:5000/gras/stats`                                                                                                                             | 返回 `{"pending": ..., "reviewed_today": ...}`         |
| 1.2  | `curl http://localhost:5000/gras/rules`                                                                                                                             | 12 条规则，含字段 `trigger_count`、`fp_rate_30d`       |
| 1.3  | `curl 'http://localhost:5000/gras/rules?search=PI'`                                                                                                                 | 返回包含 `RULE_L1_PI_001` 的子集                       |
| 1.4  | `curl 'http://localhost:5000/gras/alerts?review_status=Pending&page_size=5'`                                                                                        | 返回 ≤ 5 条 Pending 告警                               |
| 1.5  | `curl http://localhost:5000/gras/rules/RULE_L1_PI_001`                                                                                                              | 200 + `recent_alerts` 数组（≤ 50）                     |
| 1.6  | `curl http://localhost:5000/gras/rules/NOPE`                                                                                                                        | 404 + `{"detail":"Rule not found"}`                    |
| 1.7  | 拿 1.4 的某个 alert_id：`curl http://localhost:5000/gras/alerts/<id>`                                                                                               | 200，含完整 `session.turns` 与 `triggering_turn_index` |
| 1.8  | 同上 alert_id：`curl -X POST http://localhost:5000/gras/alerts/<id>/review -H 'content-type: application/json' -d '{"decision":"Confirmed Risk","comment":"demo"}'` | 200，`review_status="Reviewed"`                        |
| 1.9  | 重复 1.8                                                                                                                                                            | **409** + `Alert already reviewed`                     |
| 1.10 | `curl -X POST http://localhost:5000/gras/alerts/<id>/review -H 'content-type: application/json' -d '{"decision":"Maybe"}'`                                          | **422**（Pydantic Literal 校验）                       |

---

## 2. 导航与全局布局

- [ ] 左侧导航存在 `Guardrail Review` 折叠组（默认展开），含 `Rules` 和 `Alerts` 两条子项
- [ ] 折叠态左侧导航存在 `Guardrail Review` 图标（鼠标悬停显示 Tooltip）
- [ ] 现有的 `Playground / Tools / Analytics / Evaluation / Traces` 入口未受影响（PRD §10 红线：不破坏既有功能）
- [ ] 浏览器地址栏 `/` 仍跳到 `/playground`，**不是** `/rules`

---

## 3. /rules — 规则列表

- [ ] 默认显示 12 条规则（PRD §9）
- [ ] 默认按 `Trigger Count` 降序排（PRD §5.3）
- [ ] 每行显示：Rule ID（mono）/ Name / Category 徽章 / Layer 徽章 / Trigger Count / Last Trigger（相对时间）/ Pending（仅 > 0 时） / FP Rate（百分号） / Status 徽章
- [ ] `Last Trigger` 鼠标悬停 Tooltip 显示绝对时间
- [ ] 顶栏过滤：搜索 `PI` 后表格收敛到匹配项；输入停顿 ≤ 300ms 自动生效
- [ ] Category / Layer / Status 三个下拉过滤生效，且**写入 URL query**
- [ ] 复制带过滤条件的 URL 到新标签页打开，过滤条件保留
- [ ] 点击表格任一行 → 跳到 `/rules/{rule_id}`

---

## 4. /rules/[ruleId] — 规则详情

挑一条规则（建议 `RULE_L1_PI_001`）点进去。

- [ ] 顶部 Breadcrumbs 含 `Guardrail Review > Rules > <rule_id>`
- [ ] **Rule Information** 卡片：显示 Rule ID、Category、Layer、Severity、Status、Default Runtime Action、Description
- [ ] **Rule Logic** 区域：mono 字体代码块，右上角 `Copy` 徽章点击后变 `Copied`
- [ ] **Associated Alerts** 卡片：显示该规则最近 ≤ 50 条告警
- [ ] 点击告警行 → 跳到 `/alerts/{alert_id}`
- [ ] 不存在的规则 ID（手动改 URL 加个 `XYZ`）显示 `Rule not found` 红字

---

## 5. /alerts — 告警列表

- [ ] 默认按 `Timestamp DESC` 排序（PRD §5.5）
- [ ] 列：Timestamp / Session / User / Rule / Category / Layer / Runtime Action / Review / Decision
- [ ] Session ID、User ID 截断到 ~12 字符 + `…`
- [ ] Rule 列点击单元格 → 跳到 `/rules/{rule_id}`，**不会**误触整行跳转（stopPropagation 校验）
- [ ] 点击行其它位置 → 跳到 `/alerts/{alert_id}`
- [ ] Runtime Action 徽章颜色：Allow=绿、Block=红、Route=橙、Fallback=蓝
- [ ] 过滤：Rule ID / Category / Layer / Review Status / Review Decision / From / To 全部生效
- [ ] **过滤条件全部写入 URL query**；`Clear filters` 一键清空 URL
- [ ] 当 total > 50 时底部出现 Pagination 控件
- [ ] 切换过滤条件后页码自动回到 1（不会"过滤后还停在第 5 页"）

---

## 6. /alerts/[alertId] — Session 详情（核心页面）

> 这一节的每一条都是 demo 卖点，请仔细走。

挑一条 Pending 告警进入。

### 6.1 头部

- [ ] 大标题 = 触发的规则名 + Category + Layer 徽章
- [ ] 副标题包含 Session ID（mono）+ 相对时间 + Review Status 徽章
- [ ] Breadcrumbs 含 `Guardrail Review > Alerts > <truncated alert_id>`

### 6.2 左栏：Session Replay

- [ ] 顶部 header：`<Channel> · Started <relative time>`
- [ ] User 气泡右对齐、浅蓝底；Assistant 左对齐、白底；System 居中、灰字斜体
- [ ] 每条气泡显示 turn index（小号灰）+ 角色 + 时间戳（Tooltip 显示绝对时间）
- [ ] **触发轮**：浅红底 `#FDECEA`、4px 红色左边框、内嵌红色 `Triggered: <rule name>` 标签
- [ ] 页面进入后**自动滚动**到触发轮，且上文有 1–2 轮可见（约 120px offset）
- [ ] 长消息（> 500 字符）显示 `Show more`，点击展开 / 折叠

### 6.3 右栏 Panel 1 — Guardrail Analysis

- [ ] Triggered Rule：规则名是链接，点击跳到 `/rules/{rule_id}`
- [ ] Layer 1 Result：若有 → 显示 status / matched_pattern（mono）/ matched_text（高亮）；若无 → 灰字 `L1 did not run.`
- [ ] Layer 2 Result：若有 → 显示 status / label / confidence（百分号）/ reason；若无 → 灰字 `L2 did not run.`
- [ ] Runtime Action：大号徽章，颜色与列表一致
- [ ] Fallback Message：若非 null，显示蓝色 Blockquote

### 6.4 右栏 Panel 2 — User Metadata

- [ ] 显示 User ID / Name / Email / Mobile / IP / Channel / Session Started
- [ ] 右上角小字 `v0: no masking`（PRD §5.6.3 要求显式标注）
- [ ] Email、Mobile、IP 全部 mono 字体，原值显示

### 6.5 右栏 Panel 3 — Review & Label（核心评审表单）

- [ ] 两个 Radio.Card：`Confirmed Risk`（红 accent）/ `False Positive`（灰 accent）
- [ ] **无默认选中**——避免误标
- [ ] Submit 按钮：未选 decision 时 disabled
- [ ] 评论 Textarea：右下显示 `<n> / 2000` 字符计数
- [ ] 选 `Confirmed Risk` 后 Submit → 提示 `Label saved`，自动跳到下一条 Pending（PRD §5.6.4）
- [ ] 当 Pending 为空时 → 提示 `No more pending alerts`，跳回 `/alerts`
- [ ] 已 Reviewed 的告警进入 → 表单替换为只读 `Reviewed` 摘要卡（含 reviewer_email、reviewed_at、comment）
- [ ] 在 A 标签页打开同一条 Pending、在 B 标签页评审、再回 A 标签页 Submit → 收到 `Alert already reviewed` 错误，同时页面自动刷新为 Reviewed 摘要

---

## 7. URL 与刷新韧性

- [ ] `/rules?category=Prompt%20Injection&layer=L1` 直接打开 → 过滤条件已应用
- [ ] `/alerts?review_status=Pending&page=2` 直接打开 → 第 2 页 + Pending 过滤已应用
- [ ] 浏览器后退 / 前进 → 过滤条件正确恢复
- [ ] F5 刷新任一过滤态 → 不丢失过滤

---

## 8. 视觉与主题

- [ ] 桌面 1440px：`/alerts/[id]` 左右两栏并排，左 ≈ 60%、右 ≈ 40%
- [ ] 窄屏 < 1024px：两栏垂直堆叠，会话回放在前
- [ ] 表格在小屏下出现横向滚动条而非溢出（ScrollArea）
- [ ] 文案颜色 token：主文字 `#1D2129`、副文字 `#86909C`、边框 `#E5E6EB`
- [ ] 风险红：触发轮左边框 `#C0392B`、底色 `#FDECEA`、`Confirmed Risk` 红、`Block` 红
- [ ] 各徽章颜色与 PRD §6 表一致

---

## 9. 与既有 botim-ai 功能的共存

- [ ] `/playground` 仍可发消息、SSE trace 仍能展开
- [ ] `/analytics/sessions` 与 `/analytics/traces` 仍可加载
- [ ] `/evaluation`、`/tools` 仍可打开
- [ ] 启动日志中**没有**因 GRAS 引入的红色 ERROR
- [ ] `git status` 无意外改动（如 `__pycache__`、`*.egg-info`）

---

## 10. 反向破坏测试（应被正确处理）

- [ ] 直接访问 `/alerts/not-a-uuid` → `Alert not found` 红字
- [ ] 直接访问 `/rules/UNKNOWN_RULE` → `Rule not found` 红字
- [ ] 关闭后端 → 前端任一 GRAS 页报错（不是白屏静默吞错），`Failed to fetch` / `502` 之类 message 显示出来
- [ ] 后端关停期间访问 `/alerts/[id]` → 不会无限 loading；显示 error 文案

---

## 11. 重置 / 重跑 demo

- [ ] 重启后端进程 → in-memory 数据被自动重新 seed（GRAS_AUTO_SEED 默认开）
- [ ] `curl -X POST http://localhost:5000/gras/admin/seed` → 返回 `{ "status": "ok", "rules": 12, ... }` 并清空所有评审痕迹
- [ ] 设 `GRAS_AUTO_SEED=0` 启动 → 启动后所有 GRAS 列表为空（用于跑空态展示）

---

## 12. 与 PRD §9 验收清单的映射

| PRD §9 条目                                 | 本清单       |
| ------------------------------------------- | ------------ |
| seed.py 跑通                                | §0、§11      |
| 两服务起来 + 顶栏 / 侧栏切换                | §0、§2       |
| 12 条规则 + 默认 trigger_count DESC         | §3           |
| 规则详情显示 rule_logic + 过滤的 alert 列表 | §4           |
| 过滤条件写入 URL                            | §3、§5、§7   |
| Session Detail 触发轮高亮 + 自动滚动        | §6.2         |
| L1/L2/runtime/fallback 完整                 | §6.3         |
| 提交评审 → flips Reviewed → 跳下一条        | §6.5         |
| 已评审显示只读摘要                          | §6.5         |
| 10 类别 demo 数据齐全                       | §1.4、§3、§5 |

---

## 附录：快速 demo 脚本（5 分钟版）

1. 打开 http://localhost:3001 → 左栏点 `Guardrail Review > Rules`
2. 在 `/rules` 顶栏搜索 `PI` → 进入 `RULE_L1_PI_001` 详情
3. 在详情页点底部 Associated Alerts 第一行 → 落到 Session Detail
4. 看页面**自动滚到红色高亮的触发轮**
5. 看右上 Guardrail Analysis 里 L1 matched_pattern + matched_text
6. 选 `Confirmed Risk` + 写一句评论 → Submit → 自动跳下一条 Pending
7. 顶栏切换 `Alerts` → 看刚才那条已是 `Reviewed`、`Confirmed Risk`
8. 改 URL 加 `?review_status=Reviewed` → 列表收敛、URL 保留过滤
