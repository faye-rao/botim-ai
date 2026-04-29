---
name: botim-style
description: Botim AI AOP 项目的设计规范 skill。生成新页面或组件时，必须严格遵循本规范中的颜色、字体、布局和组件用法。当用户要求生成、新建或补充 Botim AI AOP 的任意页面/组件时触发。
---

# Botim AI AOP — 设计规范

本规范提取自 Botim AI AOP 的 Figma 设计稿，基于 **Arco Design** 组件库定制。生成任何页面时必须完整遵循。

---

## 技术栈（botim-ai/web 项目）

- **框架**: Next.js + TypeScript
- **组件库**: Mantine 9（已安装）— 按 Botim 设计 token 覆盖颜色/样式
- **字体**: Inter（已通过 next/font 引入）
- **注意**: 本项目 **不** 安装 Arco Design；所有 Arco 设计 token 均通过 Mantine `style` 内联 prop 落地

---

## 设计 Token（硬编码 hex 值）

```ts
// Text
const T1 = "#1d2129"; // 主文字
const T2 = "#4e5969"; // 次级文字
const T3 = "#86909c"; // 三级/占位符
const T4 = "#c9cdd4"; // 禁用/非激活

// Border
const B1 = "#e5e6eb"; // 常规边框（输入框、outline 按钮）

// Brand
const BRAND = "#011ee6"; // arcoblue-6 主品牌色
const BRAND_L = "#ced4ff"; // arcoblue-1 浅背景

// Semantic
const GREEN_1 = "#eafaee";
const GREEN_6 = "#30d158";
const RED_1 = "#ffecec";
const RED_6 = "#ff4245";
const ORANGE_1 = "#fff4ea";
const ORANGE_6 = "#ff9230";
const BLUE_1 = "#e6f4ff";
const BLUE_6 = "#0091ff";
const INDIGO_1 = "#f0f2ff";
const INDIGO_6 = "#6d7cff";
const GOLD_1 = "#fffce8";
const GOLD_6 = "#f7ba1e";

// Button
const BTN_BLACK = "#1c1c1c"; // Filled 主操作按钮背景
const FILL_2 = "#f2f3f5"; // Gray 次要按钮背景
```

---

## 圆角

```ts
const R_SM = 4; // Tag、菜单项
const R_MD = 8; // 按钮、输入框、卡片
const R_LG = 16; // 整体白卡（Layout 已处理）
```

---

## 整体布局（已由 Layout.tsx 实现，页面无需重复）

`web/components/Layout/Layout.tsx` 已实现：

- 深色背景（background image `background.png`）
- 左侧透明 Navbar 260px
- 右侧白色圆角卡片（`borderRadius: 16, border: 1px solid #E5E6EB`）
- 卡片内 padding `p="md"` (16px)

**页面只需输出内容，不要重写 Layout。**

---

## 页面结构模板

```tsx
import { Stack, Text, Card } from "@mantine/core";

export default function MyPage() {
  return (
    <Stack gap={20}>
      {/* 1. 面包屑 */}
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <Text style={{ fontSize: 14, color: "#4e5969" }}>Section</Text>
        <Text style={{ fontSize: 14, color: "#c9cdd4" }}>/</Text>
        <Text style={{ fontSize: 14, fontWeight: 500, color: "#1d2129" }}>
          Page
        </Text>
      </div>

      {/* 2. 页面标题行 */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
        }}
      >
        <div>
          <Text
            style={{
              fontSize: 20,
              fontWeight: 600,
              color: "#1d2129",
              marginBottom: 2,
              lineHeight: "28px",
            }}
          >
            Page Title
          </Text>
          <Text style={{ fontSize: 14, color: "#86909c" }}>Description</Text>
        </div>
        {/* 右侧操作 / 计数 */}
      </div>

      {/* 3. 筛选 + 表格 Card */}
      <Card style={{ border: "1px solid #e5e6eb", borderRadius: 8 }} p={0}>
        {/* 筛选工具栏 */}
        <div
          style={{
            padding: "14px 20px",
            borderBottom: "1px solid #f2f3f5",
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            alignItems: "center",
          }}
        >
          {/* 筛选控件 */}
        </div>
        {/* 表格内容 */}
        <div>{/* Table */}</div>
        {/* 分页 */}
        <div
          style={{
            padding: "12px 20px",
            borderTop: "1px solid #f2f3f5",
            display: "flex",
            justifyContent: "flex-end",
            alignItems: "center",
            gap: 8,
          }}
        >
          {/* Pagination */}
        </div>
      </Card>
    </Stack>
  );
}
```

---

## 组件规范

### Tag / Badge（自定义，不用 Mantine Badge 颜色系统）

```tsx
function BotimTag({
  bg,
  color,
  children,
}: {
  bg: string;
  color: string;
  children: React.ReactNode;
}) {
  return (
    <span
      style={{
        background: bg,
        color,
        borderRadius: 4,
        padding: "2px 8px",
        fontSize: 12,
        fontWeight: 500,
        lineHeight: "20px",
        display: "inline-block",
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </span>
  );
}

// 成功  <BotimTag bg="#eafaee" color="#30d158">Passed</BotimTag>
// 错误  <BotimTag bg="#ffecec" color="#ff4245">Blocked</BotimTag>
// 警告  <BotimTag bg="#fff4ea" color="#ff9230">Warning</BotimTag>
// 品牌  <BotimTag bg="#ced4ff" color="#011ee6">Info</BotimTag>
// 灰色  <BotimTag bg="#f2f3f5" color="#86909c">Pending</BotimTag>
```

### Card

```tsx
// 标准卡片
<Card style={{ border: "1px solid #e5e6eb", borderRadius: 8 }} p={0}>
  <div style={{ padding: "16px 20px", borderBottom: "1px solid #f2f3f5" }}>
    <Text style={{ fontSize: 14, fontWeight: 600, color: "#1d2129" }}>
      Title
    </Text>
  </div>
  <div style={{ padding: 20 }}>{/* content */}</div>
</Card>
```

### Button

```tsx
// 主操作（黑色 Filled）
<Button style={{ background: '#1c1c1c', color: '#ffffff', border: 'none' }}>Save</Button>

// 次要操作（Gray）
<Button variant="default" style={{ background: '#f2f3f5', border: 'none', color: '#1d2129' }}>Reset</Button>

// 描边（Outline）
<Button variant="outline" style={{ borderColor: '#e5e6eb', color: '#1d2129' }}>Export</Button>

// 文字按钮
<Button variant="transparent" c="#86909c">Clear filters</Button>

// Danger
<Button style={{ background: '#ff4245', color: '#ffffff', border: 'none' }}>Delete</Button>
```

### Table

```tsx
<Table highlightOnHover>
  <Table.Thead style={{ background: "#f7f8fa" }}>
    <Table.Tr>
      <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>
        Column
      </Table.Th>
    </Table.Tr>
  </Table.Thead>
  <Table.Tbody>
    <Table.Tr>
      <Table.Td>
        <Text style={{ fontSize: 12, color: "#1d2129" }}>value</Text>
      </Table.Td>
    </Table.Tr>
  </Table.Tbody>
</Table>
// 注意：不使用 striped，不使用 Mantine 默认颜色
```

### ID / monospace 字段

```tsx
<Text style={{ fontSize: 12, color: "#011ee6", fontFamily: "monospace" }}>
  sess_abc123
</Text>
```

### 详情页右侧 metadata 行

```tsx
<div style={{ marginBottom: 10 }}>
  <Text
    style={{
      fontSize: 11,
      color: "#86909c",
      display: "block",
      marginBottom: 2,
    }}
  >
    Label
  </Text>
  <Text style={{ fontSize: 13, color: "#1d2129" }}>Value</Text>
</div>
```

### 对话气泡（Session Replay）

```tsx
// 用户消息
backgroundColor: '#ced4ff',  // arcoblue-1
border: '1px solid #f2f3f5',
borderRadius: '12px 4px 12px 12px',
color: '#00168c',  // arcoblue-8

// 触发消息（trigger）
backgroundColor: '#ffecec',  // red-1
borderLeft: '4px solid #ff4245',  // red-6
borderRadius: '4px 12px 12px 12px',

// 助手消息
backgroundColor: '#ffffff',
border: '1px solid #f2f3f5',
borderRadius: '4px 12px 12px 12px',
color: '#1d2129',
```

---

## 字号梯度

`10 / 11 / 12 / 13 / 14 / 16 / 20 / 24 / 26`（不用 15/17/22 等中间值）

## 间距系统

| 用途                    | px          |
| ----------------------- | ----------- |
| Tag/Icon 与文字 gap     | 4 / 6 / 8   |
| 表单字段间距            | 10 / 12     |
| 卡片内 section          | 14 / 16     |
| 卡片之间 / 标题下方     | 16 / 20     |
| Card 内 padding（标准） | `16px 20px` |
| Card 内 padding（紧凑） | `10px 14px` |

---

## 已有页面清单（botim-ai/web）

| 页面        | 路径                             | 适合参考                                |
| ----------- | -------------------------------- | --------------------------------------- |
| Alerts 列表 | `web/pages/alerts/index.tsx`     | 列表页（筛选 + 表格 + 分页）            |
| Alert 详情  | `web/pages/alerts/[alertId].tsx` | 详情页（双栏 + 对话气泡 + Review 表单） |
| Rules 列表  | `web/pages/rules/index.tsx`      | 列表页（筛选 + 表格 + 分页）            |
| Rule 详情   | `web/pages/rules/[ruleId].tsx`   | 详情页（metadata 卡 + 关联数据表格）    |

**共享 Badge 组件**：`web/components/gras/Badges.tsx`（使用 BotimTag，不用 Mantine Badge 颜色）

---

## 注意事项

1. **不安装 Arco Design**，Mantine 是唯一 UI 库
2. **不使用 `<Table striped>`**，表头用 `background: '#f7f8fa'`
3. **不使用 `withBorder`**，Card 边框用 `style={{ border: '1px solid #f2f3f5' }}`
4. **不手写侧边栏或 Layout**，页面直接返回内容 Stack
5. **不用 Mantine Badge `color="..."` 默认色**，Tag/Badge 全部用 BotimTag 或自定义 style
6. **状态颜色映射建议建 XXX_STYLE Record**，避免三元嵌套
