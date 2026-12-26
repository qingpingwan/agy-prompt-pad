import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import {
  BookMarked,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Edit3,
  FolderOpen,
  MoreHorizontal,
  Paperclip,
  Pin,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { PromptItem, PromptStateSnapshot, TagSummary } from '../server/types';

type SortMode = 'updated' | 'used';

interface EditorDraft {
  id?: string;
  title: string;
  content: string;
  tags: string[];
  pinned: boolean;
}

function getTagToneClass(tag: string): string {
  let hash = 0;
  for (let i = 0; i < tag.length; i += 1) {
    hash = (hash * 31 + tag.charCodeAt(i)) >>> 0;
  }
  return `tag-tone-${hash % 6}`;
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay} 天前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

async function fallbackBrowserCopy(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to textarea copy
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.focus();
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export function App() {
  const mcpAppRef = useRef<McpApp | null>(null);
  const [connected, setConnected] = useState(false);
  const [canAttachContext, setCanAttachContext] = useState(false);

  const [prompts, setPrompts] = useState<PromptItem[]>([]);
  const [tags, setTags] = useState<TagSummary[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedTag, setSelectedTag] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortMode, setSortMode] = useState<SortMode>('updated');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [editorDraft, setEditorDraft] = useState<EditorDraft | null>(null);
  const [tagInput, setTagInput] = useState('');
  const [saving, setSaving] = useState(false);

  const [menuOpen, setMenuOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [renameTagTarget, setRenameTagTarget] = useState<string | null>(null);
  const [renameTagValue, setRenameTagValue] = useState('');

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const deleteTimerRef = useRef<number | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2000);
  }, []);

  const applyState = useCallback((data?: Partial<PromptStateSnapshot>) => {
    if (!data) return;
    if (Array.isArray(data.prompts)) setPrompts(data.prompts);
    if (Array.isArray(data.tags)) setTags(data.tags);
  }, []);

  const callTool = useCallback(async (name: string, args: Record<string, unknown> = {}) => {
    const app = mcpAppRef.current;
    if (!app) return null;
    const res = await app.callServerTool({ name, arguments: args });
    return (res?.structuredContent ?? null) as Record<string, unknown> | null;
  }, []);

  const refreshState = useCallback(async () => {
    try {
      const data = await callTool('app_get_state');
      if (data) applyState(data as unknown as PromptStateSnapshot);
    } catch {
      showToast('加载数据失败，请重试');
    } finally {
      setLoading(false);
    }
  }, [applyState, callTool, showToast]);

  // Connect to MCP Apps host
  useEffect(() => {
    const app = new McpApp({ name: 'agy-prompt-pad', version: '1.0.0' }, {});
    mcpAppRef.current = app;

    app.ontoolresult = (result) => {
      const sc = result?.structuredContent as
        | (Partial<PromptStateSnapshot> & { initialTag?: string; initialSearch?: string })
        | undefined;
      if (sc) {
        applyState(sc);
        if (sc.initialTag && sc.initialTag !== 'all') setSelectedTag(sc.initialTag);
        if (sc.initialSearch) setSearchQuery(sc.initialSearch);
        setLoading(false);
      }
    };

    app.onhostcontextchanged = (ctx) => {
      if (ctx.theme) applyDocumentTheme(ctx.theme);
      if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    let cancelled = false;
    app
      .connect()
      .then(async () => {
        if (cancelled) return;
        const ctx = app.getHostContext();
        if (ctx?.theme) applyDocumentTheme(ctx.theme);
        if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
        const caps = app.getHostCapabilities();
        setCanAttachContext(Boolean(caps?.updateModelContext));
        setConnected(true);
        const data = await app.callServerTool({ name: 'app_get_state', arguments: {} });
        if (!cancelled && data?.structuredContent) {
          applyState(data.structuredContent as unknown as PromptStateSnapshot);
        }
        if (!cancelled) setLoading(false);
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [applyState]);

  // Reset selected tag if it disappeared
  useEffect(() => {
    if (selectedTag === 'all' || selectedTag === '__pinned__') return;
    const stillExists = tags.some((t) => t.name.toLowerCase() === selectedTag.toLowerCase());
    if (!stillExists) setSelectedTag('all');
  }, [selectedTag, tags]);

  // Close menu on outside click
  useEffect(() => {
    if (!menuOpen) return;
    const onClick = () => setMenuOpen(false);
    window.addEventListener('click', onClick);
    return () => window.removeEventListener('click', onClick);
  }, [menuOpen]);

  // Focus title input ONLY when editor modal opens (not on every draft edit)
  const isEditorOpen = editorDraft !== null;
  useEffect(() => {
    if (isEditorOpen) {
      window.setTimeout(() => titleInputRef.current?.focus(), 30);
    }
  }, [isEditorOpen]);

  const pinnedCount = useMemo(() => prompts.filter((p) => p.pinned).length, [prompts]);

  const filteredPrompts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = prompts.filter((p) => {
      if (selectedTag === '__pinned__') {
        if (!p.pinned) return false;
      } else if (selectedTag !== 'all') {
        if (!p.tags.some((t) => t.toLowerCase() === selectedTag.toLowerCase())) return false;
      }
      if (q) {
        const hay = `${p.title}\n${p.content}\n${p.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortMode === 'used') {
      return [...list].sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if ((b.useCount || 0) !== (a.useCount || 0)) return (b.useCount || 0) - (a.useCount || 0);
        return b.updatedAt.localeCompare(a.updatedAt);
      });
    }
    return list;
  }, [prompts, searchQuery, selectedTag, sortMode]);

  const openNewEditor = () => {
    const defaultTags =
      selectedTag !== 'all' && selectedTag !== '__pinned__' ? [selectedTag] : [];
    setEditorDraft({
      title: '',
      content: '',
      tags: defaultTags,
      pinned: false,
    });
    setTagInput('');
  };

  const openEditEditor = (item: PromptItem) => {
    setEditorDraft({
      id: item.id,
      title: item.title,
      content: item.content,
      tags: [...item.tags],
      pinned: item.pinned,
    });
    setTagInput('');
  };

  const addTagToDraft = (raw: string) => {
    if (!editorDraft) return;
    const parts = raw
      .split(/[,，\n]/)
      .map((s) => s.trim().replace(/^#+/, '').trim())
      .filter(Boolean);
    if (parts.length === 0) return;

    const existingLower = new Set(editorDraft.tags.map((t) => t.toLowerCase()));
    const next = [...editorDraft.tags];
    for (const part of parts) {
      if (!existingLower.has(part.toLowerCase())) {
        existingLower.add(part.toLowerCase());
        next.push(part);
      }
    }
    setEditorDraft({ ...editorDraft, tags: next });
    setTagInput('');
  };

  const removeTagFromDraft = (tag: string) => {
    if (!editorDraft) return;
    setEditorDraft({
      ...editorDraft,
      tags: editorDraft.tags.filter((t) => t !== tag),
    });
  };

  const handleSaveEditor = async () => {
    if (!editorDraft || saving) return;
    const title = editorDraft.title.trim();
    const content = editorDraft.content.trim();
    if (!title) {
      showToast('请输入 Prompt 标题');
      return;
    }
    if (!content) {
      showToast('请输入 Prompt 内容');
      return;
    }

    // Flush any unfinished text in tagInput
    const finalTags = [...editorDraft.tags];
    const pendingTag = tagInput.trim().replace(/^#+/, '').trim();
    if (pendingTag && !finalTags.some((t) => t.toLowerCase() === pendingTag.toLowerCase())) {
      finalTags.push(pendingTag);
    }

    setSaving(true);
    try {
      const data = await callTool('app_save_prompt', {
        id: editorDraft.id,
        title,
        content,
        tags: finalTags,
        pinned: editorDraft.pinned,
      });
      if (data) applyState(data as unknown as PromptStateSnapshot);
      setEditorDraft(null);
      setTagInput('');
      showToast(editorDraft.id ? '已更新 Prompt' : '已保存新 Prompt');
    } catch {
      showToast('保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async (item: PromptItem) => {
    let ok = false;
    try {
      const res = await callTool('app_copy_prompt', { id: item.id, text: item.content });
      if (res) {
        applyState(res as unknown as PromptStateSnapshot);
        ok = Boolean(res.ok);
      }
    } catch {
      ok = false;
    }

    if (!ok) {
      ok = await fallbackBrowserCopy(item.content);
    }

    if (ok) {
      setCopiedId(item.id);
      showToast('已复制到剪贴板');
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === item.id ? null : prev));
      }, 1800);
    } else {
      showToast('复制失败，请手动展开复制');
    }
  };

  const handleAttachContext = async (item: PromptItem) => {
    const app = mcpAppRef.current;
    if (!app || !canAttachContext) return;
    try {
      await app.updateModelContext({
        content: [
          {
            type: 'text',
            text: item.content,
            _meta: {
              'com.google.antigravity/ui': {
                label: `Prompt: ${item.title}`,
                description: item.content.slice(0, 140),
              },
            },
          } as unknown as { type: 'text'; text: string },
        ],
      });
      const res = await callTool('app_record_use', { id: item.id });
      if (res) applyState(res as unknown as PromptStateSnapshot);
      showToast(`已将「${item.title}」附到下一条消息`);
    } catch {
      showToast('附加失败，请直接点击复制');
    }
  };

  const handleTogglePin = async (item: PromptItem) => {
    try {
      const res = await callTool('app_toggle_pin', { id: item.id });
      if (res) applyState(res as unknown as PromptStateSnapshot);
    } catch {
      showToast('操作失败');
    }
  };

  const handleDeleteClick = async (id: string) => {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      if (deleteTimerRef.current) window.clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = window.setTimeout(() => setConfirmDeleteId(null), 3200);
      return;
    }
    setConfirmDeleteId(null);
    try {
      const res = await callTool('app_delete_prompt', { id });
      if (res) applyState(res as unknown as PromptStateSnapshot);
      showToast('已删除');
    } catch {
      showToast('删除失败');
    }
  };

  const handleBodyClick = (item: PromptItem) => {
    const selection = window.getSelection()?.toString();
    if (selection && selection.length > 0) return;
    handleCopy(item);
  };

  const handleOpenDataDir = async () => {
    setMenuOpen(false);
    try {
      const res = await callTool('app_open_data_dir');
      if (res?.ok) {
        showToast('已打开 Prompt 存储文件夹');
      } else {
        showToast('打开存储文件夹失败');
      }
    } catch {
      showToast('打开存储文件夹失败');
    }
  };

  const handleExportJson = async () => {
    setMenuOpen(false);
    const payload = JSON.stringify(
      prompts.map(({ title, content, tags: t, pinned }) => ({ title, content, tags: t, pinned })),
      null,
      2,
    );
    let copied = false;
    try {
      const res = await callTool('app_copy_prompt', { text: payload });
      copied = Boolean(res?.ok);
    } catch {
      copied = false;
    }
    if (!copied) copied = await fallbackBrowserCopy(payload);
    showToast(copied ? '已将全部 Prompt JSON 复制到剪贴板' : '导出失败');
  };

  const handleImportSubmit = async () => {
    try {
      const parsed = JSON.parse(importText);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.prompts) ? parsed.prompts : null;
      if (!list) {
        showToast('JSON 格式需为数组或包含 prompts 字段');
        return;
      }
      const res = await callTool('app_import_prompts', { prompts: list, mode: 'merge' });
      if (res) {
        applyState(res as unknown as PromptStateSnapshot);
        showToast(`成功导入 ${res.importedCount ?? 0} 条新 Prompt`);
      }
      setImportModalOpen(false);
      setImportText('');
    } catch {
      showToast('JSON 解析失败，请检查格式');
    }
  };

  const handleRenameTagSubmit = async () => {
    if (!renameTagTarget) return;
    const cleaned = renameTagValue.trim().replace(/^#+/, '').trim();
    if (!cleaned || cleaned === renameTagTarget) {
      setRenameTagTarget(null);
      return;
    }
    try {
      const res = await callTool('app_rename_tag', { oldTag: renameTagTarget, newTag: cleaned });
      if (res) applyState(res as unknown as PromptStateSnapshot);
      setSelectedTag(cleaned);
      setRenameTagTarget(null);
      showToast(`标签已重命名为 #${cleaned}`);
    } catch {
      showToast('重命名失败');
    }
  };

  const handleDeleteTag = async (tag: string) => {
    try {
      const res = await callTool('app_delete_tag', { tag });
      if (res) applyState(res as unknown as PromptStateSnapshot);
      setSelectedTag('all');
      showToast(`已从所有记录中移除标签 #${tag}`);
    } catch {
      showToast('移除标签失败');
    }
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const suggestedTags = useMemo(() => {
    if (!editorDraft) return [];
    const currentSet = new Set(editorDraft.tags.map((t) => t.toLowerCase()));
    return tags.filter((t) => !currentSet.has(t.name.toLowerCase())).slice(0, 12);
  }, [editorDraft, tags]);

  return (
    <div className="app-shell">
      {/* Header */}
      <header className="app-header">
        <div className="brand">
          <span className="brand-icon" aria-hidden="true">
            <BookMarked size={15} />
          </span>
          <span className="brand-title">Prompt 记事本</span>
          <span className="brand-count">{prompts.length} 条</span>
        </div>

        <div className="header-actions">
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            title="打开 Prompt 存储文件夹"
            onClick={handleOpenDataDir}
          >
            <FolderOpen size={15.5} />
          </button>

          <button type="button" className="btn btn-primary" onClick={openNewEditor}>
            <Plus size={14} />
            <span>新建</span>
          </button>

          <div className="menu-wrapper" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              title="更多操作"
              onClick={() => setMenuOpen((o) => !o)}
            >
              <MoreHorizontal size={16} />
            </button>
            {menuOpen && (
              <div className="dropdown-menu">
                <button type="button" className="dropdown-item" onClick={handleOpenDataDir}>
                  <FolderOpen size={14} />
                  <span>打开存储文件夹</span>
                </button>
                <button type="button" className="dropdown-item" onClick={handleExportJson}>
                  <Download size={14} />
                  <span>复制导出 JSON</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setImportModalOpen(true);
                  }}
                >
                  <Upload size={14} />
                  <span>导入 JSON</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    refreshState();
                    showToast('已刷新');
                  }}
                >
                  <Sparkles size={14} />
                  <span>刷新列表</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Search & Tag Filter Bar */}
      <section className="toolbar">
        <div className="search-row">
          <div className="search-box">
            <Search size={14} className="search-icon" />
            <input
              type="text"
              className="search-input"
              placeholder="搜索标题、正文或标签..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="search-clear"
                aria-label="清空搜索"
                onClick={() => setSearchQuery('')}
              >
                <X size={13} />
              </button>
            )}
          </div>

          <select
            className="sort-select"
            aria-label="排序方式"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SortMode)}
          >
            <option value="updated">最近更新</option>
            <option value="used">最常使用</option>
          </select>
        </div>

        <div className="tag-bar" role="tablist" aria-label="按标签筛选">
          <button
            type="button"
            className={`tag-chip ${selectedTag === 'all' ? 'active' : ''}`}
            onClick={() => setSelectedTag('all')}
          >
            <span>全部</span>
            <span className="tag-chip-count">{prompts.length}</span>
          </button>

          {pinnedCount > 0 && (
            <button
              type="button"
              className={`tag-chip pinned-chip ${selectedTag === '__pinned__' ? 'active' : ''}`}
              onClick={() =>
                setSelectedTag((prev) => (prev === '__pinned__' ? 'all' : '__pinned__'))
              }
            >
              <Pin size={11} />
              <span>置顶</span>
              <span className="tag-chip-count">{pinnedCount}</span>
            </button>
          )}

          {tags.map((t) => {
            const isActive = selectedTag.toLowerCase() === t.name.toLowerCase();
            return (
              <button
                key={t.name}
                type="button"
                className={`tag-chip ${isActive ? 'active' : ''}`}
                onClick={() => setSelectedTag((prev) => (prev.toLowerCase() === t.name.toLowerCase() ? 'all' : t.name))}
              >
                <span>#{t.name}</span>
                <span className="tag-chip-count">{t.count}</span>
              </button>
            );
          })}
        </div>

        {selectedTag !== 'all' && selectedTag !== '__pinned__' && (
          <div className="tag-active-bar">
            <span>
              当前标签：<strong>#{selectedTag}</strong>（{filteredPrompts.length} 条）
            </span>
            <div className="tag-active-actions">
              <button
                type="button"
                className="btn btn-ghost"
                style={{ padding: '2px 7px', fontSize: '11.5px' }}
                onClick={() => {
                  setRenameTagTarget(selectedTag);
                  setRenameTagValue(selectedTag);
                }}
              >
                重命名
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ padding: '2px 7px', fontSize: '11.5px', color: 'var(--danger)' }}
                onClick={() => handleDeleteTag(selectedTag)}
              >
                移除标签
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Prompt Cards */}
      <main className="content-area">
        {loading ? (
          <div className="empty-state">
            <p className="empty-desc">{connected ? '正在加载 Prompt...' : '正在连接记事本服务...'}</p>
          </div>
        ) : filteredPrompts.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <Tag size={20} />
            </div>
            <h3 className="empty-title">
              {prompts.length === 0 ? '还没有记录 Prompt' : '没有找到匹配的 Prompt'}
            </h3>
            <p className="empty-desc">
              {prompts.length === 0
                ? '把日常反复输入的开场白、审查清单或项目规范存进来，随时一键复制。'
                : '可以尝试切换标签或清空搜索关键词。'}
            </p>
            {prompts.length === 0 ? (
              <button type="button" className="btn btn-primary" onClick={openNewEditor}>
                <Plus size={14} />
                <span>新建第一条 Prompt</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSelectedTag('all');
                  setSearchQuery('');
                }}
              >
                清除筛选
              </button>
            )}
          </div>
        ) : (
          <div className="prompt-grid">
            {filteredPrompts.map((item) => {
              const isExpanded = Boolean(expandedIds[item.id]);
              const isLong = item.content.length > 130 || item.content.split('\n').length > 4;
              const isCopied = copiedId === item.id;
              const isConfirmingDelete = confirmDeleteId === item.id;

              return (
                <article
                  key={item.id}
                  className={`prompt-card ${item.pinned ? 'is-pinned' : ''}`}
                >
                  <div className="card-header">
                    <div className="card-title-group">
                      <button
                        type="button"
                        className={`pin-btn ${item.pinned ? 'pinned' : ''}`}
                        title={item.pinned ? '取消置顶' : '置顶'}
                        onClick={() => handleTogglePin(item)}
                      >
                        <Pin size={13} fill={item.pinned ? 'currentColor' : 'none'} />
                      </button>
                      <h3 className="card-title">{item.title}</h3>
                    </div>

                    <button
                      type="button"
                      className={`copy-btn ${isCopied ? 'copied' : ''}`}
                      onClick={() => handleCopy(item)}
                    >
                      {isCopied ? <Check size={13} /> : <Copy size={13} />}
                      <span>{isCopied ? '已复制' : '复制'}</span>
                    </button>
                  </div>

                  <div
                    className={`card-body ${isCopied ? 'copied' : ''}`}
                    onClick={() => handleBodyClick(item)}
                    title="点击即可复制完整 Prompt"
                  >
                    <div className={`card-body-text ${!isExpanded && isLong ? 'clamped' : ''}`}>
                      {item.content}
                    </div>
                    <span className={`card-body-badge ${isCopied ? 'copied' : ''}`}>
                      {isCopied ? '已复制 ✓' : '点击复制'}
                    </span>
                  </div>

                  {isLong && (
                    <button
                      type="button"
                      className="expand-hint"
                      onClick={() => toggleExpand(item.id)}
                    >
                      {isExpanded ? (
                        <>
                          <ChevronUp size={13} />
                          <span>收起</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown size={13} />
                          <span>展开全文</span>
                        </>
                      )}
                    </button>
                  )}

                  <div className="card-footer">
                    <div className="card-tags">
                      {item.tags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          className={`card-tag ${getTagToneClass(tag)}`}
                          onClick={() => setSelectedTag(tag)}
                          title={`按 #${tag} 筛选`}
                        >
                          #{tag}
                        </button>
                      ))}
                    </div>

                    <div className="card-meta-actions">
                      <span className="meta-text">
                        {item.useCount > 0 ? `已用 ${item.useCount} 次 · ` : ''}
                        {formatRelativeTime(item.updatedAt)}
                      </span>

                      {canAttachContext && (
                        <button
                          type="button"
                          className="action-icon-btn"
                          title="附到下一条消息"
                          onClick={() => handleAttachContext(item)}
                        >
                          <Paperclip size={13.5} />
                        </button>
                      )}

                      <button
                        type="button"
                        className="action-icon-btn"
                        title="编辑"
                        onClick={() => openEditEditor(item)}
                      >
                        <Edit3 size={13.5} />
                      </button>

                      {isConfirmingDelete ? (
                        <button
                          type="button"
                          className="btn btn-danger-ghost"
                          onClick={() => handleDeleteClick(item.id)}
                        >
                          确认删除
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="action-icon-btn danger"
                          title="删除"
                          onClick={() => handleDeleteClick(item.id)}
                        >
                          <Trash2 size={13.5} />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Create / Edit Modal */}
      {editorDraft && (
        <div
          className="modal-backdrop"
          onClick={() => !saving && setEditorDraft(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title">
                {editorDraft.id ? '编辑 Prompt' : '新建 Prompt'}
              </h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => !saving && setEditorDraft(null)}
              >
                <X size={16} />
              </button>
            </div>

            <div className="modal-body">
              <div className="field">
                <label className="field-label" htmlFor="prompt-title">
                  标题
                </label>
                <input
                  id="prompt-title"
                  ref={titleInputRef}
                  type="text"
                  className="text-input"
                  placeholder="例如：代码审查助手 / 新对话开场白"
                  value={editorDraft.title}
                  onChange={(e) => setEditorDraft({ ...editorDraft, title: e.target.value })}
                />
              </div>

              <div className="field">
                <div className="field-label-row">
                  <label className="field-label" htmlFor="prompt-tags">
                    标签
                  </label>
                  <span className="field-hint">输入后按回车或逗号添加</span>
                </div>
                <div className="tag-editor-box">
                  {editorDraft.tags.map((tag) => (
                    <span key={tag} className={`editable-tag ${getTagToneClass(tag)}`}>
                      <span>#{tag}</span>
                      <button
                        type="button"
                        aria-label={`删除标签 ${tag}`}
                        onClick={() => removeTagFromDraft(tag)}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                  <input
                    id="prompt-tags"
                    type="text"
                    className="tag-inline-input"
                    placeholder={editorDraft.tags.length === 0 ? '添加标签，如 开发、审查...' : '继续添加...'}
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
                        e.preventDefault();
                        addTagToDraft(tagInput);
                      } else if (e.key === 'Backspace' && !tagInput && editorDraft.tags.length > 0) {
                        removeTagFromDraft(editorDraft.tags[editorDraft.tags.length - 1]);
                      }
                    }}
                    onBlur={() => {
                      if (tagInput.trim()) addTagToDraft(tagInput);
                    }}
                  />
                </div>

                {suggestedTags.length > 0 && (
                  <div className="tag-suggestions">
                    <span className="field-hint">快选：</span>
                    {suggestedTags.map((t) => (
                      <button
                        key={t.name}
                        type="button"
                        className="tag-suggest-btn"
                        onClick={() => addTagToDraft(t.name)}
                      >
                        + {t.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="field">
                <div className="field-label-row">
                  <label className="field-label" htmlFor="prompt-content">
                    Prompt 内容
                  </label>
                  <span className="field-hint">{editorDraft.content.length} 字 · Ctrl+Enter 保存</span>
                </div>
                <textarea
                  id="prompt-content"
                  className="text-area"
                  placeholder="在这里写下你想复用的 Prompt..."
                  value={editorDraft.content}
                  onChange={(e) => setEditorDraft({ ...editorDraft, content: e.target.value })}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveEditor();
                    }
                  }}
                />
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={editorDraft.pinned}
                  onChange={(e) => setEditorDraft({ ...editorDraft, pinned: e.target.checked })}
                />
                <span>置顶显示在列表最前方</span>
              </label>
            </div>

            <div className="modal-footer">
              <span className="field-hint">自动保存到本地插件目录</span>
              <div className="modal-footer-btns">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={saving}
                  onClick={() => setEditorDraft(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={saving}
                  onClick={handleSaveEditor}
                >
                  {saving ? '保存中...' : '保存'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Rename Tag Modal */}
      {renameTagTarget && (
        <div className="modal-backdrop" onClick={() => setRenameTagTarget(null)}>
          <div className="modal-card" style={{ maxWidth: 380 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title">重命名标签 #{renameTagTarget}</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setRenameTagTarget(null)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div className="field">
                <label className="field-label" htmlFor="rename-tag-input">
                  新标签名
                </label>
                <input
                  id="rename-tag-input"
                  type="text"
                  className="text-input"
                  value={renameTagValue}
                  autoFocus
                  onChange={(e) => setRenameTagValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleRenameTagSubmit();
                  }}
                />
              </div>
            </div>
            <div className="modal-footer">
              <span />
              <div className="modal-footer-btns">
                <button type="button" className="btn btn-secondary" onClick={() => setRenameTagTarget(null)}>
                  取消
                </button>
                <button type="button" className="btn btn-primary" onClick={handleRenameTagSubmit}>
                  确认
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Import JSON Modal */}
      {importModalOpen && (
        <div className="modal-backdrop" onClick={() => setImportModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title">导入 Prompt (JSON)</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setImportModalOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div className="field">
                <label className="field-label" htmlFor="import-json-area">
                  粘贴导出的 JSON 内容（将自动去重合并）
                </label>
                <textarea
                  id="import-json-area"
                  className="text-area"
                  placeholder='[{"title": "示例", "content": "内容...", "tags": ["常用"]}]'
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                />
              </div>
            </div>
            <div className="modal-footer">
              <span />
              <div className="modal-footer-btns">
                <button type="button" className="btn btn-secondary" onClick={() => setImportModalOpen(false)}>
                  取消
                </button>
                <button type="button" className="btn btn-primary" onClick={handleImportSubmit}>
                  导入
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
