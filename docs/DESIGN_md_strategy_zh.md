# 策略：用一份"活的" `web/DESIGN.md` 让 AI 生成 UI

> 受众：botim-ai 设计 + 前端协作方。
> 目标：把项目现有 UI 约定（代码 + Figma）抽出来，凝练成一份 `web/DESIGN.md`——完整到**让 AI 仅靠 PRD 就能实现大部分新页面**，每个页面不再需要设计师参与。

---

## 1. 这事**能**做什么、**不能**做什么

### `DESIGN.md` 能做的

- 让 AI 生成的页面**视觉上一致**：颜色、间距、字号、圆角、阴影全部对得上。
- 强制 AI **使用现有组件**（`<Card withBorder>`、Mantine `Stack`/`Group`、`<SelectableCard>` 等），不再手写 `<div>` + 内联样式。
- 让常见**页面原型**（列表、详情、两栏、表单）能按模板套出来。
- 消除目前 ~80% 需要人介入的重复 UI 决策。

### `DESIGN.md` 做不到的

- 替你判断**何时需要发明新模式**。下一个功能要做复杂可视化 / 新颖表单交互——`DESIGN.md` 只能告诉 AI "用现有的"，不能教 AI "为这场景设计新原语"。这种情况设计师还是要画。
- 防止**同质化漂移**。所有 AI 生成的页面会共享一种"对，但都太像"的味道。对内工具能接受；对外产品 surface 风险更大。
- **自维护**。Mantine 升版、theme 改色、新模式落代码——不维护几个月就烂。所以必须配 §5 的硬规矩。

我们接受这些限制——这是"大部分内部页面不再需要每个都过设计师"的代价，不是这套方法的 bug，是它的形状。

---

## 2. 现有可用素材

| 来源                                                              | 提供什么                                 | 现状                           |
| ----------------------------------------------------------------- | ---------------------------------------- | ------------------------------ |
| `web/theme.ts`                                                    | Mantine 主题 override、NavLink 样式      | 薄（1 个组件 override + 字体） |
| `web/pages/playground.tsx`                                        | 两栏布局、消息气泡、trace 时间轴         | 单页里最丰富                   |
| `web/pages/evaluation.tsx`                                        | `<SelectableCard>`、滑块 + pill 输入模式 | 表单模式很全                   |
| `web/pages/analytics/sessions.tsx`                                | 列表页模板、汇总卡片、Drawer             | 列表页的标准形态               |
| `web/pages/rules/*`、`web/pages/alerts/*`（GRAS）                 | URL 写过滤、表格 → 详情、徽章颜色规约    | 最近的项目风格                 |
| `web/components/gras/Badges.tsx`                                  | 已编码的徽章配色规则                     | 已抽出来、可复用               |
| `CLAUDE.md` §"Red lines (code)" + `WORKFLOW.md` §"The never list" | "不要做"清单                             | 已在源码里                     |
| Figma 高保真稿（部分页面）                                        | 设计师对若干屏的意图                     | 覆盖率不全；URL 待你提供       |

`DESIGN.md` 就是**把这些来源融合、并解决它们之间矛盾**的那份文档。

---

## 3. 四阶段方案

### 阶段 1 — 从现有代码反推设计系统（Claude 单独做，~60 分钟）

我把 `web/` 下所有页面 + `theme.ts` + GRAS 组件全部读一遍，产出 **DESIGN.md 草稿**，分六节：

```
1. Token 层
   - 颜色（从真实使用中抽出 ~12 个 brand/text/border/state 色，
     不凭空发明）
   - 字号 + 字重（Inter，12/14/16/24，weight 400/500/600）
   - 间距尺度（Mantine 默认 + 已观察到的硬编码 8/10/12/16/20/32）
   - 圆角（10/12/16）
   - Mono 字体（JetBrains Mono / Consolas）—— 何时使用

2. 页面模板
   - 列表页（参考 analytics/sessions.tsx + /rules + /alerts）
   - 详情页（/rules/[ruleId] + /alerts/[alertId]）
   - 两栏页（playground.tsx）
   - 页面头部 = Breadcrumbs + Divider + Title/Subtitle + 右侧操作

3. 组件配方（10–15 个，每个带可复制代码）
   - <Card withBorder> + Card.Section 套法
   - <Table striped highlightOnHover> + 整行点击 + <ScrollArea>
   - <SelectableCard>（来自 evaluation.tsx）
   - 徽章颜色映射（已在 components/gras/Badges.tsx）
   - 消息气泡（user/assistant 异化圆角）
   - 表单字段组（label + 输入 + 错误）
   - Loading / Empty / Error 三态

4. 布局语法
   - Stack vs Group vs Box —— 何时该用哪个
   - 何时用 flex 1、何时用固定 width
   - 响应式断点（base / sm / lg）

5. 交互模式
   - URL 写过滤（rules + alerts）
   - 整行点击 + 单元格 stopPropagation
   - 提交后跳下一条 / 跳详情

6. Do / Don't
   - 跟 CLAUDE.md "Frontend" 红线对齐：不内联 fetch、不手写 style、
     双主题、不用 Tailwind 等
```

你拿到草稿、标注哪些保留 / 改 / 删。**这一阶段不需要设计师参与**。

### 阶段 2 — 跟 Figma 对账（~60 分钟，协作）

你把已有的 Figma 高保真页面的 **URL 或截图** 给我。我做的事：

- 把 Figma 跟阶段 1 草稿做 **diff**，产出 **DESIGN.md v1**，并显式标注三类：
- **Figma 独有**：Figma 上有、代码里没有的 token / 组件 → 标"需要加进 `theme.ts` / 新增原语"
- **代码独有**：代码里有、Figma 从没体现过的 → 标"历史包袱，留还是弃由你定"
- **每条 token 标来源**：颜色 / 间距 / 组件配方都要带 _"来自 `evaluation.tsx`"_ / _"来自 Figma 'Dashboard v2'"_ / _"团队约定"_ 这种 tag，让未来读者知道哪条值不值得信。

### 阶段 3 — 试金石：AI 仅凭 PRD 实现一个新页面（~2–3 小时）

这是**唯一能验证 `DESIGN.md` 真实可用性**的方法。

1. 你挑一个还没做的功能、scope 轻而又有代表性（通知列表 / 导出历史 / 一个小 dashboard tile，都行）。
2. 你写一段 PRD 风格的描述，5–10 行就够。
3. AI **只读 PRD + `DESIGN.md` v1**，不看 Figma、不问设计细节。
4. AI 实现页面，跑 build、type-check、起 dev。
5. 你打开浏览器，给 AI 哪里"对得上系统"、哪里"自由发挥了"打分。

试点严重失败 → `DESIGN.md` v1 还没准备好。如果做到 ~80% 对，就证明文档可用、进阶段 4。

### 阶段 4 — 根据试点结果迭代（每轮 ~30 分钟）

试点暴露的每个 gap，对应填补：

- **没覆盖** → 补章节
- **覆盖了但 AI 没遵守** → 重新表述、提到"必须"、加代码示例
- **覆盖错了** → 改

通常迭代两到三轮，DESIGN.md 就能达到"~80% 内部新页面不再需要设计师参与每屏"的水平。

---

## 4. 启动需要团队回答的两件事

只要两个答案：

1. **试点页选什么？**
   优先选：功能简单、视觉上代表常见原型（列表、详情、或简单表单）。**不要选** `/playground`——那是项目最复杂的页面（SSE + LiveKit + Mermaid），变量太多会污染实验。

2. **当前 Figma 上覆盖了哪些页面？**
   先给名字列表就行，URL 阶段 2 再要。先列名字是为了估阶段 2 工作量。

够了。这两个回了我立刻开始阶段 1。

---

## 5. 不可妥协的维护规则

没这条规矩，`DESIGN.md` 三个月就烂、整件事白做。

> **任何 PR 改了 `web/theme.ts`、新增了 `web/components/` 下的组件、或在某个页面里发明了新的 visual pattern——同一个 PR 必须更新 `web/DESIGN.md`。**

这条进 `CLAUDE.md`（或 `WORKFLOW.md` §"Frontend"），跟"不内联 fetch"、"不手写 style"放一起当硬规矩。pre-commit hook 可以 grep `theme.ts` / `components/` 改动并对应警告 `DESIGN.md` 没动。

---

## 6. 已知烂尾方式

| 烂尾方式                               | 对策                                                                                   |
| -------------------------------------- | -------------------------------------------------------------------------------------- |
| AI 生成的页面规则全过、却毫无灵魂      | 让设计师只 review **新视觉概念**；CRUD 类页面让 AI 独立做。别指望 `DESIGN.md` 做艺术。 |
| `DESIGN.md` 写到 AI 一次塞不进 context | 上限 ~600 行。超了就拆 `DESIGN.md`（核心规约）+ `DESIGN_examples/`（扩展示例片段）。   |
| Mantine 大版本升级把一半 recipe 打废   | DESIGN.md 更新作为升级 PR 的一部分；DESIGN.md 头部 pin 住 Mantine 版本。               |
| 两个人并行改 DESIGN.md、互相矛盾       | 每季度指定一个唯一 owner，分歧由 owner 拍板。                                          |
| Figma 改了、DESIGN.md 没动             | 阶段 2 对账每季度重做一次，不是一次性事件。                                            |

---

## 7. 一段话发团队群

> 我们打算写 `web/DESIGN.md`——把现有页面的模式抽出来 + 跟 Figma 对账。阶段 1（AI 反推代码、产草稿）自动完成。阶段 2（跟 Figma diff）需要你给 URL。阶段 3 是真试点：AI 只看 PRD + `DESIGN.md` 实现一个新页面，我们打分。两到三轮迭代之后，~80% 新内部页面不再需要每屏过设计师。让它不烂的规矩：**任何动 theme / components 的 PR 必须同 commit 更新 `DESIGN.md`**。诚实边界：它能强制一致性、不能发明新模式；适合内部工具、对外 surface 慎用。

---

## 8. 等你说

回我：

- 试点页选哪个
- 当前 Figma 覆盖的页面列表

我立刻开干阶段 1，一小时内给你 `DESIGN.md` 草稿。
