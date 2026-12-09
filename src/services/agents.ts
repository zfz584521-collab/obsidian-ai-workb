/**
 * Agent profiles - pure data model and CRUD helpers.
 *
 * This module must not import obsidian: the logic here is covered by
 * node:test unit tests the same way model-profiles.ts is.
 */

import type { WorkbenchSettings } from '../types';
import type { ModelProfile } from './model-profiles';
import { DEFAULT_SYSTEM_PROMPT, DEFAULT_TEMPERATURE } from '../constants';

export const AGENT_CONTEXT_SCOPES = ['selection', 'note', 'note+selection', 'none'] as const;
export type AgentContextScope = typeof AGENT_CONTEXT_SCOPES[number];

export const AGENT_OUTPUT_MODES = ['append', 'prepend', 'newFile', 'selection'] as const;
export type AgentOutputMode = typeof AGENT_OUTPUT_MODES[number];

export interface AgentProfile {
    id: string;
    name: string;
    description: string;
    /** 绑定的文本模型档案 ID；空字符串表示跟随当前默认 chat 档案。 */
    modelProfileId: string;
    systemPrompt: string;
    /** 0 - 2；非法值回退到服务默认温度。 */
    temperature: number;
    contextScope: AgentContextScope;
    outputMode: AgentOutputMode;
    /** 复用的内置动作 / 模板动作 ID，跨 Agent 共享，不强制归属。 */
    tools: string[];
    enabled: boolean;
    createdAt: number;
    updatedAt: number;
}

export const DEFAULT_AGENT_ID = 'agent-default';

export function agentUid(): string {
    return 'agent_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

export function blankAgent(): AgentProfile {
    const now = Date.now();
    return {
        id: agentUid(),
        name: '',
        description: '',
        modelProfileId: '',
        systemPrompt: '',
        temperature: DEFAULT_TEMPERATURE,
        contextScope: 'note+selection',
        outputMode: 'append',
        tools: [],
        enabled: true,
        createdAt: now,
        updatedAt: now
    };
}

function preset(
    id: string,
    name: string,
    description: string,
    systemPrompt: string,
    tools: string[],
    contextScope: AgentContextScope,
    outputMode: AgentOutputMode,
    temperature: number
): AgentProfile {
    const now = 0;
    return {
        id, name, description, modelProfileId: '', systemPrompt, temperature,
        contextScope, outputMode, tools, enabled: true, createdAt: now, updatedAt: now
    };
}

/** 内置默认助手：承接旧版默认 chat 档案的对话能力，保证向后兼容。 */
export function defaultAssistantAgent(): AgentProfile {
    return {
        ...blankAgent(),
        id: DEFAULT_AGENT_ID,
        name: '默认助手',
        description: '通用文本助手，跟随当前默认文本模型与默认提示词。',
        systemPrompt: DEFAULT_SYSTEM_PROMPT,
        contextScope: 'note+selection',
        outputMode: 'append',
        createdAt: 0,
        updatedAt: 0
    };
}

/** 预置五个编排节点：选题 → 写作 → 配图 → 视频生成 → 发布。 */
export function presetAgents(): AgentProfile[] {
    return [
        preset(
            'agent-topic', '选题',
            '结合当前笔记与目标方向，输出选题角度、备选标题与切入点。',
            '你是选题策划编辑。基于用户提供的笔记与素材，给出 3-5 个可落地的选题方向，每个方向附一句切入角度和备选标题；判断依据要紧扣原文，不杜撰事实。',
            ['summarize', 'outline'],
            'note+selection', 'newFile', 0.8
        ),
        preset(
            'agent-write', '写作',
            '按选题成文，理顺结构、润色语句，删除空话套话。',
            '你是资深撰稿人。按既定选题成文，段落层次清晰，语句通顺克制，去除机械套话与冗余修饰；保留原文事实与数据，不夸大、不杜撰。',
            ['format', 'mindmap'],
            'note+selection', 'append', 0.7
        ),
        preset(
            'agent-image', '配图',
            '按正文要点生成封面与段落配图，并标注回填位置。',
            '你是图文编辑。通读正文，提炼封面图与各段落配图的画面要点，输出配图位置、画面描述与绘图提示词；描述具体到主体、场景、色调与风格。',
            ['wechat-insert-images'],
            'note', 'newFile', 0.7
        ),
        preset(
            'agent-video', '视频生成',
            '按分镜逐段生成口播与画面片段，并合成为长视频。',
            '你是短视频导演。把正文拆成连贯分镜，逐段给出口播文案与画面建议，控制单段时长与节奏；口播口语化、短句为主，适合朗读。',
            ['generate-short-video', 'merge-short-video', 'generate-digital-human'],
            'note', 'newFile', 0.7
        ),
        preset(
            'agent-publish', '发布',
            '清洗正文、整理媒体清单，按平台自适应排版并推送草稿。',
            '你是发布编辑。清洗正文格式，核对标题、封面与媒体清单，按目标平台的排版规范整理成可发布草稿；不改动核心观点与事实。',
            ['xiaohongshu-format'],
            'note', 'newFile', 0.6
        )
    ];
}

function sanitizeAgent(raw: unknown, fallbackNow: number): AgentProfile | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Partial<AgentProfile>;
    if (typeof r.id !== 'string' || !r.id) return null;
    const scope = AGENT_CONTEXT_SCOPES.includes(r.contextScope as AgentContextScope)
        ? r.contextScope as AgentContextScope : 'note+selection';
    const outputMode = AGENT_OUTPUT_MODES.includes(r.outputMode as AgentOutputMode)
        ? r.outputMode as AgentOutputMode : 'append';
    const temperature = typeof r.temperature === 'number' && Number.isFinite(r.temperature)
        ? Math.min(2, Math.max(0, r.temperature)) : DEFAULT_TEMPERATURE;
    return {
        id: r.id,
        name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : '未命名智能体',
        description: typeof r.description === 'string' ? r.description : '',
        modelProfileId: typeof r.modelProfileId === 'string' ? r.modelProfileId : '',
        systemPrompt: typeof r.systemPrompt === 'string' ? r.systemPrompt : '',
        temperature,
        contextScope: scope,
        outputMode,
        tools: Array.isArray(r.tools) ? r.tools.filter((t): t is string => typeof t === 'string') : [],
        enabled: r.enabled !== false,
        createdAt: typeof r.createdAt === 'number' ? r.createdAt : fallbackNow,
        updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : fallbackNow
    };
}

/**
 * 首次加载：旧版本没有 agents 字段时，迁移出默认助手并补入五个预置节点；
 * 已持久化的条目做字段兜底。activeAgent 失效时回退到第一个可用智能体。
 */
export function migrateAgentSettings(settings: WorkbenchSettings, saved: Record<string, unknown> | undefined): void {
    const fallbackNow = Date.now();
    if (!saved || !Array.isArray(saved.agents)) {
        settings.agents = [defaultAssistantAgent(), ...presetAgents()];
        settings.activeAgent = DEFAULT_AGENT_ID;
        return;
    }
    const agents = (saved.agents as unknown[])
        .map(item => sanitizeAgent(item, fallbackNow))
        .filter((a): a is AgentProfile => Boolean(a));
    settings.agents = agents;
    settings.activeAgent = resolveAgent(agents, typeof saved.activeAgent === 'string' ? saved.activeAgent : '')?.id
        ?? agents[0]?.id ?? '';
}

export function getAgent(agents: AgentProfile[], id: string): AgentProfile | undefined {
    return agents.find(a => a.id === id);
}

/** 解析当前选中的智能体；选中项缺失或停用后回退到第一个启用项，再回退到第一项。 */
export function resolveAgent(agents: AgentProfile[], activeId: string): AgentProfile | undefined {
    const selected = getAgent(agents, activeId);
    if (selected && selected.enabled) return selected;
    return agents.find(a => a.enabled) ?? agents[0];
}

export function enabledAgents(agents: AgentProfile[]): AgentProfile[] {
    return agents.filter(a => a.enabled);
}

/** 编排链：按列表顺序取启用节点，上一节点产出作为下一节点输入。 */
export function buildAgentChain(agents: AgentProfile[]): AgentProfile[] {
    return enabledAgents(agents);
}

export function agentModelProfile(agent: AgentProfile, profiles: ModelProfile[]): ModelProfile | undefined {
    if (!agent.modelProfileId) return undefined;
    return profiles.find(p => p.kind === 'chat' && p.id === agent.modelProfileId);
}

export function addAgent(settings: WorkbenchSettings, draft: Partial<Omit<AgentProfile, 'id' | 'createdAt' | 'updatedAt'>>): AgentProfile {
    const now = Date.now();
    const agent: AgentProfile = {
        ...blankAgent(),
        ...draft,
        id: agentUid(),
        tools: Array.isArray(draft.tools) ? [...draft.tools] : [],
        enabled: draft.enabled ?? true,
        createdAt: now,
        updatedAt: now
    };
    settings.agents.push(agent);
    if (!settings.activeAgent) settings.activeAgent = agent.id;
    return agent;
}

export function updateAgent(settings: WorkbenchSettings, id: string, updates: Partial<Omit<AgentProfile, 'id' | 'createdAt'>>): AgentProfile | null {
    const index = settings.agents.findIndex(a => a.id === id);
    if (index === -1) return null;
    const next: AgentProfile = {
        ...settings.agents[index],
        ...updates,
        id,
        updatedAt: Date.now()
    };
    settings.agents[index] = next;
    return next;
}

export function duplicateAgent(settings: WorkbenchSettings, id: string): AgentProfile | null {
    const source = getAgent(settings.agents, id);
    if (!source) return null;
    const now = Date.now();
    const copy: AgentProfile = {
        ...JSON.parse(JSON.stringify(source)),
        id: agentUid(),
        name: source.name + ' 副本',
        tools: [...source.tools],
        enabled: true,
        createdAt: now,
        updatedAt: now
    };
    const index = settings.agents.findIndex(a => a.id === id);
    settings.agents.splice(index + 1, 0, copy);
    return copy;
}

export function removeAgent(settings: WorkbenchSettings, id: string): boolean {
    const index = settings.agents.findIndex(a => a.id === id);
    if (index === -1) return false;
    settings.agents.splice(index, 1);
    if (settings.activeAgent === id) {
        settings.activeAgent = resolveAgent(settings.agents, '')?.id ?? '';
    }
    return true;
}

export function toggleAgent(settings: WorkbenchSettings, id: string, enabled: boolean): void {
    const agent = getAgent(settings.agents, id);
    if (!agent) return;
    agent.enabled = enabled;
    agent.updatedAt = Date.now();
}

/** 上移（delta=-1）或下移（delta=1），越界自动忽略。 */
export function moveAgent(settings: WorkbenchSettings, id: string, delta: -1 | 1): void {
    const index = settings.agents.findIndex(a => a.id === id);
    const target = index + delta;
    if (index === -1 || target < 0 || target >= settings.agents.length) return;
    const [item] = settings.agents.splice(index, 1);
    settings.agents.splice(target, 0, item);
}

// ============ Chain groups ============

/** 编排组：一组有序的智能体引用，可按场景（公众号 / 朋友圈 / 短视频等）拆分。 */
export interface AgentChainGroup {
    id: string;
    name: string;
    description: string;
    agentIds: string[];
    enabled: boolean;
    createdAt: number;
    updatedAt: number;
}

export const DEFAULT_GROUP_ID = 'group-default';

export function groupUid(): string {
    return 'group_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function dedupeIds(ids: string[]): string[] {
    return [...new Set(ids)];
}

function sanitizeGroup(raw: unknown, agents: AgentProfile[], fallbackNow: number): AgentChainGroup | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Partial<AgentChainGroup>;
    if (typeof r.id !== 'string' || !r.id) return null;
    const known = new Set(agents.map(a => a.id));
    const agentIds = Array.isArray(r.agentIds)
        ? dedupeIds(r.agentIds.filter((id): id is string => typeof id === 'string' && known.has(id)))
        : [];
    return {
        id: r.id,
        name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : '未命名编排组',
        description: typeof r.description === 'string' ? r.description : '',
        agentIds,
        enabled: r.enabled !== false,
        createdAt: typeof r.createdAt === 'number' ? r.createdAt : fallbackNow,
        updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : fallbackNow
    };
}

/**
 * 编排组迁移：旧版本没有 chainGroups 时，把当前启用智能体按顺序收成默认编排组；
 * 已持久化的条目清理悬空引用，activeChainGroup 失效时回退到第一个可用组。
 */
export function migrateChainGroups(settings: WorkbenchSettings, saved: Record<string, unknown> | undefined): void {
    const fallbackNow = Date.now();
    if (!saved || !Array.isArray(saved.chainGroups)) {
        settings.chainGroups = [{
            id: DEFAULT_GROUP_ID,
            name: '默认编排',
            description: '按默认顺序串联全部启用智能体。',
            agentIds: settings.agents.filter(a => a.enabled).map(a => a.id),
            enabled: true,
            createdAt: 0,
            updatedAt: 0
        }];
        settings.activeChainGroup = DEFAULT_GROUP_ID;
        return;
    }
    const groups = (saved.chainGroups as unknown[])
        .map(item => sanitizeGroup(item, settings.agents, fallbackNow))
        .filter((g): g is AgentChainGroup => Boolean(g));
    settings.chainGroups = groups;
    settings.activeChainGroup = resolveGroup(groups, typeof saved.activeChainGroup === 'string' ? saved.activeChainGroup : '')?.id
        ?? groups[0]?.id ?? '';
}

export function getGroup(groups: AgentChainGroup[], id: string): AgentChainGroup | undefined {
    return groups.find(g => g.id === id);
}

/** 解析当前选中的编排组；选中项缺失或停用后回退到第一个启用组，再回退到第一项。 */
export function resolveGroup(groups: AgentChainGroup[], activeId: string): AgentChainGroup | undefined {
    const selected = getGroup(groups, activeId);
    if (selected && selected.enabled) return selected;
    return groups.find(g => g.enabled) ?? groups[0];
}

/** 组内节点：按组内顺序解析智能体，过滤悬空引用与停用节点。 */
export function groupNodes(group: AgentChainGroup, agents: AgentProfile[]): AgentProfile[] {
    return group.agentIds
        .map(id => agents.find(a => a.id === id))
        .filter((a): a is AgentProfile => Boolean(a && a.enabled));
}

export function addChainGroup(settings: WorkbenchSettings, draft: Partial<Omit<AgentChainGroup, 'id' | 'createdAt' | 'updatedAt'>>): AgentChainGroup {
    const now = Date.now();
    const group: AgentChainGroup = {
        id: groupUid(),
        name: draft.name?.trim() ?? '',
        description: draft.description?.trim() ?? '',
        agentIds: Array.isArray(draft.agentIds) ? dedupeIds(draft.agentIds) : [],
        enabled: draft.enabled ?? true,
        createdAt: now,
        updatedAt: now
    };
    settings.chainGroups.push(group);
    if (!settings.activeChainGroup) settings.activeChainGroup = group.id;
    return group;
}

export function updateChainGroup(settings: WorkbenchSettings, id: string, updates: Partial<Omit<AgentChainGroup, 'id' | 'createdAt'>>): AgentChainGroup | null {
    const index = settings.chainGroups.findIndex(g => g.id === id);
    if (index === -1) return null;
    const next: AgentChainGroup = {
        ...settings.chainGroups[index],
        ...updates,
        id,
        agentIds: updates.agentIds ? dedupeIds(updates.agentIds) : settings.chainGroups[index].agentIds,
        updatedAt: Date.now()
    };
    settings.chainGroups[index] = next;
    return next;
}

export function duplicateChainGroup(settings: WorkbenchSettings, id: string): AgentChainGroup | null {
    const source = getGroup(settings.chainGroups, id);
    if (!source) return null;
    const now = Date.now();
    const copy: AgentChainGroup = {
        ...JSON.parse(JSON.stringify(source)),
        id: groupUid(),
        name: source.name + ' 副本',
        agentIds: [...source.agentIds],
        enabled: true,
        createdAt: now,
        updatedAt: now
    };
    const index = settings.chainGroups.findIndex(g => g.id === id);
    settings.chainGroups.splice(index + 1, 0, copy);
    return copy;
}

export function removeChainGroup(settings: WorkbenchSettings, id: string): boolean {
    const index = settings.chainGroups.findIndex(g => g.id === id);
    if (index === -1) return false;
    settings.chainGroups.splice(index, 1);
    if (settings.activeChainGroup === id) {
        settings.activeChainGroup = resolveGroup(settings.chainGroups, '')?.id ?? '';
    }
    return true;
}

export function toggleChainGroup(settings: WorkbenchSettings, id: string, enabled: boolean): void {
    const group = getGroup(settings.chainGroups, id);
    if (!group) return;
    group.enabled = enabled;
    group.updatedAt = Date.now();
}

/** 编排组上移（delta=-1）或下移（delta=1），越界自动忽略。 */
export function moveChainGroup(settings: WorkbenchSettings, id: string, delta: -1 | 1): void {
    const index = settings.chainGroups.findIndex(g => g.id === id);
    const target = index + delta;
    if (index === -1 || target < 0 || target >= settings.chainGroups.length) return;
    const [item] = settings.chainGroups.splice(index, 1);
    settings.chainGroups.splice(target, 0, item);
}

export function addChainNode(settings: WorkbenchSettings, groupId: string, agentId: string): void {
    const group = getGroup(settings.chainGroups, groupId);
    if (!group || group.agentIds.includes(agentId)) return;
    group.agentIds.push(agentId);
    group.updatedAt = Date.now();
}

export function removeChainNode(settings: WorkbenchSettings, groupId: string, index: number): void {
    const group = getGroup(settings.chainGroups, groupId);
    if (!group || index < 0 || index >= group.agentIds.length) return;
    group.agentIds.splice(index, 1);
    group.updatedAt = Date.now();
}

/** 组内节点上移（delta=-1）或下移（delta=1），越界自动忽略。 */
export function moveChainNode(settings: WorkbenchSettings, groupId: string, index: number, delta: -1 | 1): void {
    const group = getGroup(settings.chainGroups, groupId);
    if (!group) return;
    const target = index + delta;
    if (index < 0 || index >= group.agentIds.length || target < 0 || target >= group.agentIds.length) return;
    const [node] = group.agentIds.splice(index, 1);
    group.agentIds.splice(target, 0, node);
    group.updatedAt = Date.now();
}
