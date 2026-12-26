export interface PromptItem {
  id: string;
  title: string;
  content: string;
  tags: string[];
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  useCount: number;
}

export interface TagSummary {
  name: string;
  count: number;
}

export interface PromptStoreFile {
  version: 1;
  prompts: PromptItem[];
}

export interface PromptStateSnapshot {
  prompts: PromptItem[];
  tags: TagSummary[];
  totalCount: number;
  pinnedCount: number;
}

export interface SavePromptInput {
  id?: string;
  title: string;
  content: string;
  tags?: string[];
  pinned?: boolean;
}
