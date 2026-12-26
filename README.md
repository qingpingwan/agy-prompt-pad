# AGY Prompt 记事本 (`agy-prompt-pad`)

简洁舒适的 Google Antigravity（AGY）侧边栏 Prompt 记事本插件，基于 MCP App 构建，支持在右侧边栏（`aux_pane`）和左侧全局栏（`global`）中快速打开使用。

## 核心功能

- **记录与管理 Prompt**：支持新建、编辑、删除（防误删二次确认）与置顶常用 Prompt，编辑弹窗支持 `Ctrl+Enter` 快捷保存。
- **标签分类与筛选**：支持为每条 Prompt 设定多个标签、顶部按标签一键筛选、新建时快选已有标签，以及批量重命名/移除标签。
- **点击正文一键复制**：点击 Prompt 主体区域或右上角按钮即可直接复制到系统剪贴板，带即时视觉反馈；拖选文字时不误触；长文本支持展开/收起阅读。
- **一键附到下条消息**：在对话侧边栏中支持将 Prompt 作为上下文胶囊直接附加到下一条消息。
- **搜索、排序与备份**：支持按标题/正文/标签实时搜索、按「最近更新 / 最常使用」排序、导出/导入 JSON 备份，以及一键打开本地存储文件夹（`${PLUGIN_DATA}/prompts.json`）。
- **深浅主题自适应**：自动跟随 Antigravity 宿主深色 / 浅色主题。

## 安装方式

本仓库已预构建 `dist/server.mjs` 与 `dist/index.html`，无需额外执行 `npm install` 即可直接安装使用（仅需本机已安装 Node.js 18+）。

### 从 GitHub 直接安装

```bash
agy plugin install https://github.com/qingpingwan/agy-prompt-pad
```

### 从本地目录安装

```bash
git clone https://github.com/qingpingwan/agy-prompt-pad.git
agy plugin install ./agy-prompt-pad
```

## 本地开发与构建

```bash
npm install
npm run typecheck
npm run build
agy plugin validate --strict .
```
