# Playground Feature Changes — Verification Checklist

## 1. Scenarios Catalog (`/scenarios`)

- [ ] 页面正常加载，显示面包屑 `Playground / Scenarios`
- [ ] 卡片网格展示所有 Scenario（至少 3 张卡片：Remittance Inquiry / Cancel Transfer / Delayed Transfer）
- [ ] 每张卡片包含：名称、描述、Initial message 预览、channel tag、category tag、difficulty tag
- [ ] difficulty 颜色正确：easy=绿、medium=橙、hard=红
- [ ] 搜索框可按名称/描述过滤卡片
- [ ] Channel 下拉可过滤（chat / voice / email）
- [ ] Category 下拉可过滤
- [ ] 过滤后出现 "Clear" 按钮，点击清空所有过滤条件
- [ ] 卡片右下角 "Run →" 按钮跳转到 `/playground?scenario=<id>`
- [ ] 卡片右下角 "Add to Batch" 按钮跳转到 `/batches?scenario=<id>`
- [ ] 右上角 "Batch Run →" 按钮跳转到 `/batches`

---

## 2. Batch Runs 列表页 (`/batches`)

- [ ] 页面正常加载，显示面包屑 `Playground / Batch Runs`
- [ ] 首次无数据时表格显示 "No batch runs yet. Start one →"
- [ ] 点击 "Start one →" 或右上角 "+ New Batch" 打开创建弹窗
- [ ] 弹窗包含：
  - [ ] 场景多选（Checkbox 列表，可同时勾选多个 Scenario）
  - [ ] Agent Version 下拉（v1.0 / v0.9）
  - [ ] Persona 下拉（Neutral / Angry / Confused / Happy）
  - [ ] Concurrency 数字输入（1–10）
  - [ ] Tag 文本输入（可选）
  - [ ] "Start Batch (N)" 按钮显示已选场景数量
  - [ ] 未选场景直接提交时显示校验错误
- [ ] 创建成功后自动跳转到该批次详情页
- [ ] 从 `/batches?scenario=<id>` 进入时弹窗自动预选对应场景
- [ ] 表格列：Tag、Version、Scenarios 数量、Concurrency、Success Rate、Status、Started
- [ ] Status 颜色：running=蓝、completed=绿、errored=红、cancelled=橙、queued=灰
- [ ] Success Rate 颜色：≥90%=绿、≥70%=橙、<70%=红
- [ ] 点击任意行跳转到对应详情页
- [ ] Status 下拉过滤可筛选批次列表
- [ ] "↻ Refresh" 按钮重新拉取列表

---

## 3. Batch 详情页 (`/batches/[id]`)

### 顶部信息

- [ ] 面包屑 "Batch Runs / <tag 或 id 前 8 位>" 可点击返回列表
- [ ] 显示批次状态 Tag（颜色同列表页）
- [ ] 显示 agentVersion · persona · concurrency · 启动时间
- [ ] 批次处于 running/queued 状态时显示红色 "Cancel" 按钮
- [ ] 点击 Cancel 后状态变为 cancelled，按钮消失

### 4 张统计卡片

- [ ] **Success Rate**：大号百分比，颜色同列表页阈值；副标题 "X passed / Y total"
- [ ] **Avg Latency**：显示秒数（保留 1 位小数）；副标题 P95 延迟
- [ ] **Progress**：`完成数/总数` + 线性进度条；running 时进度条旁显示 Loader 小图标；显示百分比
- [ ] **Failure Distribution**：有失败时显示 DonutChart + 图例（颜色区分原因）；无失败时显示 "No failures"

### SSE 实时更新

- [ ] 批次 running 时页面不需要刷新，Session Results 表格随任务完成自动更新
- [ ] 进度卡片数字实时增长
- [ ] 批次完成后 Aggregate 数据自动填充

### Session Results 表格

- [ ] 列：序号、Scenario 名称 + sessionId、状态、结果、延迟、Response 预览
- [ ] 状态 running 时该行显示 Loader 小图标
- [ ] 结果 PASS=绿、FAIL=红；鼠标悬停 FAIL 显示 failureReason tooltip
- [ ] 延迟格式：`X.XXs`
- [ ] Response 预览截断超过 120 字符，末尾显示 `…`

### Scenario Breakdown 表格（有数据时显示）

- [ ] 每个 Scenario 一行：名称、运行次数、成功率 tag、平均延迟、最后失败原因

---

## 4. 导航栏更新

- [ ] 展开状态侧边栏出现 "Scenarios" 条目（在 Sessions 下方）
- [ ] 展开状态侧边栏出现 "Batch Runs" 条目（在 Scenarios 下方）
- [ ] 折叠状态（图标模式）对应位置出现 Scenarios / Batch Runs 图标
- [ ] 悬停图标时 Tooltip 显示正确名称
- [ ] 点击导航跳转正确路由，当前页面高亮

---

## 5. 联动流程（端到端）

- [ ] `Scenarios → Add to Batch → /batches?scenario=X` → 弹窗自动预选 Scenario X → 创建批次 → 跳转详情页 → 实时看到进度
- [ ] `Scenarios → Run → /playground?scenario=X` → Playground 自动填入对应 Scenario（如已实现）

---

## 6. TypeScript / 构建

- [ ] `npx tsc --noEmit` 零报错
- [ ] 开发服务器无编译警告（浏览器 Console 无红色 TS 错误）

---

**新增文件清单**

| 文件                                              | 说明                          |
| ------------------------------------------------- | ----------------------------- |
| `web/lib/scenarios.ts`                            | Scenario 数据类型与目录       |
| `web/lib/batchStore.ts`                           | 批次状态、SSE、Agent 调用逻辑 |
| `web/pages/scenarios/index.tsx`                   | Scenarios 目录页              |
| `web/pages/batches/index.tsx`                     | Batch 列表页 + 创建弹窗       |
| `web/pages/batches/[id].tsx`                      | Batch 详情页（本次新增）      |
| `web/pages/api/playground/batches/index.ts`       | 列表/创建 API                 |
| `web/pages/api/playground/batches/[id]/index.ts`  | 详情 API                      |
| `web/pages/api/playground/batches/[id]/stream.ts` | SSE 流 API                    |
| `web/pages/api/playground/batches/[id]/cancel.ts` | 取消 API                      |

**修改文件清单**

| 文件                                 | 改动                                               |
| ------------------------------------ | -------------------------------------------------- |
| `web/components/Layout/nav-items.ts` | 新增 `scenarios`、`batches` 路由                   |
| `web/components/Layout/Navbar.tsx`   | 新增 Scenarios、Batch Runs 导航条目（展开 + 折叠） |
