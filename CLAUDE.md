# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概述

**KnowCompile** — Electron 桌面应用，AI 驱动的资料编译器，将 PDF/Markdown/文本编译为结构化 Wiki。

**核心理念**：一次编译，永久复用（Compile once, reuse forever）。知识库随使用越来越聪明。

**技术栈**：Electron + React 19 + TypeScript + Vite + Tailwind CSS + SQLite (better-sqlite3) + LanceDB + bge-m3 (ONNX)

**当前版本**：v0.4.0

### 版本历史

| 版本 | 状态 | 内容 |
|------|:---:|------|
| v0.1.0 | ✅ | 流式问答 + 多轮对话 + 反馈 + 行内引用 + 混合检索 + 查询改写 + thinking 展示 + 查询建议 + 内容审查 |
| v0.2.0 | ✅ | 知识缺口检测 + 智能归档建议 + 知识生长面板 + 反馈驱动检索 |
| v0.2.1 | ✅ | 统一日志 + Session ID + 成本追踪 + 错误分类 + QA 分析面板 + Markdown 日报 |
| v0.2.2 | ✅ | 渲染层测试基础设施 + 45 个新测试 + IPC mock 工厂 |
| v0.2.3 | ✅ | 资料摄入全面改造 — PDF 支持 + 文本粘贴 + URL 摄入 + 批量编译 + 文件校验 |
| v0.3.0 | ✅ | 编译质量系统性提升 — few-shot 示例 + 验证器修复 + 图片资产 + 审查模型独立配置 |
| v0.4.0 | ✅ | LLM 配置模块重构 — 多供应商管理、场景化配置、用户完全自定义 |

---

## 常用命令

```bash
# 开发
npm run dev                # Vite + Electron 热重载开发（端口 5199）
npm run build              # 生产构建
npm run pack               # 打包为目录（调试用）
npm run dist               # 打包为安装程序

# 测试
npm test                   # 全量测试（后端 + 渲染层，约 5-8 分钟）
npx vitest run src/        # 仅渲染层测试（jsdom，约 30 秒）
npx vitest run tests/      # 仅后端测试（node 环境）

# 跳过 LLM 集成测试（快速单元测试）
npx vitest run --exclude='tests/llm-service*' --exclude='tests/compile-pipeline*' --exclude='tests/qa-pipeline*' --exclude='tests/compile-service*'

# 运行单个测试文件
npx vitest run tests/qa-pipeline.test.ts --test-timeout=300000

# 编译提示词质量评审
npx tsx tests/compile-prompt-review.ts <kbPath> [rawFile1 rawFile2 ...]
```

---

## 架构

### 双进程模型

```
electron/           # 主进程（Node.js + 原生模块）
  main.ts           # 入口，窗口管理
  preload.ts        # contextBridge IPC 白名单
  ipc-handlers.ts   # 所有 IPC 处理器注册（~1200 行，应用的调度中心）
  llm-service.ts    # LLM 调用（chat, chatStream, compileNewPages）
  qa-service.ts     # 问答管道（semanticQA, semanticQAStream, buildContext）
  compile-service.ts # 编译管道（incrementalCompile, reviewContent）
  embedding-service.ts # bge-m3 嵌入（ONNX 工作线程）
  vector-db.ts      # LanceDB 封装
  index-db.ts       # SQLite 封装（better-sqlite3）

src/                # 渲染进程（React + Tailwind）
  App.tsx           # 根组件，视图路由
  views/            # 7 个主视图：QAView, IngestView, WikiView, SettingsView, GraphView, SystemView, LogViewer
  components/       # UI 组件
  hooks/useIPC.ts   # IPC 类型化封装
```

### IPC 通信

所有主进程 ↔ 渲染进程通信通过 `preload.ts` 白名单控制。新增 IPC 通道必须：
1. 在 `preload.ts` 的 `ALLOWED_CHANNELS` 中注册
2. 在 `src/test-utils/mock-ipc.ts` 中添加 mock
3. 在 `src/hooks/useIPC.ts` 中添加类型化方法

**流式问答通道**：
```
qa:ask-stream (invoke) → 启动流式问答
qa:token      (on)     → 每个 token 推送
qa:token-end  (on)     → 流完成
```

### 数据架构

```
你的知识库/
├── raw/                    # 原始资料（LLM 编译的原料）
├── wiki/                   # LLM 编译的知识页面（Markdown，扁平 + 双向链接）
├── schema/                 # AI 行为规则（人类可编辑，控制编译和文风）
├── .index/                 # 索引层（可随时删除重建）
│   ├── pages.db            # SQLite 元数据
│   └── vectors.lancedb/    # LanceDB 向量索引
└── .ai-notes/              # 应用元数据（对话、日志、分析）
```

**关键约束**：raw/、wiki/、schema/ 是唯一真相来源。所有索引可从这三个目录完全重建。

### 核心管道

1. **编译管道**：raw/ → 分块 → bge-m3 向量化 → LanceDB 语义搜索 → LLM 生成 CompilePlan → LLM 生成页面 → 内容审查 → 写入 wiki/
2. **问答管道**：问题 → bge-m3 嵌入 → 混合检索（向量 + 关键词）→ RRF 融合 → LLM 流式生成 → 行内引用
3. **索引重建**：从 wiki/ + raw/ 完全重建 SQLite + LanceDB（确定性操作）

---

## 测试架构

### 两层测试环境

| 层 | 位置 | 环境 | 需要 LLM？ | 需要 embedding？ |
|---|---|---|:---:|:---:|
| 后端测试 | `tests/*.test.ts` | node | 部分 | 部分 |
| 渲染层测试 | `src/*.test.{ts,tsx}` | jsdom | 否 | 否 |

### 渲染层测试模式

组件测试**不依赖 Electron**，通过 mock IPC 工厂隔离：

```typescript
// src/test-utils/render.tsx - 组件测试入口
import { render } from '@testing-library/react'
import { createMockIPC } from './mock-ipc'

// 自动 stub window.electronAPI
;(window as any).electronAPI = createMockIPC()

// 测试组件
render(<MyComponent />)
```

`createMockIPC(overrides?)` 返回所有 IPC 方法的 vi.fn() mock，可通过 overrides 参数定制返回值。

### LLM API 配置

测试读取 `%APPDATA%/knowcompile/settings.json`，也可用环境变量覆盖：

```bash
export KNOWCOMPILE_API_KEY="sk-..."
export KNOWCOMPILE_PROVIDER="openai"
export KNOWCOMPILE_BASE_URL="https://..."
export KNOWCOMPILE_MODEL="gpt-4o"
```

---

## 关键模式

1. **IPC 白名单**：所有 IPC 通道必须在 `preload.ts` 注册，否则渲染进程调用会被阻止
2. **测试隔离**：组件测试通过 `createMockIPC()` 完全隔离，不依赖真实 Electron 环境
3. **增量编译**：编译管道基于 SHA-256 哈希检测变更，只处理新增/修改的 raw 文件
4. **内容审查**：编译和问答都支持独立的审查模型（`review_llm` 配置）
5. **向量 + 关键词混合检索**：问答管道使用 RRF 融合 LanceDB 向量搜索和 FlexSearch 关键词搜索

---

## gstack 技能

Use the /browse skill from gstack for all web browsing. Never use mcp__claude-in-chrome__* tools.

**技能路由规则**：
- **默认：superpowers**。实现任务（调试、TDD、代码审查、头脑风暴、执行计划等）使用 superpowers 技能
- **gstack：仅名称调用**。gstack 技能不是斜杠命令，仅当用户明确说出技能名称时调用（如"用 plan-ceo-review 评审方案"）

可用 gstack 技能：office-hours, plan-ceo-review, plan-eng-review, plan-design-review, plan-devex-review, autoplan, investigate, qa, qa-only, review (gstack), design-review, devex-review, design-consultation, ship, land-and-deploy, canary, cso, context-save, context-restore, browse, retro, learn
