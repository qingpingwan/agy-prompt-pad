import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { copyTextToClipboard } from './clipboard.js';
import { openDirectoryInFileManager } from './openFolder.js';
import { PromptStore } from './store.js';

const APP_URI = 'ui://agy-prompt-pad/app.html';

function parseDataDir(): string {
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--data-dir=')) {
      const val = arg.slice('--data-dir='.length).trim();
      if (val && !val.includes('${PLUGIN_DATA}')) return val;
    }
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-prompt-pad');
}

function loadUiHtml(): string {
  const overridePath = process.env.AGY_PROMPT_PAD_UI_HTML;
  if (overridePath && fs.existsSync(overridePath)) {
    return fs.readFileSync(overridePath, 'utf-8');
  }
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(currentDir, 'index.html'),
    path.join(currentDir, 'ui.html'),
    path.join(currentDir, '..', 'dist', 'index.html'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return fs.readFileSync(p, 'utf-8');
    }
  }
  return '<!doctype html><html><body><h3>AGY Prompt Pad UI bundle not found.</h3></body></html>';
}

const dataDir = parseDataDir();
const store = new PromptStore(dataDir);

const server = new McpServer({
  name: 'agy-prompt-pad',
  version: '1.0.0',
});

// 1. Register MCP App HTML resource
server.registerResource(
  'agy-prompt-pad-ui',
  APP_URI,
  {
    title: 'Prompt 记事本',
    description: 'Antigravity sidebar Prompt notebook with tags and one-click copy',
    mimeType: 'text/html;profile=mcp-app',
  },
  async () => ({
    contents: [
      {
        uri: APP_URI,
        mimeType: 'text/html;profile=mcp-app',
        text: loadUiHtml(),
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  }),
);

// 2. Main UI entrypoint tool (Aux Pane + Global Sidebar)
server.registerTool(
  'open_prompt_pad',
  {
    title: 'Prompt 记事本',
    description:
      'Open the sidebar Prompt 记事本 (Prompt Pad) UI to record, tag, search, filter, and copy reusable prompts.',
    inputSchema: {
      tag: z.string().optional().describe('Optional tag to filter by initially'),
      search: z.string().optional().describe('Optional initial search query'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Prompt 记事本', hideFloatingComposer: true },
          { type: 'global', title: 'Prompt 记事本' },
        ],
      },
    },
  },
  async ({ tag, search }) => {
    const state = store.getSnapshot();
    const summary = `已打开 Prompt 记事本，当前共有 ${state.totalCount} 条 Prompt，${state.tags.length} 个标签。`;
    return {
      content: [{ type: 'text', text: summary }],
      structuredContent: {
        ...state,
        initialTag: tag || 'all',
        initialSearch: search || '',
      },
    };
  },
);

// 3. Model-accessible convenience tools
server.registerTool(
  'list_prompts',
  {
    title: 'List Saved Prompts',
    description: 'List prompts stored in Prompt 记事本, optionally filtered by tag or keyword.',
    inputSchema: {
      tag: z.string().optional().describe('Filter by tag name'),
      search: z.string().optional().describe('Filter by keyword in title, content, or tags'),
    },
  },
  async ({ tag, search }) => {
    const items = store.listFiltered(tag, search);
    const text =
      items.length === 0
        ? '没有找到匹配的 Prompt。'
        : items
            .map(
              (p) =>
                `- [${p.id}] ${p.pinned ? '📌 ' : ''}${p.title}${p.tags.length ? ` (${p.tags.map((t) => `#${t}`).join(' ')})` : ''}\n  ${p.content}`,
            )
            .join('\n');
    return {
      content: [{ type: 'text', text }],
      structuredContent: { prompts: items, count: items.length },
    };
  },
);

server.registerTool(
  'save_prompt',
  {
    title: 'Save Prompt',
    description: 'Create a new prompt or update an existing prompt in Prompt 记事本.',
    inputSchema: {
      id: z.string().optional().describe('Existing prompt ID when updating'),
      title: z.string().min(1).describe('Short, memorable prompt title'),
      content: z.string().min(1).describe('Prompt body text'),
      tags: z.array(z.string()).optional().describe('Tags for categorizing the prompt'),
      pinned: z.boolean().optional().describe('Whether to pin the prompt to the top'),
    },
  },
  async ({ id, title, content, tags, pinned }) => {
    const { prompt, state } = store.savePrompt({ id, title, content, tags, pinned });
    return {
      content: [
        {
          type: 'text',
          text: `已保存 Prompt「${prompt.title}」（ID: ${prompt.id}）。`,
        },
      ],
      structuredContent: { prompt, ...state },
    };
  },
);

server.registerTool(
  'delete_prompt',
  {
    title: 'Delete Prompt',
    description: 'Delete a prompt from Prompt 记事本 by its ID.',
    inputSchema: {
      id: z.string().min(1).describe('ID of the prompt to delete'),
    },
  },
  async ({ id }) => {
    const { deleted, state } = store.deletePrompt(id);
    return {
      content: [{ type: 'text', text: deleted ? `已删除 Prompt (${id})。` : `未找到 ID 为 ${id} 的 Prompt。` }],
      structuredContent: { deleted, ...state },
    };
  },
);

// 4. App-only tools (called directly by the MCP App UI)
const APP_ONLY = { ui: { visibility: ['app'] } };

server.registerTool(
  'app_get_state',
  {
    title: 'App Get State',
    description: 'Fetch all prompts and tag counts for the Prompt 记事本 UI.',
    inputSchema: {},
    _meta: APP_ONLY,
  },
  async () => {
    const state = store.getSnapshot();
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { ...state },
    };
  },
);

server.registerTool(
  'app_save_prompt',
  {
    title: 'App Save Prompt',
    description: 'Create or update a prompt from the UI.',
    inputSchema: {
      id: z.string().optional(),
      title: z.string().min(1),
      content: z.string().min(1),
      tags: z.array(z.string()).optional(),
      pinned: z.boolean().optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ id, title, content, tags, pinned }) => {
    const { prompt, state } = store.savePrompt({ id, title, content, tags, pinned });
    return {
      content: [{ type: 'text', text: 'saved' }],
      structuredContent: { prompt, ...state },
    };
  },
);

server.registerTool(
  'app_delete_prompt',
  {
    title: 'App Delete Prompt',
    description: 'Delete a prompt from the UI.',
    inputSchema: {
      id: z.string().min(1),
    },
    _meta: APP_ONLY,
  },
  async ({ id }) => {
    const { deleted, state } = store.deletePrompt(id);
    return {
      content: [{ type: 'text', text: deleted ? 'deleted' : 'not_found' }],
      structuredContent: { deleted, ...state },
    };
  },
);

server.registerTool(
  'app_toggle_pin',
  {
    title: 'App Toggle Pin',
    description: 'Toggle pin state on a prompt.',
    inputSchema: {
      id: z.string().min(1),
    },
    _meta: APP_ONLY,
  },
  async ({ id }) => {
    const { prompt, state } = store.togglePin(id);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { prompt, ...state },
    };
  },
);

server.registerTool(
  'app_copy_prompt',
  {
    title: 'App Copy Prompt',
    description: 'Copy prompt text to the OS clipboard and increment its use count.',
    inputSchema: {
      id: z.string().optional(),
      text: z.string(),
    },
    _meta: APP_ONLY,
  },
  async ({ id, text }) => {
    const copyRes = await copyTextToClipboard(text);
    const state = id ? store.incrementUseCount(id) : store.getSnapshot();
    return {
      content: [{ type: 'text', text: copyRes.ok ? 'copied' : copyRes.error || 'copy_failed' }],
      structuredContent: {
        ok: copyRes.ok,
        error: copyRes.error,
        ...state,
      },
    };
  },
);

server.registerTool(
  'app_record_use',
  {
    title: 'App Record Prompt Use',
    description: 'Increment use count for a prompt (e.g. when attached to composer).',
    inputSchema: {
      id: z.string().min(1),
    },
    _meta: APP_ONLY,
  },
  async ({ id }) => {
    const state = store.incrementUseCount(id);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { ...state },
    };
  },
);

server.registerTool(
  'app_rename_tag',
  {
    title: 'App Rename Tag',
    description: 'Rename a tag across all prompts.',
    inputSchema: {
      oldTag: z.string().min(1),
      newTag: z.string().min(1),
    },
    _meta: APP_ONLY,
  },
  async ({ oldTag, newTag }) => {
    const state = store.renameTag(oldTag, newTag);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { ...state },
    };
  },
);

server.registerTool(
  'app_delete_tag',
  {
    title: 'App Delete Tag',
    description: 'Remove a tag from all prompts.',
    inputSchema: {
      tag: z.string().min(1),
    },
    _meta: APP_ONLY,
  },
  async ({ tag }) => {
    const state = store.deleteTag(tag);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { ...state },
    };
  },
);

server.registerTool(
  'app_import_prompts',
  {
    title: 'App Import Prompts',
    description: 'Import an array of prompts from JSON.',
    inputSchema: {
      prompts: z.array(
        z.object({
          title: z.string(),
          content: z.string(),
          tags: z.array(z.string()).optional(),
          pinned: z.boolean().optional(),
        }),
      ),
      mode: z.enum(['merge', 'replace']).optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ prompts, mode }) => {
    const { importedCount, state } = store.importPrompts(prompts, mode ?? 'merge');
    return {
      content: [{ type: 'text', text: `imported ${importedCount}` }],
      structuredContent: { importedCount, ...state },
    };
  },
);

server.registerTool(
  'app_open_data_dir',
  {
    title: 'App Open Storage Folder',
    description: 'Open the local folder where prompts.json is stored in the OS file manager.',
    inputSchema: {},
    _meta: APP_ONLY,
  },
  async () => {
    // Ensure initial prompts.json exists before opening folder
    store.getSnapshot();
    const res = openDirectoryInFileManager(dataDir);
    return {
      content: [{ type: 'text', text: res.ok ? `opened ${res.path}` : res.error || 'open_failed' }],
      structuredContent: { ...res },
    };
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('Failed to start agy-prompt-pad MCP server:', err);
  process.exit(1);
});
