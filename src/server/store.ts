import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  PromptItem,
  PromptStateSnapshot,
  PromptStoreFile,
  SavePromptInput,
  TagSummary,
} from './types.js';

function normalizeTags(tags?: string[]): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const cleaned = raw.trim().replace(/^#+/, '').trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

function createSeedPrompts(): PromptItem[] {
  const now = new Date().toISOString();
  return [
    {
      id: crypto.randomUUID(),
      title: '先分析再动手（通用开场）',
      content:
        '请先阅读相关代码和上下文，简要说明你的理解与修改方案，确认没有遗漏边界情况后再开始修改。修改完成后给出改动清单与验证结果，回答尽量精炼直接。',
      tags: ['常用', '开场'],
      pinned: true,
      createdAt: now,
      updatedAt: now,
      useCount: 0,
    },
    {
      id: crypto.randomUUID(),
      title: '代码审查 Checklist',
      content:
        '请帮我审查当前改动，重点关注：\n1. 潜在 Bug、空值/异常边界处理\n2. 并发、性能或内存泄漏风险\n3. 命名清晰度与可维护性\n请按严重程度（高/中/低）列出问题并给出可直接落地的修复建议。',
      tags: ['代码审查', '开发'],
      pinned: false,
      createdAt: now,
      updatedAt: now,
      useCount: 0,
    },
    {
      id: crypto.randomUUID(),
      title: 'Bug 根因定位',
      content:
        '请先复现或根据日志定位这个问题的根本原因，而不要只做表面兜底。请说明：\n- 触发路径与根因\n- 最小化修复方案\n- 如何编写测试防止回归',
      tags: ['调试', '开发'],
      pinned: false,
      createdAt: now,
      updatedAt: now,
      useCount: 0,
    },
  ];
}

export class PromptStore {
  private readonly filePath: string;

  constructor(private readonly dataDir: string) {
    this.filePath = path.join(dataDir, 'prompts.json');
  }

  private ensureDir(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  private readStore(): PromptStoreFile {
    this.ensureDir();
    if (!fs.existsSync(this.filePath)) {
      const initial: PromptStoreFile = {
        version: 1,
        prompts: createSeedPrompts(),
      };
      this.writeStore(initial);
      return initial;
    }

    try {
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PromptStoreFile>;
      const prompts = Array.isArray(parsed.prompts)
        ? parsed.prompts
            .filter((p): p is PromptItem => Boolean(p && typeof p === 'object' && typeof p.id === 'string'))
            .map((p) => ({
              id: p.id,
              title: typeof p.title === 'string' ? p.title : '未命名 Prompt',
              content: typeof p.content === 'string' ? p.content : '',
              tags: normalizeTags(p.tags),
              pinned: Boolean(p.pinned),
              createdAt: typeof p.createdAt === 'string' ? p.createdAt : new Date().toISOString(),
              updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : new Date().toISOString(),
              useCount: typeof p.useCount === 'number' && Number.isFinite(p.useCount) ? p.useCount : 0,
            }))
        : [];
      return { version: 1, prompts };
    } catch {
      return { version: 1, prompts: [] };
    }
  }

  private writeStore(data: PromptStoreFile): void {
    this.ensureDir();
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpPath, this.filePath);
  }

  private buildSnapshot(prompts: PromptItem[]): PromptStateSnapshot {
    const sorted = [...prompts].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });

    const tagMap = new Map<string, { name: string; count: number }>();
    for (const p of sorted) {
      for (const tag of p.tags) {
        const key = tag.toLowerCase();
        const existing = tagMap.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          tagMap.set(key, { name: tag, count: 1 });
        }
      }
    }

    const tags: TagSummary[] = [...tagMap.values()].sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name, 'zh-CN');
    });

    return {
      prompts: sorted,
      tags,
      totalCount: sorted.length,
      pinnedCount: sorted.filter((p) => p.pinned).length,
    };
  }

  getSnapshot(): PromptStateSnapshot {
    const store = this.readStore();
    return this.buildSnapshot(store.prompts);
  }

  listFiltered(tag?: string, search?: string): PromptItem[] {
    const { prompts } = this.getSnapshot();
    const normTag = tag?.trim().toLowerCase();
    const normQuery = search?.trim().toLowerCase();

    return prompts.filter((p) => {
      if (normTag && normTag !== 'all') {
        if (normTag === '__pinned__') {
          if (!p.pinned) return false;
        } else if (!p.tags.some((t) => t.toLowerCase() === normTag)) {
          return false;
        }
      }
      if (normQuery) {
        const hay = `${p.title}\n${p.content}\n${p.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(normQuery)) return false;
      }
      return true;
    });
  }

  savePrompt(input: SavePromptInput): { prompt: PromptItem; state: PromptStateSnapshot } {
    const store = this.readStore();
    const now = new Date().toISOString();
    const title = input.title.trim() || '未命名 Prompt';
    const content = input.content.trim();
    const tags = normalizeTags(input.tags);

    let saved: PromptItem;
    if (input.id) {
      const idx = store.prompts.findIndex((p) => p.id === input.id);
      if (idx >= 0) {
        const prev = store.prompts[idx];
        saved = {
          ...prev,
          title,
          content,
          tags,
          pinned: input.pinned !== undefined ? input.pinned : prev.pinned,
          updatedAt: now,
        };
        store.prompts[idx] = saved;
      } else {
        saved = {
          id: input.id,
          title,
          content,
          tags,
          pinned: Boolean(input.pinned),
          createdAt: now,
          updatedAt: now,
          useCount: 0,
        };
        store.prompts.unshift(saved);
      }
    } else {
      saved = {
        id: crypto.randomUUID(),
        title,
        content,
        tags,
        pinned: Boolean(input.pinned),
        createdAt: now,
        updatedAt: now,
        useCount: 0,
      };
      store.prompts.unshift(saved);
    }

    this.writeStore(store);
    return { prompt: saved, state: this.buildSnapshot(store.prompts) };
  }

  deletePrompt(id: string): { deleted: boolean; state: PromptStateSnapshot } {
    const store = this.readStore();
    const before = store.prompts.length;
    store.prompts = store.prompts.filter((p) => p.id !== id);
    const deleted = store.prompts.length < before;
    if (deleted) {
      this.writeStore(store);
    }
    return { deleted, state: this.buildSnapshot(store.prompts) };
  }

  togglePin(id: string): { prompt: PromptItem | null; state: PromptStateSnapshot } {
    const store = this.readStore();
    const target = store.prompts.find((p) => p.id === id) ?? null;
    if (target) {
      target.pinned = !target.pinned;
      this.writeStore(store);
    }
    return { prompt: target, state: this.buildSnapshot(store.prompts) };
  }

  incrementUseCount(id: string): PromptStateSnapshot {
    const store = this.readStore();
    const target = store.prompts.find((p) => p.id === id);
    if (target) {
      target.useCount = (target.useCount || 0) + 1;
      this.writeStore(store);
    }
    return this.buildSnapshot(store.prompts);
  }

  renameTag(oldTag: string, newTag: string): PromptStateSnapshot {
    const store = this.readStore();
    const oldKey = oldTag.trim().toLowerCase();
    const cleanedNew = newTag.trim().replace(/^#+/, '').trim();
    if (!oldKey || !cleanedNew) {
      return this.buildSnapshot(store.prompts);
    }
    let changed = false;
    for (const p of store.prompts) {
      if (p.tags.some((t) => t.toLowerCase() === oldKey)) {
        p.tags = normalizeTags(p.tags.map((t) => (t.toLowerCase() === oldKey ? cleanedNew : t)));
        changed = true;
      }
    }
    if (changed) this.writeStore(store);
    return this.buildSnapshot(store.prompts);
  }

  deleteTag(tag: string): PromptStateSnapshot {
    const store = this.readStore();
    const targetKey = tag.trim().toLowerCase();
    if (!targetKey) return this.buildSnapshot(store.prompts);
    let changed = false;
    for (const p of store.prompts) {
      const next = p.tags.filter((t) => t.toLowerCase() !== targetKey);
      if (next.length !== p.tags.length) {
        p.tags = next;
        changed = true;
      }
    }
    if (changed) this.writeStore(store);
    return this.buildSnapshot(store.prompts);
  }

  importPrompts(
    items: Array<{ title: string; content: string; tags?: string[]; pinned?: boolean }>,
    mode: 'merge' | 'replace' = 'merge',
  ): { importedCount: number; state: PromptStateSnapshot } {
    const store = this.readStore();
    const now = new Date().toISOString();
    const sanitized: PromptItem[] = [];

    for (const item of items) {
      if (!item || typeof item.content !== 'string' || !item.content.trim()) continue;
      sanitized.push({
        id: crypto.randomUUID(),
        title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : '导入的 Prompt',
        content: item.content.trim(),
        tags: normalizeTags(item.tags),
        pinned: Boolean(item.pinned),
        createdAt: now,
        updatedAt: now,
        useCount: 0,
      });
    }

    if (mode === 'replace') {
      store.prompts = sanitized;
    } else {
      const existingSet = new Set(store.prompts.map((p) => `${p.title.trim()}::${p.content.trim()}`));
      const toAdd = sanitized.filter((p) => !existingSet.has(`${p.title}::${p.content}`));
      store.prompts = [...toAdd, ...store.prompts];
      this.writeStore(store);
      return { importedCount: toAdd.length, state: this.buildSnapshot(store.prompts) };
    }

    this.writeStore(store);
    return { importedCount: sanitized.length, state: this.buildSnapshot(store.prompts) };
  }
}
