/**
 * AI Workbench - Type Definitions
 */

import {
    DEFAULT_IMAGE_SETTINGS,
    ImageGenerationSettings
} from '../wechat-images/types';
import {
    DEFAULT_VIDEO_SETTINGS,
    VideoGenerationSettings
} from '../video-generation/types';
import {
    DEFAULT_AVATAR_SETTINGS,
    AvatarGenerationSettings
} from '../digital-human/types';
import { DEFAULT_PUBLISHING_SETTINGS } from '../publishing/defaults';
import { PublishingSettings } from '../publishing/types';
import { DEFAULT_XIAOHONGSHU_FORMATTING_RULES } from '../xiaohongshu/formatting';
import type { ModelProfile, ModelKind, ModelProtocol } from '../services/model-profiles';
import type { AgentProfile, AgentChainGroup } from '../services/agents';

// ============ Settings ============

export interface ApiSettings {
    protocol?: ModelProtocol;
    endpoint: string;
    apiKey: string;
    model: string;
    timeout: number;
    headers: Record<string, string>;
    temperature?: number;
}

export interface OutputSettings {
    summaryPosition: 'append' | 'prepend' | 'newFile';
    language: 'auto' | 'zh' | 'en';
    includeTimestamp: boolean;
    defaultMindmapFormat: 'markdown' | 'mermaid';
}

export interface BackupSettings {
    enabled: boolean;
    maxCount: number;
    useGit: boolean;
}

export interface ClaudianSettings {
    showButton: boolean;
}

// AI 对话面板
export interface ChatMessage {
    role: 'user' | 'bot';
    text: string;
    timestamp: number;
    error?: boolean;
    /** 产出该条回复的智能体名称，用于在气泡上标注。 */
    agent?: string;
}

export interface ChatSession {
    id: string;
    title: string;
    createdAt: number;
    updatedAt: number;
    messages: ChatMessage[];
}

export function createChatSession(title: string, messages: ChatMessage[] = []): ChatSession {
    const now = Date.now();
    return {
        id: 'sess_' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 8),
        title,
        createdAt: now,
        updatedAt: now,
        messages: messages.slice(-100)
    };
}

export function migrateChatSettings(saved?: Partial<ChatSettings>): ChatSettings {
    let sessions = Array.isArray(saved?.sessions)
        ? saved.sessions.filter(s => s && typeof s.id === 'string')
        : [];
    if (sessions.length === 0) {
        const legacy = Array.isArray(saved?.history) ? saved.history : [];
        sessions = [createChatSession('', legacy)];
    }
    const activeSessionId = sessions.some(s => s.id === saved?.activeSessionId)
        ? saved!.activeSessionId!
        : sessions[0].id;
    return {
        backend: saved?.backend || 'model',
        attachNote: saved?.attachNote ?? true,
        attachSelection: saved?.attachSelection ?? false,
        sessions,
        activeSessionId
    };
}

export interface ChatSettings {
    /** 所选后端：model（当前文本模型）/ claudian */
    backend: string;
    attachNote: boolean;
    attachSelection: boolean;
    sessions: ChatSession[];
    activeSessionId: string;
    /** @deprecated 旧版单会话历史，仅用于迁移，不再写入 */
    history?: ChatMessage[];
}

// Custom Prompt Template
export interface CustomPrompt {
    id: string;
    name: string;
    description: string;
    prompt: string;
    outputMode: 'append' | 'prepend' | 'newFile' | 'replace' | 'selection';
    category?: string; // Category ID: basic, xiaohongshu, video, wechat, translate, code, other
    enabled?: boolean;
    automationAction?: 'xiaohongshu-format' | 'xiaohongshu-format-publish';
    variables?: PromptVariable[];
    createdAt: number;
    updatedAt: number;
}

// Template Variables
export interface PromptVariable {
    name: string;
    label: string;
    defaultValue?: string;
    type: 'text' | 'select';
    options?: string[];
}

export interface CustomPromptSettings {
    prompts: CustomPrompt[];
    deletedDefaultPromptIds?: string[];
}

export const DEFAULT_XIAOHONGSHU_AUTOMATION_PROMPTS: CustomPrompt[] = [
    {
        id: 'xiaohongshu-format',
        name: '小红书自动排版',
        description: '按小红书风格生成 5 个标题候选、正文和话题标签',
        prompt: '使用“小红书自动排版”内置流程。可在“小红书自动排版”设置里调整排版规则。',
        outputMode: 'newFile',
        category: 'xiaohongshu',
        enabled: true,
        automationAction: 'xiaohongshu-format',
        createdAt: 0,
        updatedAt: 0
    },
    {
        id: 'xiaohongshu-format-publish',
        name: '排版并发布草稿',
        description: '先自动排版，再保存到小红书草稿箱',
        prompt: '使用“小红书排版并发布草稿”内置流程。可在“小红书自动排版”设置里调整排版规则。',
        outputMode: 'newFile',
        category: 'xiaohongshu',
        enabled: true,
        automationAction: 'xiaohongshu-format-publish',
        createdAt: 0,
        updatedAt: 0
    }
];

// Keyboard Shortcuts
export interface ShortcutBinding {
    actionId: string;
    customPromptId?: string;
    key: string;
    modifiers: ('Ctrl' | 'Alt' | 'Shift' | 'Meta')[];
}

export interface ShortcutSettings {
    enabled: boolean;
    bindings: ShortcutBinding[];
}

// Context Menu
export interface ContextMenuSettings {
    enabled: boolean;
    showBuiltInActions: boolean;
    showCustomPrompts: boolean;
}

// UI Settings
export interface UISettings {
    showStatusBar: boolean;
    confirmBeforeReplace: boolean;
    showTokenCount: boolean;
}

// i18n Settings
export interface I18nSettings {
    language: 'auto' | 'zh-CN' | 'en';
}

export interface XiaohongshuFormattingSettings {
    rules: string;
}

export interface WorkbenchSettings {
    api: ApiSettings;
    images: ImageGenerationSettings;
    videos: VideoGenerationSettings;
    avatars: AvatarGenerationSettings;
    /** 已保存的模型接入档案（通用 / 生图 / 视频） */
    profiles: ModelProfile[];
    /** 每一类默认档案 ID。空值表示该类型未启用。 */
    activeProfile: Record<ModelKind, string>;
    output: OutputSettings;
    backup: BackupSettings;
    claudian: ClaudianSettings;
    customPrompts: CustomPromptSettings;
    shortcuts: ShortcutSettings;
    contextMenu: ContextMenuSettings;
    ui: UISettings;
    publishing: PublishingSettings;
    xiaohongshuFormatting: XiaohongshuFormattingSettings;
    i18n: I18nSettings;
    chat: ChatSettings;
    /** 侧栏中被用户隐藏的分组 ID */
    hiddenCategories: string[];
    /** 分组卡片的用户自定义顺序（分组 ID） */
    categoryOrder: string[];
    /** 笔记处理内置动作的用户自定义顺序（动作类型） */
    builtInOrder: string[];
    /** 被用户隐藏的笔记处理内置动作类型 */
    hiddenBuiltinActions: string[];
    /** 内置动作覆写：动作类型 → 自定义名称/提示词/输出方式，未覆写时用内置默认 */
    builtinActionOverrides: Record<string, BuiltinActionOverride>;
    /** 智能体档案列表；会话历史在所有智能体间共享。 */
    agents: AgentProfile[];
    /** 当前对话选中的智能体 ID。 */
    activeAgent: string;
    /** 自定义编排组：每组是一组有序的智能体引用，可按场景拆分。 */
    chainGroups: AgentChainGroup[];
    /** 当前对话选中的编排组 ID；为空表示单智能体模式。 */
    activeChainGroup: string;
}

/** 单个内置动作的用户覆写项 */
export interface BuiltinActionOverride {
    name?: string;
    prompt?: string;
    outputMode?: 'append' | 'prepend' | 'newFile' | 'replace' | 'selection';
}

// ============ AI Response ============

export interface AIResponse {
    success: boolean;
    content?: string;
    error?: string;
    /** 内部诊断摘要（原始返回截断），仅用于排查，不参与安全错误判定 */
    detail?: string;
    /** 流式请求被用户主动中止（非错误） */
    aborted?: boolean;
    tokensUsed?: {
        prompt: number;
        completion: number;
        total: number;
    };
}

// ============ Action Types ============

export type ActionType = 'summarize' | 'outline' | 'translate' | 'format' | 'mindmap' | 'mermaid' | 'custom';

export interface ActionContext {
    notePath: string;
    noteContent: string;
    noteTitle: string;
    selectedText?: string;
    selectionFrom?: EditorPosition;
    selectionTo?: EditorPosition;
    customPromptId?: string;
    /** 绑定的智能体 ID；为空时走默认模型与默认提示词。 */
    agentId?: string;
    isSelection: boolean;
    variables?: Record<string, string>;
}

export interface EditorPosition {
    line: number;
    ch: number;
}

export interface ActionResult {
    success: boolean;
    output?: string;
    outputPath?: string;
    error?: string;
    timestamp: number;
    tokensUsed?: number;
}

// ============ History ============

export interface HistoryEntry {
    id: string;
    action: ActionType;
    actionName: string;
    notePath: string;
    noteTitle: string;
    timestamp: number;
    success: boolean;
    outputPath?: string;
    isSelection: boolean;
    tokensUsed?: number;
    backupPath?: string;
}

// ============ Batch Processing ============

export interface BatchJob {
    id: string;
    actionType: ActionType;
    customPromptId?: string;
    files: string[];
    completed: string[];
    failed: { path: string; error: string }[];
    status: 'pending' | 'running' | 'completed' | 'cancelled';
    startedAt?: number;
    completedAt?: number;
}

// ============ Default Settings ============

export const DEFAULT_SETTINGS: WorkbenchSettings = {
    api: {
        endpoint: 'https://api.openai.com/v1',
        apiKey: '',
        model: 'gpt-4o-mini',
        timeout: 60,
        headers: {}
    },
    images: { ...DEFAULT_IMAGE_SETTINGS },
    videos: { ...DEFAULT_VIDEO_SETTINGS },
    avatars: { ...DEFAULT_AVATAR_SETTINGS },
    profiles: [],
    activeProfile: { chat: '', image: '', video: '' },
    output: {
        summaryPosition: 'append',
        language: 'auto',
        includeTimestamp: true,
        defaultMindmapFormat: 'markdown'
    },
    backup: {
        enabled: true,
        maxCount: 10,
        useGit: false
    },
    claudian: {
        showButton: true
    },
    customPrompts: {
        prompts: []
    },
    shortcuts: {
        enabled: true,
        bindings: [
            { actionId: 'summarize', key: 'S', modifiers: ['Ctrl', 'Alt'] },
            { actionId: 'translate', key: 'T', modifiers: ['Ctrl', 'Alt'] },
            { actionId: 'mindmap', key: 'M', modifiers: ['Ctrl', 'Alt'] }
        ]
    },
    contextMenu: {
        enabled: true,
        showBuiltInActions: true,
        showCustomPrompts: true
    },
    ui: {
        showStatusBar: true,
        confirmBeforeReplace: true,
        showTokenCount: false
    },
    publishing: DEFAULT_PUBLISHING_SETTINGS,
    xiaohongshuFormatting: {
        rules: DEFAULT_XIAOHONGSHU_FORMATTING_RULES
    },
    i18n: {
        language: 'auto'
    },
    chat: {
        backend: 'model',
        attachNote: true,
        attachSelection: false,
        sessions: [],
        activeSessionId: ''
    },
    hiddenCategories: [],
    categoryOrder: [],
    builtInOrder: [],
    hiddenBuiltinActions: [],
    builtinActionOverrides: {},
    agents: [],
    activeAgent: '',
    chainGroups: [],
    activeChainGroup: ''
};

// ============ Built-in Prompts ============

export const BUILTIN_PROMPTS: Record<string, string> = {    summarize: `请为以下笔记内容生成一个简洁的总结。

要求：
1. 使用无序列表格式，每个要点一行
2. 提取最重要的 3-7 个关键点
3. 保持原文的核心信息和观点
4. 语言简洁，每个要点不超过 50 字

只返回总结内容，不要添加额外说明。`,

    outline: `请为以下笔记内容生成一个层级大纲。

要求：
1. 使用 Markdown 标题格式（##, ###, ####）
2. 层级不超过 4 级
3. 提取主要章节和子章节
4. 每个标题简洁明了

只返回大纲内容，不要添加额外说明。`,

    translate: `请将以下笔记内容翻译。

要求：
1. 保持原文的格式和结构
2. 专有名词保持原文或使用通用译法
3. 保持 Markdown 语法不变
4. 翻译要流畅自然

只返回翻译后的内容，不要添加额外说明。`,

    format: `请对以下笔记内容进行格式优化。

要求：
1. 统一标题层级（避免跳级）
2. 规范列表格式（统一使用 - 或 1.）
3. 优化段落间距
4. 修复明显的格式问题
5. 保持原文内容不变

只返回格式化后的内容，不要添加额外说明。`,

    mindmap: `请基于以下笔记内容生成一个 Markdown 格式的思维导图。

要求：
1. 使用 Markdown 无序列表格式表示层级
2. 根节点是笔记标题或主题
3. 提取主要概念作为一级节点
4. 提取子概念作为二级、三级节点
5. 每个节点文字简洁，不超过 15 字
6. 层级不超过 4 级

示例格式：
- 主题
  - 分支1
    - 子节点1
    - 子节点2
  - 分支2
    - 子节点1

只返回思维导图内容，不要添加额外说明。`,

    mermaid: `请基于以下笔记内容生成一个 Mermaid 格式的思维导图代码。

要求：
1. 使用 Mermaid mindmap 语法
2. 根节点是笔记标题或主题
3. 提取主要概念作为一级节点
4. 提取子概念作为二级、三级节点
5. 每个节点文字简洁，不超过 15 字
6. 使用中文节点名

示例格式：
\`\`\`mermaid
mindmap
  root((主题))
    分支1
      子节点1
      子节点2
    分支2
      子节点1
\`\`\`

只返回 mermaid 代码块，不要添加额外说明。`,

    selection: `请处理以下选中的文本内容。

根据用户的需求进行处理，保持格式和结构。`
};

/**
 * Resolve the effective built-in action prompt: user override wins,
 * otherwise fall back to the built-in default.
 */
export function resolveBuiltinPrompt(
    actionType: string,
    overrides: Record<string, BuiltinActionOverride> | undefined,
    builtin: Record<string, string>
): string {
    const override = overrides?.[actionType]?.prompt;
    if (override) return override;
    return builtin[actionType] || builtin.summarize;
}
