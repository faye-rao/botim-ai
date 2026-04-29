# AI 辅助交付方法论

> 受众：第一次在 botim-ai 仓库用 Claude Code 协作的同事。
> 来源：2026-04-28 端到端交付 GRAS（Guardrail Review & Analysis System）的 spec → PRD → 代码全过程。
> 目的：让下一个功能能照搬这套循环、不必重新踩坑。

---

## TL;DR — 一图看完整循环

```
   外部 spec（.docx / 截图 / 草稿）
            │
            ▼
   [阶段 1] 把 spec 适配成自家 PRD       ── docs/PRD_<X>_zh.md
            │
            ▼
   [阶段 2] 显式拆任务                   ── TaskCreate
            │
            ▼
   [阶段 3] 边构建边验证                 ── 代码 + tsc + TestClient
            │
            ▼
   [阶段 4] 手测清单交接                 ── docs/<X>_测试清单.md
            │
            ▼
   [阶段 5] 把经验沉淀为持久记忆          ── MEMORY 索引 + 各专题文件
```

让这套流程跑得起来的四条铁律：**先读再写 / 适配自家风格 / 用真实检查验收 / 不擅自变更**。

---

## 阶段 1 — 把外部 spec 适配成自家 PRD

外部 spec（厂商文档、别项目搬来的、AI 生成的草稿）通常是**别人的栈和约定**。**不要照抄，要适配**。

**操作流程**：

1. 把 spec 内容提取出来（GRAS 这次是把 `.docx` 当 zip 解开、解析 `document.xml` 拿到段落和标题）。
2. **写一行 PRD 之前**，先把仓库实际现状摸清楚：
   - 前端栈（`web/package.json`、`web/theme.ts`、现有页面的写法）
   - 后端栈（`api/pyproject.toml`、`api/routes/` 下路由文件的形态）
   - 布局 / 导航骨架（`web/components/Layout/`）
   - `CLAUDE.md` 和 `WORKFLOW.md` 里的硬规矩
3. 用自家风格写 PRD，**显式列出和原 spec 的偏离点**和原因。

**GRAS 这次的偏离点举例**：

| Spec 写的                      | 我们改成的                                         | 原因                                                                   |
| ------------------------------ | -------------------------------------------------- | ---------------------------------------------------------------------- |
| Vite + React Router + Tailwind | Next.js 15 pages router + Mantine 9                | 跟 `web/` 现状一致                                                     |
| TanStack Query                 | 直接 fetch，统一走 `web/lib/gras.ts`               | 跟 `web/lib/langfuse.ts` 风格一致                                      |
| SQLite + 单文件 `app.py`       | 可选 Postgres + in-memory 回落，模块化 `api/gras/` | 跟 LangGraph checkpointer 模式一致；遵守 CLAUDE.md "Postgres 可选"红线 |
| 端口 8000 / 5173               | 5000 / 3001                                        | 跟 botim-ai 既有约定一致                                               |

PRD 写完要双向可追溯——章节标题对得上 spec，"项目陷阱"附录对得上 `CLAUDE.md` 红线。

**交付物**：`docs/PRD_<功能>_zh.md`。是活文档，scope 改了就更新。

---

## 阶段 2 — 写代码前先把任务拆显式

动文件之前先列 work package。我们用 Claude Code 的 `TaskCreate`，但写一个 `docs/TODO.md` 也行。

GRAS 这次拆了 8 条：

1. 后端模块（`api/gras/`）
2. 后端路由（`api/routes/gras.py`）
3. Web 客户端 + Next.js 代理（`web/lib/gras.ts`、`web/pages/api/gras/[...path].ts`）
4. `/rules` 两个页面
5. `/alerts` 列表
6. `/alerts/[alertId]` 评审主页面（核心）
7. Layout / 导航整合
8. 验证（tsc + lint + 端点烟雾）

按顺序勾掉，**每条收尾都强制做一次验证**才进下一条。

**这一步的意义**：避免"差不多了，再几个文件就行"的陷阱。Task 6 占了全部工作量的 60%，没显式 checkpoint 的话就会冲过那个口子、在半坏的状态下开始 Task 7。

---

## 阶段 3 — 边构建边验证（每条任务有验收门）

每条任务收尾时**有具体可执行的验收检查**——不是"build 过了"。

**后端验收**：FastAPI `TestClient` 端到端轮询。

```python
from fastapi.testclient import TestClient
# 打每个端点，断言 happy path / 404 / 409 / 422 全部正确
```

GRAS 这次靠它抓到一个 Pydantic Literal 校验问题（实际返回 422、不是预期的 400）——在 UI 还没建起来的时候就发现，比 demo 时崩好。

**前端验收**：`npx tsc --noEmit` + `npx next build`。`next build` 这步**不能省**——光跑 `tsc` 抓不到 Mantine 9 强类型组件的若干问题（比如 `Grid gutter` prop 在 v9 不存在、React 19 后 `RefObject<HTMLDivElement | null>` ≠ `<HTMLDivElement>` 等）。

**集成验收**：起 uvicorn + `npm run dev`，curl 把代理链路打通（端口 3001 上的 `/api/<功能>/...` 转到端口 5000 的 API）。**两边各自通**不等于**串起来通**。

**避开的反模式**：build 过了就上线。build 过了只是给你"开始验证"的许可证、不是验证的替代品。（CLAUDE.md 原文："Build success ≠ runtime success"。）

---

## 阶段 4 — 交付一份可勾选的手测清单，而不是"信我"

把功能交出去之前，写一份一步一步的手动测试计划。

GRAS 这次写到 `docs/GRAS_测试清单.md`——12 节带勾选框，按这种结构组织：

- 启动烟雾
- API curl（10 个用例，覆盖 200 / 404 / 409 / 422）
- 每个页面逐项过
- URL 状态 / 刷新韧性
- 主题 + 断点
- 跟既有功能共存（不要把 Playground 弄坏）
- 反向破坏（关后端、查不存在的实体）
- 重置 / 重 seed
- 与 PRD §9 验收清单的映射
- 一个 5 分钟"演示"小剧本

**承认自动跑得了什么、跑不了什么**。被问到"你跑这份清单要多久"时，正确答案是："我自己能跑 ~30%（curl 类 API 检查），剩下视觉部分需要人在浏览器前点。" 嘴上"我都跑"、实际半数要人眼——这是骗人。

---

## 阶段 5 — 把经验沉淀为持久记忆

杠杆最大的习惯：**把不显然的上下文持久化下来**，下个 session（或下个人）不必重新发现。

两层：

- **项目内文档**（`docs/`）——给团队任何人都该看到的：PRD、测试清单、postmortem。
- **Claude 记忆**（这套环境里在 `~/.claude/projects/<repo>/memory/`）——给跨 session 的指针：runbook 在哪、有哪些已知运维怪癖、用户偏好长什么样。

记忆要短、用 `MEMORY.md` 当索引、按类型打标签（`reference` / `project` / `feedback` / `user`）。**别写叙事**——写指针和规则。

---

## 横切原则

| 原则                 | 落地是什么意思                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Push gate**        | 用户没说字面那个 "push" 就**永远不要** `git push`。"ship it" / "go" **都不算授权 push**。                             |
| **Commit gate**      | 别擅自 commit。被要求 mid-scope 提交时，问清楚是 bundle WIP 还是等。                                                  |
| **Scope 纪律**       | 一个 commit = 一个完整逻辑 scope。**不要** `git add -A`（会把 `.env`、`__pycache__`、`.claude/` 漏出去）。            |
| **先读再写**         | 写之前读 `CLAUDE.md`、`WORKFLOW.md`、PRD、和周围代码。两次失败说明前提错了，不是该试第三次。                          |
| **主动暴露注意事项** | 功能带着已知缺陷上线，就在交付报告里大声讲——不是放脚注里。                                                            |
| **用真实检查验收**   | Build 过 ≠ 功能能跑。端到端调用、真实页面、真实数据——每条任务的退出关卡都是一个**用了**这段代码的检查、不是只编译过。 |

---

## 我们这次明确避开的反模式

- ❌ 用 build 过了当作跳过手测清单的理由。Build 不抓点击流程、滚动行为、徽章颜色、主题回退。
- ❌ 因为"函数已经存在"就把任务勾掉，而不是因为它**被端到端跑过**。
- ❌ PRD 照抄外部 spec、不适配自家栈——产物文档纸面正确、跟现实永远对不上。
- ❌ PRD 写完直接动代码、不显式拆 task list——很容易把"差不多了"和"真的好了"之间的关卡给丢了。

---

## GRAS 这次产出的全部制品（可作下次模板）

| 文件                                                      | 阶段 | 用途                                             |
| --------------------------------------------------------- | ---- | ------------------------------------------------ |
| `docs/PRD_GRAS_zh.md`                                     | 1    | 适配 spec 后的自家 PRD                           |
| `docs/PRD_guardrail_v3_zh.md`                             | 1    | 上游 guardrail 规则的姐妹 PRD（GRAS PRD 引用它） |
| `api/gras/`、`api/routes/gras.py`                         | 3    | 后端模块 + 路由                                  |
| `web/lib/gras.ts`、`web/pages/api/gras/[...path].ts`      | 3    | Web 客户端 + 代理                                |
| `web/pages/{rules,alerts}/*.tsx`、`web/components/gras/*` | 3    | 前端页面 + 共用组件                              |
| `web/components/Layout/{Navbar.tsx,nav-items.ts}`         | 3    | Layout 整合                                      |
| `docs/GRAS_测试清单.md`                                   | 4    | 手测清单                                         |
| `~/.claude/projects/<repo>/memory/*.md`                   | 5    | 跨 session 记忆                                  |

---

## 什么任务该走这套循环

- 来自外部 spec 的新功能 → 阶段 1 → 5 全走
- bug 修复 → 跳过阶段 1、4；阶段 3 必须包含一个回归测试
- 重构 → 跳过阶段 1；阶段 3 必须显式做"行为不变"验证
- 纯文档变更 → 只走阶段 1 和 5

---

## 一段话发团队群

> 把外部 spec 当输入，不是当蓝图——先适配到现有栈再说。
> 用 task 拆。每条 task 用真实检查验收，不是 build 过就行。
> 没明确许可不要 push、不要 commit。
> 已知缺陷主动暴露，哪怕显得报告"不漂亮"。
> 交一份手测清单出去；别因为 build 过了就嚷嚷"完成了"。
