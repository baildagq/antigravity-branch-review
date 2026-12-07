# Branch Review for Antigravity

[English](./README.md) | **简体中文**

面向 **Google Antigravity** 的交互式 **MCP App** 侧边栏插件：直接在对话右侧对比任意 Git 分支、历史 Commit 或独立 Worktree 的变更，并支持行级/多行 Inline Comment 一键同步回当前对话。

## 效果预览

### 分支 Diff、目录树与行级 Comment 一键同步回对话
![分支 Diff、目录树与行级评论同步](./docs/screenshots/branch-diff-comment.png)

### 当前分支历史 Commit 逐个查看与未提交改动独立视角
![可搜索的分支历史 Commit 列表](./docs/screenshots/commit-history.png)

### Markdown 富文本预览 Diff + KaTeX 与段落悬浮操作
![Markdown 富文本预览 Diff 与悬浮评论按钮](./docs/screenshots/markdown-preview-diff.png)

## 为什么需要 Branch Review？

Antigravity 内置的 Review 面板主要面向当前 Project 主目录的未提交改动或自动推断的默认分支。当你需要以下能力时，**Branch Review** 可以直接补齐闭环：

- **对比任意两个分支、Tag 或 Commit SHA**（例如 `feature/foo` 对比 `release/v2`，而不受限于 `origin/main`）。
- **跨多个 Git Worktree 审阅改动**（包括建在主仓目录之外的独立 worktree）。
- **像 GitHub PR / Codex 一样逐个查看历史 Commit、独立审阅未提交改动、富文本预览 Markdown Diff**，并把行级评论一键送回当前 Antigravity 对话让 Agent 修改。

## 核心特性

- **Project 与 Worktree 自动发现**：通过 MCP `roots/list` 读取当前 Project 目录并自动展开其 `git worktree list`，也支持点击 `+` 手动添加任意本地仓库或 worktree 路径。
- **多视角 Diff 切换**：
  - **未提交改动（对比 HEAD）**：独立查看 **Uncommitted**（全部未提交）、**Unstaged**（未暂存）、**Staged**（已暂存），并带实时文件计数。
  - **按历史 Commit 逐个查看（`Committed`）**：浏览并搜索当前 feature 分支相对 `base` 的全部提交，单提交独立看 diff，并支持 **`‹ 更早` / `更新 ›`** 快捷翻页。
  - **分支整体对比**：支持 **PR Diff**（`base...head`，等同 GitHub PR 视图）、**Direct Diff**（`base..head`）与 **Branch + Working**（`base → working`）。
- **可搜索分支 / Ref 选择器**：支持按 Local / Remote / Tags 筛选，或直接输入任意 Commit SHA 回车对比。
- **目录树 / 平铺列表双视图与可拖拽侧栏**：支持类似 VS Code / GitHub PR 的单链目录自动合并、文件夹折叠/全展开、文件名筛选、`M/A/D/R/U` 状态标、增删统计、评论计数、持久化 **Viewed** 已读勾选，以及可拖拽调节并记忆宽度的侧边栏分隔轴。
- **强大的代码与 Markdown 审阅体验**：
  - **Unified / Split**（并排）双视图、行内词级高亮与轻量语法高亮
  - 可自定义并持久化的默认 **上下文行数**（`3`、`10`、`20`、`50`、`Full file` 或自定义行数），叠加单文件一键 **全部展开 / 恢复折叠** 按钮
  - Hunk 间展开隐藏行（`+20` / `Expand all`），展开完毕自动无缝合并相邻代码块
  - **文件内与跨全部变更文件搜索**：`Cmd/Ctrl + F` 页内实时高亮跳转，`Cmd/Ctrl + Shift + F` 检索全部分支变更并点击直达目标行
  - **Markdown 富文本预览 Diff + KaTeX 数学公式 + Mermaid 图表**：查看 `.md` / `.mdx` 时可一键切换 `<> 源码` / `📄 预览`，支持三色段落筛选条（段落新增 / 删除 / 修改）、Mermaid 流程图/时序图渲染与修改前后图表对比、中英文词级行内高亮、修改段落原地切换「修改前 / Diff」，以及在预览段落上直接打评论（精确映射回源码行号）
  - 忽略空白变更（`-w`）、**自动同步（Auto-Sync）**（毫秒级指纹检测与切回窗口即时静默刷新，不丢失滚动位置且编辑评论时自动暂停），以及 `↗ Open` 一键在 Antigravity 侧边栏打开原文件
- **原生同步回当前对话**：
  - 点击行号或 `+` 写评论，**`Shift + 点击`** 另一行号即可框选多行范围
  - **Attach to Chat**（`updateModelContext`）：将所有未发送评论作为上下文胶囊挂在当前对话输入框上方
  - **Send to Agent**（`sendMessage`）：直接把结构化反馈（仓库路径、对比范围、文件路径、行号、代码片段与评论内容）发进当前对话
  - **Copy**：一键复制 Markdown 格式评论到剪贴板
- **主题与语言自适应**：自动适配 Antigravity 深色 / 浅色主题与界面语言（中文 / English）。

## 环境要求

- 本机已安装 **Git** 且位于 `PATH` 中
- **Google Antigravity App**（`v2.34.0+` 支持交互式 MCP App 侧边栏 UI；Antigravity CLI 亦可作为纯文本 MCP 工具调用）

## 安装方式

本仓库已提交自包含编译产物（`dist/server.mjs` 与 `dist/app.html`），**无需执行 `npm install` 或手动构建**即可直接使用。

### 方式一：直接克隆到 Antigravity 插件目录（无需重启）

```bash
git clone https://github.com/baildagq/antigravity-branch-review ~/.gemini/config/plugins/branch-review
```

Antigravity 会自动发现并加载插件。在任意对话右侧面板点击 **`+` → Branch Review** 打开（或直接让对话里的 Agent 执行“打开 Branch Review”）。

### 方式二：通过 Antigravity CLI 安装

```bash
git clone https://github.com/baildagq/antigravity-branch-review
agy plugin install ./antigravity-branch-review
```

## 隐私与安全

- **100% 本地运行**：以本地 `stdio` MCP Server 运行在你的机器上，代码、Diff 与评论不会上传到任何外部服务器。
- **零外部资源请求**：所有前端代码及 KaTeX `.woff2` 字体均已内联打包进 `dist/app.html`，完全遵守 Antigravity 默认最严 `default-src 'none'` CSP 策略。
- **安全的 Git 调用**：所有 Git 命令均通过 `execFile` 参数数组执行，无任何 Shell 拼接注入风险。
- **隔离持久化**：偏好设置、已读状态与评论仅保存在 Antigravity 分配的 `${PLUGIN_DATA}` 本地目录中。

## 本地开发

需要 Node.js 20+ 与 Git：

```bash
npm install
npm run typecheck
npm run build
```

重新编译并一键同步到本机 `~/.gemini/config/plugins/branch-review`：

```bash
npm run sync:local
```

如修改了服务端代码，在 **Customizations → Installed → Branch Review → MCP → Restart** 重启 `branch-review_branch-review`；仅修改前端 UI 时，关闭并重开右侧 **Branch Review** 标签页即可生效。

## 开源协议

[MIT](./LICENSE)
