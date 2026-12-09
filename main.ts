/**
 * AI Workbench - Obsidian Plugin
 * Main entry point
 */

import {
    App,
    Plugin,
    TFile,
    Notice,
    WorkspaceLeaf,
    ItemView,
    MarkdownView,
    Modal,
    Setting,
    setIcon,
    requestUrl,
    MarkdownRenderer
} from 'obsidian';
import { WorkbenchSettings, DEFAULT_SETTINGS, ActionType, HistoryEntry, CustomPrompt, BUILTIN_PROMPTS, BuiltinActionOverride, migrateChatSettings, createChatSession, ChatSession, ApiSettings } from './src/types';
import { AIService } from './src/services/ai';
import {
    migrateModelSettings,
    syncActiveProfileToLegacy,
    activeModel,
    modelConnection,
    type ModelProfile
} from './src/services/model-profiles';
import {
    migrateAgentSettings,
    migrateChainGroups,
    resolveAgent,
    resolveGroup,
    agentModelProfile,
    buildAgentChain,
    getGroup,
    groupNodes,
    type AgentProfile,
    type AgentChainGroup,
    type AgentContextScope
} from './src/services/agents';
import { BackupService } from './src/services/backup';
import { BackupManager } from './src/services/backup-manager';
import { FileService } from './src/services/file';
import { ClaudianService } from './src/services/claudian';
import { CustomPromptsService } from './src/services/custom-prompts';
import { getDefaultSidebarPrompts, withDefaultSidebarPrompts } from './src/services/default-custom-prompts';
import { ShortcutsService } from './src/services/shortcuts';
import { ContextMenuService } from './src/services/context-menu';
import { StatusBarService } from './src/services/status-bar';
import { UndoService } from './src/services/undo';
import { PreviewService } from './src/services/preview';
import { StatisticsService } from './src/services/statistics';
import { HelpService } from './src/services/help';
import { getCategorizedPresets, PRESET_CATEGORIES, PresetCategory } from './src/services/presets';
import { ActionHandler } from './src/actions';
import { WorkbenchSettingTab, CustomPromptModal } from './src/settings';
import { MAX_HISTORY_ENTRIES, DEFAULT_SYSTEM_PROMPT } from './src/constants';
import { WeChatImageWorkflow } from './src/wechat-images/workflow';
import { ImageTaskPreviewService } from './src/wechat-images/task-preview';
import { createImageProvider, createVideoProvider } from './src/services/media-models';
import { createObsidianImageFetch } from './src/wechat-images/obsidian-http';
import {
    AIShortVideoPromptBuilder,
    VideoGenerationWorkflow,
    type VideoBatchResult,
    type ClipCharacterBinding
} from './src/video-generation/workflow';
import type { VideoClip } from './src/video-generation/clips';
import type { VideoAssetRef } from './src/video-generation/merger';
import { AvatarWorkflow, type AvatarCandidate } from './src/digital-human/workflow';
import { createAvatarProvider } from './src/digital-human/avatar-provider';
import type { AvatarSource, VoiceSource } from './src/digital-human/types';
import { mergePublishingSettings } from './src/publishing/defaults';
import {
    PUBLISHING_PLATFORMS,
    PublishingHistoryEntry,
    PublishingPlatform
} from './src/publishing/types';
import { ObsidianContentExtractor } from './src/publishing/obsidian-content';
import { WebhookClient } from './src/publishing/webhook';
import { PublishingAdapterFactory } from './src/publishing/adapters';
import { PublishingService } from './src/publishing/service';
import {
    applyInitialPublishContent,
    createVaultVideoMedia,
    PublishEditorModal,
    PublishModalInitialContent
} from './src/publishing/modal';
import {
    buildXiaohongshuFormattingPrompt,
    DEFAULT_XIAOHONGSHU_FORMATTING_RULES,
    parseXiaohongshuFormattedDraft
} from './src/xiaohongshu/formatting';
import { i18n, t } from './src/i18n';
import { renderTabs, ui } from './src/ui/tabs';

const VIEW_TYPE = 'ai-workbench-view';

type ShortVideoWorkflowFile = {
    path: string;
    extension: string;
    basename: string;
};

export default class AIWorkbenchPlugin extends Plugin {
    settings: WorkbenchSettings;
    private settingsTab: WorkbenchSettingTab;
    private aiService: AIService;
    private backupService: BackupService;
    private backupManager: BackupManager;
    private fileService: FileService;
    private claudianService: ClaudianService;
    private customPromptsService: CustomPromptsService;
    private shortcutsService: ShortcutsService;
    private contextMenuService: ContextMenuService;
    private statusBarService: StatusBarService;
    private undoService: UndoService;
    private previewService: PreviewService;
    private statisticsService: StatisticsService;
    private helpService: HelpService;
    private actionHandler: ActionHandler;
    private weChatImageWorkflow: WeChatImageWorkflow;
    private videoGenerationWorkflow: VideoGenerationWorkflow;
    private avatarWorkflow: AvatarWorkflow;
    private contentExtractor: ObsidianContentExtractor;
    private publishingService: PublishingService;
    private publishingHistory: PublishingHistoryEntry[] = [];
    private history: HistoryEntry[] = [];
    private pendingSave: Promise<void> = Promise.resolve();
    private isProcessing: boolean = false; // Lock to prevent concurrent operations

    async onload() {
        await this.loadSettings();

        // Initialize i18n
        const obsidianLocale = (this.app.vault as any).getConfig?.('locale')?.toString();
        i18n.setLanguage(this.settings.i18n.language, obsidianLocale);

        // Initialize services
        const obsidianFetch = createObsidianImageFetch(requestUrl);
        this.aiService = new AIService(this.settings.api, obsidianFetch);
        this.backupService = new BackupService(this.app, this.settings.backup);
        this.backupManager = new BackupManager(this.app, this.settings.backup);
        this.fileService = new FileService(this.app, this.settings.output);
        this.claudianService = new ClaudianService(this.app);
        this.customPromptsService = new CustomPromptsService(this.settings.customPrompts);
        this.shortcutsService = new ShortcutsService(this.app, this, this.settings.shortcuts);
        this.statusBarService = new StatusBarService(this.app, this);
        this.undoService = new UndoService(this.app, this.backupManager, () => this.history);
        this.previewService = new PreviewService(this.app);
        this.statisticsService = new StatisticsService(this.app, this);
        this.helpService = new HelpService(this.app);
        this.contentExtractor = new ObsidianContentExtractor(this.app);
        this.publishingService = new PublishingService(
            this.settings.publishing,
            new PublishingAdapterFactory(
                new WebhookClient(obsidianFetch),
                obsidianFetch
            ),
            async entries => {
                this.publishingHistory = entries;
                await this.persistSettings();
            },
            ms => new Promise(resolve => setTimeout(resolve, ms)),
            this.publishingHistory
        );
        this.actionHandler = new ActionHandler(
            this.app,
            this.aiService,
            this.backupService,
            this.fileService,
            this.settings
        );
        this.weChatImageWorkflow = new WeChatImageWorkflow(
            this.app,
            this.aiService,
            this.fileService,
            this.statusBarService,
            new ImageTaskPreviewService(this.app),
            this.settings.images,
            value => createImageProvider(value, obsidianFetch)
        );
        this.videoGenerationWorkflow = new VideoGenerationWorkflow(
            this.app,
            this.statusBarService,
            new AIShortVideoPromptBuilder(this.aiService),
            this.settings.videos,
            value => createVideoProvider(value, obsidianFetch),
            MarkdownView,
            this.settings.images,
            value => createImageProvider(value, obsidianFetch)
        );
        this.avatarWorkflow = new AvatarWorkflow(
            this.app,
            this.statusBarService,
            this.settings.avatars,
            value => createAvatarProvider(value, obsidianFetch)
        );

        // Context menu
        this.contextMenuService = new ContextMenuService(
            this.app,
            this,
            this.settings.contextMenu,
            (action, isSelection) => this.executeAction(action, isSelection),
            (id) => this.executeCustomPrompt(id),
            () => this.customPromptsService.getEnabled(),
            (file) => this.executeWeChatImageInsertion(file)
        );

        // Register view
        this.registerView(VIEW_TYPE, (leaf: WorkspaceLeaf) => new WorkbenchView(leaf, this));

        // Add ribbon icon
        this.addRibbonIcon('sparkles', 'AI Workbench', () => {
            this.activateView();
        });

        // Add command to open sidebar
        this.addCommand({
            id: 'open-ai-workbench',
            name: 'Open AI Workbench',
            callback: () => this.activateView()
        });

        this.addCommand({
            id: 'open-draft-publisher',
            name: '发布当前笔记到平台草稿箱',
            callback: () => {
                const platforms = this.getDefaultPublishingPlatforms();
                if (platforms.length === 0) {
                    new Notice('请先在设置中启用并配置至少一个发布平台');
                    return;
                }
                this.openPublishingModal(platforms);
            }
        });

        // Add commands for quick actions
        this.addActionCommands();
        this.addCommand({
            id: 'wechat-insert-images',
            name: '公众号一键插入图片',
            callback: () => this.executeWeChatImageInsertion()
        });
        this.addCommand({
            id: 'prepare-short-video-prompt',
            name: '生成短视频提示词',
            callback: () => this.executeShortVideoPromptGeneration()
        });
        this.addCommand({
            id: 'generate-short-video-image',
            name: '生成短视频图片',
            callback: () => this.executeShortVideoImageGeneration()
        });
        this.addCommand({
            id: 'generate-short-video',
            name: '生成短视频片段',
            callback: () => this.executeShortVideoGeneration()
        });
        this.addCommand({
            id: 'merge-short-video',
            name: '一键合成短视频',
            callback: () => this.executeShortVideoMerge()
        });
        this.addCommand({
            id: 'generate-digital-human',
            name: '生成数字人口播',
            callback: () => this.executeDigitalHuman()
        });

        // Add backup management command
        this.addCommand({
            id: 'manage-backups',
            name: 'Manage Backups',
            callback: () => this.backupManager.showBackupModal()
        });

        // Add undo command
        this.addCommand({
            id: 'undo-last',
            name: 'Undo Last AI Operation',
            callback: () => this.undoService.undoLast()
        });

        // Add import presets command
        this.addCommand({
            id: 'import-presets',
            name: 'Import Preset Prompts',
            callback: () => this.showPresetImportModal()
        });

        // Add custom prompts commands
        this.refreshCustomPromptCommands();

        // Add Claudian commands
        this.addClaudianCommands();

        // Register shortcuts
        this.refreshShortcuts();

        // Register context menu
        this.contextMenuService.register();

        // Init status bar
        this.statusBarService.init(this.settings.ui.showStatusBar);

        // Add settings tab
        this.settingsTab = new WorkbenchSettingTab(this.app, this, obsidianFetch);
        this.addSettingTab(this.settingsTab);

        // Load statistics
        await this.statisticsService.load();

        // Add help commands
        this.addCommand({
            id: 'show-help',
            name: 'Show Help & Tips',
            callback: () => this.helpService.showQuickTips()
        });

        this.addCommand({
            id: 'show-shortcuts',
            name: 'Show Keyboard Shortcuts',
            callback: () => {
                const shortcuts = this.settings.shortcuts.bindings.map(b => ({
                    key: this.shortcutsService.getBindingDisplay(b),
                    action: this.getActionDisplayName(b.actionId, b.customPromptId)
                }));
                this.helpService.showShortcutsHelp(shortcuts);
            }
        });

        this.addCommand({
            id: 'show-stats',
            name: 'Show Usage Statistics',
            callback: () => this.showStatisticsModal()
        });

        console.log('AI Workbench loaded');
    }

    onunload() {
        this.shortcutsService.clearAll();
        console.log('AI Workbench unloaded');
    }

    async loadSettings() {
        const saved = await this.loadData();
        this.publishingHistory = Array.isArray(saved?.publishingHistory)
            ? saved.publishingHistory.slice(0, 50)
            : [];
        this.settings = {
            api: { ...DEFAULT_SETTINGS.api, ...saved?.api },
            images: { ...DEFAULT_SETTINGS.images, ...saved?.images },
            videos: { ...DEFAULT_SETTINGS.videos, ...saved?.videos },
            avatars: { ...DEFAULT_SETTINGS.avatars, ...saved?.avatars },
            profiles: Array.isArray(saved?.profiles) ? saved.profiles as ModelProfile[] : [],
            activeProfile: { ...DEFAULT_SETTINGS.activeProfile, ...(saved?.activeProfile || {}) },
            output: { ...DEFAULT_SETTINGS.output, ...saved?.output },
            backup: { ...DEFAULT_SETTINGS.backup, ...saved?.backup },
            claudian: { ...DEFAULT_SETTINGS.claudian, ...saved?.claudian },
            customPrompts: { ...DEFAULT_SETTINGS.customPrompts, ...saved?.customPrompts },
            shortcuts: { ...DEFAULT_SETTINGS.shortcuts, ...saved?.shortcuts },
            contextMenu: { ...DEFAULT_SETTINGS.contextMenu, ...saved?.contextMenu },
            ui: { ...DEFAULT_SETTINGS.ui, ...saved?.ui },
            publishing: mergePublishingSettings(saved?.publishing),
            xiaohongshuFormatting: {
                ...DEFAULT_SETTINGS.xiaohongshuFormatting,
                ...saved?.xiaohongshuFormatting,
                rules: saved?.xiaohongshuFormatting?.rules?.trim()
                    || DEFAULT_XIAOHONGSHU_FORMATTING_RULES
            },
            i18n: { ...DEFAULT_SETTINGS.i18n, ...saved?.i18n },
            chat: migrateChatSettings(saved?.chat),
            hiddenCategories: Array.isArray(saved?.hiddenCategories) ? saved.hiddenCategories : [],
            categoryOrder: Array.isArray(saved?.categoryOrder) ? saved.categoryOrder : [],
            builtInOrder: Array.isArray(saved?.builtInOrder) ? saved.builtInOrder : [],
            hiddenBuiltinActions: Array.isArray(saved?.hiddenBuiltinActions) ? saved.hiddenBuiltinActions : [],
            builtinActionOverrides: saved?.builtinActionOverrides && typeof saved.builtinActionOverrides === 'object'
                ? saved.builtinActionOverrides : {},
            agents: [],
            activeAgent: typeof saved?.activeAgent === 'string' ? saved.activeAgent : '',
            chainGroups: [],
            activeChainGroup: typeof saved?.activeChainGroup === 'string' ? saved.activeChainGroup : ''
        };
        this.settings.customPrompts.deletedDefaultPromptIds = saved?.customPrompts?.deletedDefaultPromptIds || [];
        this.settings.customPrompts.prompts = withDefaultSidebarPrompts(
            this.settings.customPrompts.prompts,
            this.settings.customPrompts.deletedDefaultPromptIds
        );

        migrateModelSettings(this.settings, Array.isArray(saved?.profiles));
        syncActiveProfileToLegacy(this.settings);
        migrateAgentSettings(this.settings, saved);
        migrateChainGroups(this.settings, saved);
    }

    async saveSettings() {
        syncActiveProfileToLegacy(this.settings);
        await this.persistSettings();
        this.aiService.updateSettings(this.settings.api);
        this.backupService.updateSettings(this.settings.backup);
        this.fileService.updateSettings(this.settings.output);
        this.customPromptsService.updateSettings(this.settings.customPrompts);
        this.shortcutsService.updateSettings(this.settings.shortcuts);
        this.contextMenuService.updateSettings(this.settings.contextMenu);
        this.statusBarService.setEnabled(this.settings.ui.showStatusBar);
        this.weChatImageWorkflow.updateSettings(this.settings.images);
        this.videoGenerationWorkflow?.updateSettings(this.settings.videos);
        this.videoGenerationWorkflow?.updateImageSettings(this.settings.images);
        this.avatarWorkflow?.updateSettings(this.settings.avatars);
        this.publishingService?.updateSettings(this.settings.publishing);
        this.refreshWorkbenchViews();
    }

    private persistSettings(): Promise<void> {
        const data = JSON.parse(JSON.stringify({ ...this.settings, publishingHistory: this.publishingHistory }));
        const save = this.pendingSave.then(() => this.saveData(data));
        this.pendingSave = save.catch(() => {});
        return save;
    }

    private refreshWorkbenchViews(): void {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
            if (leaf.view instanceof WorkbenchView) {
                leaf.view.refreshPublishingControls();
            }
        }
    }

    /**
     * Get services
     */
    getCustomPromptsService(): CustomPromptsService {
        return this.customPromptsService;
    }

    async deleteCustomPrompt(promptId: string): Promise<void> {
        const defaultIds = new Set(getDefaultSidebarPrompts().map(prompt => prompt.id));
        if (defaultIds.has(promptId)) {
            const deleted = new Set(this.settings.customPrompts.deletedDefaultPromptIds || []);
            deleted.add(promptId);
            this.settings.customPrompts.deletedDefaultPromptIds = [...deleted];
        }
        this.customPromptsService.delete(promptId);
        await this.saveSettings();
        this.refreshCustomPromptCommands();
    }

    getShortcutsService(): ShortcutsService {
        return this.shortcutsService;
    }

    getBackupManager(): BackupManager {
        return this.backupManager;
    }

    getUndoService(): UndoService {
        return this.undoService;
    }

    getPreviewService(): PreviewService {
        return this.previewService;
    }

    getStatisticsService(): StatisticsService {
        return this.statisticsService;
    }

    getHelpService(): HelpService {
        return this.helpService;
    }

    getPublishingService(): PublishingService {
        return this.publishingService;
    }

    getAgents(): AgentProfile[] {
        return this.settings.agents;
    }

    getActiveAgent(): AgentProfile | undefined {
        return resolveAgent(this.settings.agents, this.settings.activeAgent);
    }

    selectAgent(id: string): void {
        this.settings.activeAgent = id;
    }

    getChainGroups(): AgentChainGroup[] {
        return this.settings.chainGroups;
    }

    getActiveGroup(): AgentChainGroup | undefined {
        return resolveGroup(this.settings.chainGroups, this.settings.activeChainGroup);
    }

    selectChainGroup(id: string): void {
        this.settings.activeChainGroup = id;
    }

    /** 智能体请求设置：绑定档案优先，未绑定时跟随当前默认 chat 档案。 */
    agentRequestSettings(agent: AgentProfile): ApiSettings {
        const profile = agentModelProfile(agent, this.settings.profiles) ?? activeModel(this.settings, 'chat');
        return { ...modelConnection(profile, 'chat'), temperature: agent.temperature };
    }

    /**
     * 按编排链顺序流转：首节点吃初始输入，其后每个节点以上一节点产出为输入。
     * 指定编排组时按组内节点顺序；未指定则回退到全部启用智能体。停用节点已过滤；任一节点失败即中止后续流转。
     */
    async runAgentChain(
        initial: string,
        onNode: (node: AgentProfile, output: string, index: number, total: number) => void,
        groupId?: string
    ): Promise<{ node: AgentProfile; output: string; error?: string }[]> {
        const group = groupId ? getGroup(this.settings.chainGroups, groupId) : this.getActiveGroup();
        const chain = group ? groupNodes(group, this.settings.agents) : buildAgentChain(this.settings.agents);
        const results: { node: AgentProfile; output: string; error?: string }[] = [];
        let input = initial;
        try {
            for (let i = 0; i < chain.length; i++) {
                const node = chain[i];
                this.aiService.updateSettings(this.agentRequestSettings(node));
                const response = await this.aiService.chat(node.systemPrompt || DEFAULT_SYSTEM_PROMPT, input, {
                    system: node.systemPrompt,
                    temperature: node.temperature
                });
                if (!response.success || !response.content) {
                    const error = response.error || 'AI 处理失败';
                    results.push({ node, output: '', error });
                    onNode(node, '', i, chain.length);
                    break;
                }
                results.push({ node, output: response.content });
                onNode(node, response.content, i, chain.length);
                input = response.content;
            }
        } finally {
            this.aiService.updateSettings(this.settings.api);
        }
        return results;
    }

    /**
     * 供侧栏 AI 对话面板调用：走当前文本模型（兼容端点）对话。
     */
    async chatWithModel(prompt: string, context: string) {
        return this.aiService.chat(prompt, context);
    }

    /** 供侧栏 AI 对话面板调用：流式走当前文本模型对话。 */
    async chatStream(
        prompt: string, context: string, onChunk: (delta: string) => void,
        signal?: AbortSignal, options?: { system?: string; temperature?: number }
    ) {
        return this.aiService.chatStream(prompt, context, onChunk, signal, options);
    }

    /** 仅持久化聊天面板状态（后端选择 / 偏好 / 历史），不触发侧栏重建 */
    async persistChatSettings() {
        await this.persistSettings();
    }

    async openPublishingModal(
        platforms: PublishingPlatform[],
        initialContent?: PublishModalInitialContent
    ): Promise<void> {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== 'md') {
            new Notice('请先打开一篇 Markdown 笔记');
            return;
        }
        const available = platforms.filter(platform =>
            this.isPublishingPlatformConfigured(platform)
        );
        if (available.length === 0) {
            new Notice('所选平台尚未启用或配置完成');
            return;
        }
        const content = applyInitialPublishContent(
            await this.contentExtractor.extract(file),
            initialContent
        );
        new PublishEditorModal(
            this.app,
            content,
            available,
            this.publishingService,
            media => this.contentExtractor.loadMedia(media)
        ).open();
    }

    async formatXiaohongshuDraft(): Promise<void> {
        if (this.isProcessing) {
            new Notice('正在处理中，请稍候...');
            return;
        }

        this.isProcessing = true;
        try {
            const file = this.app.workspace.getActiveFile();
            if (!file || file.extension !== 'md') {
                new Notice('请先打开一篇 Markdown 笔记');
                return;
            }

            const markdown = await this.app.vault.read(file);
            const formatted = await this.createXiaohongshuFormattedText(markdown);
            const newFile = await this.fileService.createNewFile(
                file,
                'xiaohongshu-formatted',
                formatted
            );
            new Notice(`小红书排版完成: ${newFile.path}`);
        } catch (error) {
            new Notice(`小红书排版失败: ${error instanceof Error ? error.message : '未知错误'}`);
        } finally {
            this.isProcessing = false;
        }
    }

    async formatAndPublishXiaohongshuDraft(): Promise<void> {
        if (this.isProcessing) {
            new Notice('正在处理中，请稍候...');
            return;
        }

        this.isProcessing = true;
        try {
            const file = this.app.workspace.getActiveFile();
            if (!file || file.extension !== 'md') {
                new Notice('请先打开一篇 Markdown 笔记');
                return;
            }
            if (!this.isPublishingPlatformConfigured('xiaohongshu')) {
                new Notice('请先配置小红书发布平台');
                this.openPublishingSettings();
                return;
            }

            const markdown = await this.app.vault.read(file);
            const formatted = await this.createXiaohongshuFormattedText(markdown);
            const formattedDraft = parseXiaohongshuFormattedDraft(formatted);
            const extracted = await this.contentExtractor.extract(file);
            const publishContent = {
                ...extracted,
                title: formattedDraft.title,
                titleOptions: formattedDraft.titleOptions,
                bodyMarkdown: formattedDraft.bodyMarkdown,
                tags: formattedDraft.tags.length > 0 ? formattedDraft.tags : extracted.tags
            };

            if (publishContent.cover) {
                publishContent.cover = await this.contentExtractor.loadMedia(publishContent.cover);
            }
            publishContent.images = await Promise.all(
                publishContent.images.map(media => this.contentExtractor.loadMedia(media))
            );
            if (publishContent.video) {
                publishContent.video = await this.contentExtractor.loadMedia(publishContent.video);
            }

            const result = await this.publishingService.publishAll({
                content: publishContent,
                overrides: {},
                platforms: ['xiaohongshu']
            });
            const xiaohongshuResult = result.results.xiaohongshu;
            if (xiaohongshuResult?.success) {
                new Notice('小红书草稿已排版并保存');
            } else {
                new Notice(`小红书草稿保存失败: ${xiaohongshuResult?.error?.message || '未知错误'}`);
            }
        } catch (error) {
            new Notice(`小红书排版并发布失败: ${error instanceof Error ? error.message : '未知错误'}`);
        } finally {
            this.isProcessing = false;
        }
    }

    private async createXiaohongshuFormattedText(markdown: string): Promise<string> {
        const prompt = buildXiaohongshuFormattingPrompt(this.settings.xiaohongshuFormatting.rules);
        this.statusBarService.setProcessing('小红书排版');
        new Notice('正在进行小红书排版...');
        const response = await this.aiService.chat(prompt, markdown);
        if (!response.success || !response.content) {
            this.statusBarService.setError(response.error || '小红书排版失败');
            throw new Error(response.error || '小红书排版失败');
        }
        this.statusBarService.setCompleted(response.tokensUsed?.total);
        return response.content.trim();
    }

    isPublishingPlatformConfigured(platform: PublishingPlatform): boolean {
        const settings = this.settings.publishing.platforms[platform];
        if (!settings.enabled) return false;
        if (settings.connectionType === 'webhook') {
            return Boolean(settings.webhook.url);
        }
        if (platform === 'wechat') {
            return Boolean(settings.official.appId && settings.official.appSecret);
        }
        if (platform === 'youtube') {
            return Boolean(
                settings.official.clientId &&
                settings.official.clientSecret &&
                settings.official.refreshToken
            );
        }
        return false;
    }

    openPublishingSettings(): void {
        this.openWorkbenchSettings('publishing');
    }

    openWorkbenchSettings(section: 'models' | 'agents' | 'publishing'): void {
        this.settingsTab.selectSection(section);
        const setting = (this.app as any).setting;
        setting?.open();
        setting?.openTabById(this.manifest.id);
    }

    private getDefaultPublishingPlatforms(): PublishingPlatform[] {
        const defaults = this.settings.publishing.defaultPlatforms
            .filter(platform => this.isPublishingPlatformConfigured(platform));
        if (defaults.length > 0) return defaults;
        return PUBLISHING_PLATFORMS.filter(platform =>
            this.isPublishingPlatformConfigured(platform)
        );
    }

    private getVideoPublishingPlatforms(): PublishingPlatform[] {
        return this.getDefaultPublishingPlatforms()
            .filter(platform => {
                const settings = this.settings.publishing.platforms[platform];
                return platform === 'youtube' || settings.connectionType === 'webhook';
            });
    }

    /**
     * Show statistics modal
     */
    private showStatisticsModal() {
        const stats = this.statisticsService.getStats();
        const summary = this.statisticsService.getSummary();

        new StatisticsModal(
            this.app,
            stats,
            summary,
            async () => {
                await this.statisticsService.reset();
                new Notice('统计已重置');
            }
        ).open();
    }

    /**
     * Refresh shortcuts
     */
    refreshShortcuts() {
        this.shortcutsService.clearAll();
        this.shortcutsService.registerAll((actionId, customPromptId) => {
            if (actionId === 'wechat-insert-images') {
                this.executeWeChatImageInsertion();
            } else if (actionId === 'prepare-short-video-prompt') {
                this.executeShortVideoPromptGeneration();
            } else if (actionId === 'generate-short-video-image') {
                this.executeShortVideoImageGeneration();
            } else if (actionId === 'generate-short-video') {
                this.executeShortVideoGeneration();
            } else if (actionId === 'merge-short-video') {
                this.executeShortVideoMerge();
            } else if (actionId === 'generate-digital-human') {
                this.executeDigitalHuman();
            } else if (actionId === 'custom' && customPromptId) {
                this.executeCustomPrompt(customPromptId);
            } else {
                this.executeAction(actionId as ActionType);
            }
        });
    }

    /**
     * Add commands for each action
     */
    private addActionCommands() {
        const actions: { id: string; name: string; type: ActionType }[] = [
            { id: 'summarize', name: '总结当前笔记', type: 'summarize' },
            { id: 'outline', name: '生成大纲', type: 'outline' },
            { id: 'translate', name: '翻译笔记', type: 'translate' },
            { id: 'format', name: '格式化笔记', type: 'format' },
            { id: 'mindmap', name: '生成思维导图 (Markdown)', type: 'mindmap' },
            { id: 'mermaid', name: '生成思维导图 (Mermaid)', type: 'mermaid' }
        ];

        for (const action of actions) {
            this.addCommand({
                id: action.id,
                name: action.name,
                callback: () => this.executeAction(action.type)
            });

            // Add selection variant
            this.addCommand({
                id: `${action.id}-selection`,
                name: `${action.name} (选中文字)`,
                editorCheckCallback: (checking, editor) => {
                    const selection = editor.getSelection();
                    if (!selection) return false;
                    if (checking) return true;
                    this.executeAction(action.type, true);
                    return true;
                }
            });
        }
    }

    /**
     * Refresh custom prompt commands
     */
    refreshCustomPromptCommands() {
        const prompts = this.customPromptsService.getEnabled();
        for (const prompt of prompts) {
            this.addCommand({
                id: `custom-${prompt.id}`,
                name: `自定义: ${prompt.name}`,
                callback: () => this.executeCustomPrompt(prompt.id)
            });
        }
    }

    /**
     * Add Claudian-related commands
     */
    private addClaudianCommands() {
        this.addCommand({
            id: 'send-to-claudian',
            name: '发送当前笔记到 Claudian',
            checkCallback: (checking: boolean) => {
                if (!this.claudianService.isAvailable()) return false;
                if (checking) return true;
                this.sendToClaudian();
            }
        });

        this.addCommand({
            id: 'send-selection-to-claudian',
            name: '发送选中文字到 Claudian',
            editorCheckCallback: (checking, editor) => {
                if (!this.claudianService.isAvailable()) return false;
                const selection = editor.getSelection();
                if (!selection) return false;
                if (checking) return true;
                this.sendSelectionToClaudian(selection);
                return true;
            }
        });
    }

    /**
     * Execute an action on the current note
     */
    async executeAction(actionType: ActionType, isSelection: boolean = false): Promise<void> {
        // Prevent concurrent operations
        if (this.isProcessing) {
            new Notice('正在处理中，请稍候...');
            return;
        }

        this.isProcessing = true;

        try {
            const file = this.app.workspace.getActiveFile();
            if (!file) {
                new Notice('没有打开的笔记');
                return;
            }

            if (!(file instanceof TFile)) {
                new Notice('当前文件不是笔记');
                return;
            }

            const content = await this.app.vault.read(file);
            const selectedText = this.getSelectedText();

            if (isSelection && !selectedText) {
                new Notice('请先选中要处理的文字');
                return;
            }

            const context = {
                notePath: file.path,
                noteContent: content,
                noteTitle: file.basename,
                selectedText,
                selectionFrom: isSelection ? this.getSelectionPosition('from') : undefined,
                selectionTo: isSelection ? this.getSelectionPosition('to') : undefined,
                isSelection
            };

            const actionName = this.getActionName(actionType);
            this.statusBarService.setProcessing(actionName);
            new Notice(`正在处理: ${actionName}...`);

            // Check if preview mode is enabled
            const previewMode = this.settings.ui.confirmBeforeReplace;

            // Generate first and apply exactly once after optional confirmation.
            const result = await this.actionHandler.execute(actionType, context, undefined, { previewOnly: true });

            if (result.success && result.output) {
                this.statusBarService.setCompleted(result.tokensUsed);

                if (previewMode) {
                    // Show preview modal
                    this.previewService.showPreview(
                        result.originalContent || content,
                        result.output,
                        actionName,
                        async () => {
                            // User accepted - apply the result
                            const applyResult = await this.actionHandler.applyResult(actionType, context, result.output!);
                            if (applyResult.success) {
                                new Notice(`${actionName} 完成`);
                                this.addToHistory(actionType, actionName, file, applyResult, isSelection);
                                // Record statistics for preview mode
                                await this.statisticsService.recordSuccess(actionName, result.tokensUsed ? {
                                    prompt: 0,
                                    completion: 0,
                                    total: result.tokensUsed
                                } : undefined);
                            }
                        },
                        () => {
                            new Notice('已取消操作');
                        }
                    );
                } else {
                    const applyResult = await this.actionHandler.applyResult(actionType, context, result.output);
                    if (applyResult.success) {
                        new Notice(`${actionName} 完成`);
                        this.addToHistory(actionType, actionName, file, applyResult, isSelection);
                        await this.statisticsService.recordSuccess(actionName, result.tokensUsed ? {
                            prompt: 0,
                            completion: 0,
                            total: result.tokensUsed
                        } : undefined);
                    }
                }
            } else {
                this.statusBarService.setError(result.error || '未知错误');
                new Notice(`操作失败: ${result.error}`);
                await this.statisticsService.recordFailure();
            }
        } finally {
            this.isProcessing = false;
        }
    }

    /**
     * Execute a custom prompt
     */
    async executeCustomPrompt(promptId: string): Promise<void> {
        // Prevent concurrent operations
        if (this.isProcessing) {
            new Notice('正在处理中，请稍候...');
            return;
        }

        const prompt = this.customPromptsService.getById(promptId);
        if (!prompt) {
            new Notice('Prompt 不存在');
            return;
        }
        if (prompt.enabled === false) {
            new Notice('该 Prompt 已关闭');
            return;
        }
        if (prompt.automationAction === 'xiaohongshu-format') {
            await this.formatXiaohongshuDraft();
            return;
        }
        if (prompt.automationAction === 'xiaohongshu-format-publish') {
            await this.formatAndPublishXiaohongshuDraft();
            return;
        }

        this.isProcessing = true;

        try {
            const file = this.app.workspace.getActiveFile();
            if (!file) {
                new Notice('没有打开的笔记');
                return;
            }

            if (!(file instanceof TFile)) {
                new Notice('当前文件不是笔记');
                return;
            }

            const content = await this.app.vault.read(file);
            const selectedText = this.getSelectedText();
            const isSelection = !!selectedText && prompt.outputMode === 'selection';

            const context = {
                notePath: file.path,
                noteContent: content,
                noteTitle: file.basename,
                selectedText,
                selectionFrom: isSelection ? this.getSelectionPosition('from') : undefined,
                selectionTo: isSelection ? this.getSelectionPosition('to') : undefined,
                isSelection
            };

            this.statusBarService.setProcessing(prompt.name);
            new Notice(`正在执行: ${prompt.name}...`);

            const result = await this.actionHandler.execute('custom', context, prompt);

            if (result.success) {
                this.statusBarService.setCompleted(result.tokensUsed);
                new Notice(`${prompt.name} 完成`);
                this.addToHistory('custom', prompt.name, file, result, isSelection);
            } else {
                this.statusBarService.setError(result.error || '未知错误');
                new Notice(`操作失败: ${result.error}`);
            }
        } finally {
            this.isProcessing = false;
        }
    }

    async executeWeChatImageInsertion(file?: TFile): Promise<void> {
        if (this.isProcessing) {
            new Notice('正在处理中，请稍候...');
            return;
        }

        this.isProcessing = true;
        try {
            const result = await this.weChatImageWorkflow.run(file);
            if (result.cancelled) {
                new Notice('已取消公众号配图');
            } else if (result.success) {
                new Notice(
                    `配图完成：成功 ${result.successCount || 0} 张，失败 ${result.failureCount || 0} 张`
                );
            } else {
                new Notice(`配图失败：${result.error || '未知错误'}`);
            }
        } finally {
            this.isProcessing = false;
        }
    }

    async executeShortVideoPromptGeneration(): Promise<void> {
        if (this.isProcessing) {
            new Notice('正在处理中，请稍候...');
            return;
        }

        new VoiceoverModeModal(this.app, voiceover => this.prepareShortVideoPrompt(voiceover)).open();
    }

    private async prepareShortVideoPrompt(voiceover: boolean): Promise<void> {
        if (this.isProcessing) {
            new Notice('正在处理中，请稍候...');
            return;
        }

        this.isProcessing = true;
        try {
            const prepared = await this.videoGenerationWorkflow.preparePrompt(undefined, voiceover);
            const { prompt, file } = prepared;
            if (!prepared.success || !prompt || !file) {
                new Notice(`短视频提示词生成失败：${prepared.error || '未知错误'}`);
                return;
            }
            new ShortVideoPromptModal(
                this.app,
                prompt,
                voiceover,
                editedPrompt => this.writeShortVideoPrompt(editedPrompt, file, voiceover)
            ).open();
        } finally {
            this.isProcessing = false;
        }
    }

    async executeShortVideoImageGeneration(file?: ShortVideoWorkflowFile): Promise<void> {
        if (this.isProcessing) {
            new Notice('正在处理中，请稍候...');
            return;
        }

        this.isProcessing = true;
        try {
            const resolved = await this.videoGenerationWorkflow.resolveClips(file);
            if (!resolved.success || !resolved.clips || !resolved.file) {
                new Notice(`短视频参考图生成失败：${resolved.error || '未知错误'}`);
                return;
            }
            new ClipSelectionModal(
                this.app,
                resolved.clips,
                {
                    title: ui('选择要生成的参考图片段', 'Select clips for reference images'),
                    confirmText: ui('生成参考图', 'Generate images')
                },
                async indices => {
                    this.isProcessing = true;
                    try {
                        const selected = resolved.clips!.filter(clip => indices.includes(clip.index));
                        const result = await this.videoGenerationWorkflow.generateImagesForClips(resolved.file!, selected);
                        this.notifyShortVideoBatch(result, ui('短视频参考图', 'Reference images'));
                    } finally {
                        this.isProcessing = false;
                    }
                }
            ).open();
        } finally {
            this.isProcessing = false;
        }
    }

    private async writeShortVideoPrompt(prompt: string, file?: ShortVideoWorkflowFile, voiceover = false): Promise<void> {
        if (this.isProcessing) {
            new Notice('正在处理中，请稍候...');
            return;
        }

        this.isProcessing = true;
        try {
            const result = await this.videoGenerationWorkflow.writePrompt(prompt, file, voiceover);
            if (result.success) {
                new Notice(voiceover ? '口播视频提示词已写入当前笔记' : '短视频提示词已写入当前笔记');
            } else {
                new Notice(`短视频提示词写入失败：${result.error || '未知错误'}`);
            }
        } finally {
            this.isProcessing = false;
        }
    }

    private async handleGeneratedShortVideo(result: { success: boolean; outputPath?: string; error?: string }): Promise<void> {
        if (result.success) {
            new Notice(`短视频生成完成：${result.outputPath || ''}`);
            if (result.outputPath) {
                const platforms = this.getVideoPublishingPlatforms();
                if (platforms.length > 0) {
                    await this.openPublishingModal(platforms, {
                        video: createVaultVideoMedia(result.outputPath)
                    });
                }
            }
        } else {
            new Notice(`短视频生成失败：${result.error || '未知错误'}`);
        }
    }

    async executeShortVideoGeneration(): Promise<void> {
        if (this.isProcessing) {
            new Notice('正在处理中，请稍候...');
            return;
        }

        this.isProcessing = true;
        try {
            const resolved = await this.videoGenerationWorkflow.resolveClips();
            if (!resolved.success || !resolved.clips || !resolved.file) {
                new Notice(`短视频生成失败：${resolved.error || '未知错误'}`);
                return;
            }
            new ClipCharacterModal(
                this.app,
                resolved.clips,
                resolved.avatarCandidates ?? [],
                resolved.voiceCandidates ?? [],
                this.settings.avatars.defaultAvatarId,
                this.settings.avatars.defaultVoiceId,
                {
                    title: ui('选择要生成的视频片段', 'Select clips to generate'),
                    confirmText: ui('生成视频', 'Generate video')
                },
                {
                    uploadAvatar: file => this.videoGenerationWorkflow.importAsset(file, 'image'),
                    uploadVoice: file => this.videoGenerationWorkflow.importAsset(file, 'audio')
                },
                async (indices, binding) => {
                    this.isProcessing = true;
                    try {
                        const selected = resolved.clips!.filter(clip => indices.includes(clip.index));
                        const result = await this.videoGenerationWorkflow.runForClips(resolved.file!, selected, binding);
                        await this.handleGeneratedShortVideo(result);
                        if ((result.failureCount ?? 0) > 0) {
                            new Notice(ui(`部分片段生成失败：${result.failureCount} 个`, `${result.failureCount} clip(s) failed`));
                        }
                    } finally {
                        this.isProcessing = false;
                    }
                }
            ).open();
        } finally {
            this.isProcessing = false;
        }
    }

    async executeShortVideoMerge(): Promise<void> {
        if (this.isProcessing) {
            new Notice('正在处理中，请稍候...');
            return;
        }

        this.isProcessing = true;
        try {
            const resolved = await this.videoGenerationWorkflow.resolveMergeCandidates();
            if (!resolved.success || !resolved.assets || !resolved.file) {
                new Notice(`短视频合成失败：${resolved.error || '未知错误'}`);
                return;
            }
            new VideoAssetSelectionModal(
                this.app,
                resolved.assets,
                {
                    title: ui('选择要合成的视频片段', 'Select clips to merge'),
                    confirmText: ui('合成长视频', 'Merge video')
                },
                async selected => {
                    this.isProcessing = true;
                    try {
                        const result = await this.videoGenerationWorkflow.mergeClips(resolved.file!, selected);
                        if (result.success) {
                            new Notice(`短视频合成完成：${result.outputPath || ''}`);
                        } else {
                            new Notice(`短视频合成失败：${result.error || '未知错误'}`);
                        }
                    } finally {
                        this.isProcessing = false;
                    }
                }
            ).open();
        } finally {
            this.isProcessing = false;
        }
    }

    async executeDigitalHuman(): Promise<void> {
        if (this.isProcessing) {
            new Notice('正在处理中，请稍候...');
            return;
        }

        this.isProcessing = true;
        try {
            const resolved = await this.avatarWorkflow.resolveCandidates();
            if (!resolved.success || !resolved.candidates || !resolved.file) {
                new Notice(`数字人口播失败：${resolved.error || '未知错误'}`);
                return;
            }
            const fallbackScript = this.getSelectedText() || resolved.markdown || '';
            new DigitalHumanModal(
                this.app,
                resolved.candidates,
                fallbackScript,
                this.settings.avatars.defaultAvatarId,
                this.settings.avatars.defaultVoiceId,
                {
                    title: ui('数字人口播配置', 'Digital human presenter'),
                    confirmText: ui('生成口播视频', 'Generate presenter video')
                },
                async selection => {
                    this.isProcessing = true;
                    try {
                        const result = await this.avatarWorkflow.generate(resolved.file!, selection.avatar, selection.voice, selection.script);
                        if (result.success) {
                            new Notice(`数字人口播完成：${result.outputPath || ''}`);
                            if (result.outputPath) {
                                const platforms = this.getVideoPublishingPlatforms();
                                if (platforms.length > 0) {
                                    await this.openPublishingModal(platforms, { video: createVaultVideoMedia(result.outputPath) });
                                }
                            }
                        } else {
                            new Notice(`数字人口播失败：${result.error || '未知错误'}`);
                        }
                    } finally {
                        this.isProcessing = false;
                    }
                }
            ).open();
        } finally {
            this.isProcessing = false;
        }
    }

    private notifyShortVideoBatch(result: VideoBatchResult, label: string): void {
        if (result.success) {
            const done = result.successCount ?? 0;
            const fail = result.failureCount ?? 0;
            new Notice(
                ui(`${label}完成：成功 ${done}${fail ? `，失败 ${fail}` : ''}`,
                    `${label} done: ${done} succeeded${fail ? `, ${fail} failed` : ''}`)
            );
        } else {
            new Notice(`${label}失败：${result.error || '未知错误'}`);
        }
    }

    /**
     * Get action display name
     */
    getActionDisplayName(actionId: string, customPromptId?: string): string {
        if (actionId === 'custom' && customPromptId) {
            const prompt = this.customPromptsService.getById(customPromptId);
            return prompt?.name || '自定义';
        }

        const names: Record<string, string> = {
            'wechat-insert-images': '公众号一键插入图片',
            'generate-short-video': '生成短视频片段',
            'merge-short-video': '一键合成短视频',
            'generate-digital-human': '生成数字人口播',
            summarize: '总结',
            outline: '大纲',
            translate: '翻译',
            format: '格式化',
            mindmap: '思维导图',
            mermaid: 'Mermaid'
        };
        return names[actionId] || actionId;
    }

    /**
     * Send current note to Claudian
     */
    async sendToClaudian(instruction?: string): Promise<void> {
        const file = this.app.workspace.getActiveFile();
        if (!file) {
            new Notice('没有打开的笔记');
            return;
        }

        if (!(file instanceof TFile)) {
            new Notice('当前文件不是笔记');
            return;
        }

        const selectedText = this.getSelectedText();
        if (selectedText) {
            await this.sendSelectionToClaudian(selectedText, instruction);
        } else {
            await this.claudianService.sendNoteToClaudian(file, instruction);
        }
    }

    /**
     * Send selected text to Claudian
     */
    async sendSelectionToClaudian(selectedText: string, instruction?: string): Promise<void> {
        await this.claudianService.sendSelectionToClaudian(selectedText, instruction);
    }

    /**
     * Show preset import modal
     */
    private showPresetImportModal() {
        new PresetImportModal(
            this.app,
            getCategorizedPresets(),
            async (selectedPresets) => {
                let imported = 0;
                for (const preset of selectedPresets) {
                    this.customPromptsService.add(preset);
                    imported++;
                }
                await this.saveSettings();
                this.refreshCustomPromptCommands();
                new Notice(`已导入 ${imported} 个预设 Prompt`);
            }
        ).open();
    }

    /**
     * Get selected text from active editor
     */
    private getSelectedText(): string | undefined {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view) return undefined;

        const editor = view.editor;
        if (!editor) return undefined;

        const selection = editor.getSelection();
        return selection || undefined;
    }

    /** 用给定文本替换当前编辑器选区；无选区或非笔记视图时返回 false。 */
    replaceSelection(text: string): boolean {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        const editor = view?.editor;
        if (!editor || !editor.getSelection()) return false;
        editor.replaceSelection(text);
        return true;
    }

    private getSelectionPosition(which: 'from' | 'to'): { line: number; ch: number } | undefined {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        return view?.editor.getCursor(which);
    }

    /**
     * Get display name for action
     */
    private getActionName(action: ActionType): string {
        const names: Record<ActionType, string> = {
            summarize: '总结',
            outline: '生成大纲',
            translate: '翻译',
            format: '格式化',
            mindmap: '思维导图',
            mermaid: 'Mermaid 思维导图',
            custom: '自定义处理'
        };
        return names[action] || '处理';
    }

    /**
     * Add entry to history
     */
    private addToHistory(action: ActionType, actionName: string, file: TFile, result: any, isSelection: boolean = false): void {
        const entry: HistoryEntry = {
            id: `history-${Date.now()}`,
            action,
            actionName,
            notePath: file.path,
            noteTitle: file.basename,
            timestamp: Date.now(),
            success: result.success,
            outputPath: result.outputPath,
            isSelection,
            tokensUsed: result.tokensUsed?.total
        };

        this.history.unshift(entry);
        // Limit history to MAX_HISTORY_ENTRIES
        if (this.history.length > MAX_HISTORY_ENTRIES) {
            this.history.pop();
        }
    }

    /**
     * Get history entries
     */
    getHistory(): HistoryEntry[] {
        return this.history;
    }

    /**
     * Check if Claudian is available
     */
    isClaudianAvailable(): boolean {
        return this.claudianService.isAvailable();
    }

    /**
     * Activate sidebar view
     */
    async activateView() {
        const { workspace } = this.app;

        let leaf: WorkspaceLeaf | null = null;
        const leaves = workspace.getLeavesOfType(VIEW_TYPE);

        if (leaves.length > 0) {
            leaf = leaves[0];
        } else {
            leaf = workspace.getRightLeaf(false);
            if (leaf) {
                await leaf.setViewState({ type: VIEW_TYPE, active: true });
            }
        }

        if (leaf) {
            workspace.revealLeaf(leaf);
        }
    }
}

/**
 * Sidebar View
 */
class WorkbenchView extends ItemView {
    private plugin: AIWorkbenchPlugin;
    private noteInfoEl: HTMLElement | null = null;
    private historyListEl: HTMLElement | null = null;
    private publishingContainer: HTMLElement | null = null;
    private selectedPlatforms: Set<PublishingPlatform>;
    private knownDefaults: Set<PublishingPlatform>;
    private tab: 'writing' | 'media' | 'publishing' | 'ai' = 'writing';
    private tabPanel: HTMLElement | null = null;
    private stopLocaleSubscription?: () => void;
    private expandedCategories = new Set(['basic']);

    constructor(leaf: WorkspaceLeaf, plugin: AIWorkbenchPlugin) {
        super(leaf);
        this.plugin = plugin;
        this.selectedPlatforms = new Set(plugin.settings.publishing.defaultPlatforms);
        this.knownDefaults = new Set([...this.selectedPlatforms].filter(platform => plugin.isPublishingPlatformConfigured(platform)));
    }

    getViewType(): string {
        return VIEW_TYPE;
    }

    getDisplayText(): string {
        return 'AI Workbench';
    }

    getIcon(): string {
        return 'sparkles';
    }

    async onOpen(): Promise<void> {
        const container = this.contentEl;
        container.empty();
        container.addClass('ai-workbench');
        const viewContent = this.contentEl.parentElement;
        viewContent?.classList.add('ai-workbench-view-content');
        for (let node: Element | null = this.contentEl.parentElement; node; node = node.parentElement) {
            if (node instanceof HTMLElement && node.classList.contains('workspace-leaf-content')) {
                node.classList.add('ai-workbench-leaf-content');
                break;
            }
        }
        const header = container.createDiv({ cls: 'ai-workbench-header' });
        header.createEl('h2', { text: ui('AI 工作台', 'AI Workbench') });
        const settings = header.createEl('button', {
            cls: 'clickable-icon',
            attr: { 'aria-label': ui('模型设置', 'Model settings') }
        });
        setIcon(settings, 'settings');
        settings.onclick = () => this.plugin.openWorkbenchSettings('models');
        const navigation = container.createDiv({ cls: 'ai-workbench-navigation' });
        const renderNavigation = () => {
            header.querySelector('h2')!.textContent = ui('AI 工作台', 'AI Workbench');
            settings.setAttribute('aria-label', ui('模型设置', 'Model settings'));
            navigation.empty();
            renderTabs(navigation, ui('任务', 'Tasks'), [
                { id: 'writing', label: ui('写作', 'Writing') },
                { id: 'media', label: ui('媒体', 'Media') },
                { id: 'publishing', label: ui('发布', 'Publish') },
                { id: 'ai', label: ui('AI', 'AI') }
            ], this.tab, (tab, panel) => {
                this.tab = tab;
                this.tabPanel = panel;
                this.renderPanel();
            });
        };
        const history = container.createEl('details', { cls: 'ai-workbench-history' });
        const summary = history.createEl('summary', { text: ui('最近操作', 'Recent activity') });
        this.historyListEl = history.createDiv({ cls: 'ai-workbench-history-list' });
        this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.updateDynamicContent()));
        this.registerEvent(this.app.workspace.on('file-open', () => this.updateDynamicContent()));
        this.stopLocaleSubscription?.();
        this.stopLocaleSubscription = i18n.subscribe(() => {
            summary.textContent = ui('最近操作', 'Recent activity');
            renderNavigation();
        });
        renderNavigation();
    }

    private renderPanel(): void {
        if (!this.tabPanel) return;
        const panel = this.tabPanel;
        panel.empty();
        this.publishingContainer = null;
        if (this.tab === 'writing') this.renderWriting(panel);
        if (this.tab === 'media') this.renderMedia(panel);
        if (this.tab === 'ai') this.renderChat(panel);
        if (this.tab === 'publishing') {
            this.publishingContainer = panel.createDiv({ cls: 'ai-workbench-publishing' });
            this.renderPublishingControls();
        }
        this.updateDynamicContent();
    }

    private renderWriting(panel: HTMLElement): void {
        const builtIn: Array<[ActionType, string, string]> = [
            ['summarize', '总结', 'Summarize'],
            ['outline', '大纲', 'Outline'],
            ['translate', '翻译', 'Translate'],
            ['format', '格式化', 'Format'],
            ['mindmap', '思维导图', 'Mind map'],
            ['mermaid', 'Mermaid', 'Mermaid']
        ];
        const builtInOrder = this.plugin.settings.builtInOrder;
        const orderedBuiltIn = [...builtIn].sort((a, b) => {
            const ia = builtInOrder.indexOf(a[0]);
            const ib = builtInOrder.indexOf(b[0]);
            return (ia < 0 ? Number.MAX_SAFE_INTEGER : ia) - (ib < 0 ? Number.MAX_SAFE_INTEGER : ib);
        });
        const hiddenBuiltin = this.plugin.settings.hiddenBuiltinActions;
        const visibleBuiltIn = orderedBuiltIn.filter(([type]) => !hiddenBuiltin.includes(type));
        const hiddenCategories = this.plugin.settings.hiddenCategories;
        const builtinHidden = hiddenCategories.includes('builtin');

        const writingPrompts = this.plugin.getCustomPromptsService().getEnabled()
            .filter(prompt => prompt.automationAction !== 'xiaohongshu-format-publish');
        const groups = this.groupByCategory(writingPrompts);
        const visibleGroups = new Map([...groups].filter(([id]) => !hiddenCategories.includes(id)));
        const templateHeader = panel.createDiv({ cls: 'ai-workbench-template-header' });
        templateHeader.createEl('h3', { text: ui('模板', 'Templates') });
        const newPromptBtn = templateHeader.createEl('button', {
            cls: 'ai-workbench-entry-btn',
            text: ui('新建', 'New')
        });
        newPromptBtn.onclick = () => {
            new CustomPromptModal(this.app, async (prompt) => {
                this.plugin.getCustomPromptsService().add(prompt);
                await this.plugin.saveSettings();
                this.plugin.refreshCustomPromptCommands();
            }).open();
        };
        const importPresetBtn = templateHeader.createEl('button', {
            cls: 'ai-workbench-entry-btn',
            text: ui('导入预设', 'Import presets')
        });
        importPresetBtn.onclick = () => this.plugin['showPresetImportModal']();
        const categories: Record<string, string> = {
            basic: 'Editing', xiaohongshu: 'Xiaohongshu', video: 'Short video', wechat: 'WeChat',
            translate: 'Translation', code: 'Code', other: 'Other', uncategorized: 'Uncategorized'
        };
        const toggleHidden = (categoryId: string) => {
            const list = this.plugin.settings.hiddenCategories;
            const idx = list.indexOf(categoryId);
            if (idx >= 0) list.splice(idx, 1); else list.push(categoryId);
            void this.plugin.saveSettings();
        };

        const groupList = panel.createDiv({ cls: 'ai-workbench-category-list' });

        let dragCard: HTMLElement | null = null;
        groupList.addEventListener('dragstart', event => {
            if ((event.target as HTMLElement).closest('.builtin-action, .draggable-action')) return;
            const card = (event.target as HTMLElement).closest('.ai-workbench-category');
            if (card) { dragCard = card as HTMLElement; card.classList.add('dragging'); }
        });
        groupList.addEventListener('dragend', () => {
            dragCard?.classList.remove('dragging');
            dragCard = null;
        });
        groupList.addEventListener('dragover', event => {
            event.preventDefault();
            if (!dragCard) return;
            const after = this.getDragAfterElement(groupList, event.clientY);
            if (after == null) groupList.appendChild(dragCard);
            else groupList.insertBefore(dragCard, after);
        });
        groupList.addEventListener('drop', event => {
            event.preventDefault();
            this.plugin.settings.categoryOrder = Array.from(groupList.querySelectorAll<HTMLElement>('.ai-workbench-category'))
                .map(el => el.dataset.category ?? '');
            void this.plugin.saveSettings();
        });

        let dragBtn: HTMLButtonElement | null = null;
        panel.addEventListener('dragstart', event => {
            const btn = (event.target as HTMLElement).closest('.draggable-action');
            if (btn) { dragBtn = btn as HTMLButtonElement; btn.classList.add('btn-dragging'); }
        });
        panel.addEventListener('dragend', () => {
            dragBtn?.classList.remove('btn-dragging');
            dragBtn = null;
        });

        // 笔记处理卡片：与模板分组同款，纳入统一模块列表参与卡片级排序
        if (!builtinHidden) {
        const builtinCard = groupList.createEl('details', {
            cls: 'ai-workbench-category ai-workbench-category--builtin'
        });
        builtinCard.dataset.category = 'builtin';
        builtinCard.draggable = true;
        builtinCard.open = true;
        const builtinSummary = builtinCard.createEl('summary', {
            text: ui('笔记处理', 'Note actions'),
            cls: 'ai-workbench-category-header'
        });
        builtinSummary.createSpan({ cls: 'ai-workbench-category-grip', text: '⠿' });
        const manageBtn = builtinSummary.createEl('button', {
            cls: 'ai-workbench-category-eye',
            attr: { title: ui('管理动作', 'Manage actions') }
        });
        setIcon(manageBtn, 'sliders-horizontal');
        manageBtn.onclick = (event: MouseEvent) => {
            event.stopPropagation();
            new BuiltinActionsManageModal(this.app, {
                builtIn,
                overrides: this.plugin.settings.builtinActionOverrides,
                hidden: hiddenBuiltin,
                onEdit: (type, next) => {
                    const overrides = this.plugin.settings.builtinActionOverrides;
                    const clean: BuiltinActionOverride = {};
                    if (next.name?.trim()) clean.name = next.name.trim();
                    if (next.prompt?.trim()) clean.prompt = next.prompt.trim();
                    if (next.outputMode) clean.outputMode = next.outputMode as BuiltinActionOverride['outputMode'];
                    if (Object.keys(clean).length === 0) delete overrides[type];
                    else overrides[type] = clean;
                    void this.plugin.saveSettings();
                },
                onToggleHidden: (type) => {
                    const idx = hiddenBuiltin.indexOf(type);
                    if (idx >= 0) hiddenBuiltin.splice(idx, 1); else hiddenBuiltin.push(type);
                    void this.plugin.saveSettings();
                }
            }).open();
        };
        const eyeBtn = builtinSummary.createEl('button', {
            cls: 'ai-workbench-category-eye',
            attr: { title: ui('隐藏模块', 'Hide module') }
        });
        setIcon(eyeBtn, 'eye-off');
        eyeBtn.onclick = (event: MouseEvent) => {
            event.stopPropagation();
            toggleHidden('builtin');
        };
        const builtinActions = builtinCard.createDiv({ cls: 'ai-workbench-buttons' });

        let dragBuiltin: HTMLButtonElement | null = null;
        builtinActions.addEventListener('dragstart', event => {
            const btn = (event.target as HTMLElement).closest('.builtin-action');
            if (btn) { dragBuiltin = btn as HTMLButtonElement; btn.classList.add('btn-dragging'); }
        });
        builtinActions.addEventListener('dragend', () => {
            dragBuiltin?.classList.remove('btn-dragging');
            dragBuiltin = null;
        });
        builtinActions.addEventListener('dragover', event => {
            event.preventDefault();
            if (!dragBuiltin) return;
            const after = this.getDragAfter(builtinActions, event.clientY, '.builtin-action:not(.btn-dragging)');
            if (after == null) builtinActions.appendChild(dragBuiltin);
            else builtinActions.insertBefore(dragBuiltin, after);
        });
        builtinActions.addEventListener('drop', event => {
            event.preventDefault();
            this.plugin.settings.builtInOrder = Array.from(builtinActions.querySelectorAll<HTMLElement>('.builtin-action'))
                .map(el => el.dataset.action ?? '');
            void this.plugin.saveSettings();
        });

        for (const [type, zh, en] of visibleBuiltIn) {
            const override = this.plugin.settings.builtinActionOverrides[type];
            const btn = this.actionButton(builtinActions, override?.name?.trim() || ui(zh, en), () => this.plugin.executeAction(type, !!this.plugin['getSelectedText']()));
            btn.draggable = true;
            btn.dataset.action = type;
            btn.classList.add('builtin-action');
        }
        }

        const hiddenBuiltinList = orderedBuiltIn.filter(([type]) => hiddenBuiltin.includes(type));
        if (hiddenBuiltinList.length > 0) {
            const tray = panel.createEl('details', { cls: 'ai-workbench-category-tray' });
            tray.createEl('summary', {
                text: ui(`已移除 ${hiddenBuiltinList.length} 个动作`, `Removed ${hiddenBuiltinList.length} actions`),
                cls: 'ai-workbench-category-header'
            });
            const chipRow = tray.createDiv({ cls: 'ai-workbench-buttons' });
            for (const [type, zh, en] of hiddenBuiltinList) {
                const chip = chipRow.createEl('button', {
                    cls: 'ai-workbench-action-btn custom',
                    text: ui(zh, en)
                });
                chip.onclick = () => {
                    const idx = hiddenBuiltin.indexOf(type);
                    if (idx >= 0) hiddenBuiltin.splice(idx, 1);
                    void this.plugin.saveSettings();
                };
            }
        }

        const order = this.plugin.settings.categoryOrder;
        const orderedKeys = [...visibleGroups.keys()].sort((a, b) => {
            const ia = order.indexOf(a);
            const ib = order.indexOf(b);
            return (ia < 0 ? Number.MAX_SAFE_INTEGER : ia) - (ib < 0 ? Number.MAX_SAFE_INTEGER : ib);
        });
        for (const categoryId of orderedKeys) {
            const prompts = visibleGroups.get(categoryId)!;
            const categoryClass = categoryId.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'uncategorized';
            const group = groupList.createEl('details', {
                cls: 'ai-workbench-category ai-workbench-category--' + categoryClass
            });
            group.dataset.category = categoryId;
            group.draggable = true;
            group.open = this.expandedCategories.has(categoryId);
            group.ontoggle = () => {
                if (group.open) this.expandedCategories.add(categoryId);
                else this.expandedCategories.delete(categoryId);
            };
            const category = PRESET_CATEGORIES.find(item => item.id === categoryId);
            const zh = category?.name ?? (categoryId === 'uncategorized' ? '未分类' : categoryId);
            const summary = group.createEl('summary', {
                text: ui(zh, categories[categoryId] ?? categoryId),
                cls: 'ai-workbench-category-header'
            });
            summary.createSpan({ cls: 'ai-workbench-category-grip', text: '⠿' });
            const eyeBtn = summary.createEl('button', {
                cls: 'ai-workbench-category-eye',
                attr: { title: ui('隐藏模块', 'Hide module') }
            });
            setIcon(eyeBtn, 'eye-off');
            eyeBtn.onclick = (event: MouseEvent) => {
                event.stopPropagation();
                toggleHidden(categoryId);
            };
            const actions = group.createDiv({ cls: 'ai-workbench-buttons' });
            actions.addEventListener('dragover', event => {
                event.preventDefault();
                actions.classList.add('drop-over');
                if (!dragBtn) return;
                const after = this.getDragAfterButton(actions, event.clientY);
                if (after == null) actions.appendChild(dragBtn);
                else actions.insertBefore(dragBtn, after);
            });
            actions.addEventListener('dragleave', () => actions.classList.remove('drop-over'));
            actions.addEventListener('drop', event => {
                event.preventDefault();
                actions.classList.remove('drop-over');
                const promptId = dragBtn?.dataset.promptId;
                if (!promptId) return;
                const source = this.plugin.getCustomPromptsService().getById(promptId);
                const sourceCategory = source?.category || 'uncategorized';
                if (sourceCategory !== categoryId) {
                    this.plugin.getCustomPromptsService().update(promptId, { category: categoryId });
                } else {
                    const orderedIds = Array.from(actions.querySelectorAll<HTMLElement>('.draggable-action'))
                        .map(el => el.dataset.promptId ?? '');
                    this.plugin.getCustomPromptsService().reorderCategory(categoryId, orderedIds);
                }
                void this.plugin.saveSettings();
            });
            for (const prompt of prompts) {
                const label = prompt.automationAction === 'xiaohongshu-format'
                    ? ui('小红书自动排版', 'Format Xiaohongshu draft') : prompt.name;
                const btn = this.actionButton(actions, label, () => this.plugin.executeCustomPrompt(prompt.id), 'custom');
                btn.draggable = true;
                btn.dataset.promptId = prompt.id;
                btn.classList.add('draggable-action');
            }
        }
        const hiddenIds = [...groups.keys(), ...(builtinHidden ? ['builtin'] : [])].filter(id => hiddenCategories.includes(id));
        if (hiddenIds.length > 0) {
            const tray = panel.createEl('details', { cls: 'ai-workbench-category-tray' });
            tray.createEl('summary', {
                text: ui(`已隐藏 ${hiddenIds.length} 个模块`, `Hidden ${hiddenIds.length} modules`),
                cls: 'ai-workbench-category-header'
            });
            const chipRow = tray.createDiv({ cls: 'ai-workbench-buttons' });
            for (const id of hiddenIds) {
                const cat = PRESET_CATEGORIES.find(c => c.id === id);
                const label = id === 'builtin' ? ui('笔记处理', 'Note actions') : (cat?.name ?? id);
                const chip = chipRow.createEl('button', {
                    cls: 'ai-workbench-action-btn custom',
                    text: label
                });
                chip.onclick = () => toggleHidden(id);
            }
        }
        if (this.plugin.settings.claudian.showButton && this.plugin.isClaudianAvailable()) {
            panel.createEl('h3', { text: 'Claudian' });
            const actions = panel.createDiv({ cls: 'ai-workbench-buttons' });
            this.actionButton(actions, ui('发送笔记', 'Send note'), () => this.plugin.sendToClaudian());
            this.actionButton(actions, ui('发送并附带指令', 'Send with instructions'), () => this.showInstructionDialog());
        }
    }

    private renderMedia(panel: HTMLElement): void {
        const article = panel.createDiv({ cls: 'ai-workbench-media-section' });
        article.createEl('h3', { text: ui('公众号配图', 'WeChat article images') });
        this.actionButton(article, ui('一键为文章配图', 'Illustrate article'),
            () => this.plugin.executeWeChatImageInsertion(), 'ai-workbench-wechat-images');
        const video = panel.createDiv({ cls: 'ai-workbench-media-section' });
        video.createEl('h3', { text: ui('短视频', 'Short video') });
        const actions = video.createDiv({ cls: 'ai-workbench-media-actions' });
        this.actionButton(actions, ui('生成视频提示词', 'Prepare video prompt'),
            () => this.plugin.executeShortVideoPromptGeneration(), 'ai-workbench-generate-video-prompt');
        this.actionButton(actions, ui('生成参考图', 'Generate reference image'),
            () => this.plugin.executeShortVideoImageGeneration(), 'ai-workbench-generate-video-image');
        this.actionButton(actions, ui('生成短视频片段', 'Generate clips'),
            () => this.plugin.executeShortVideoGeneration(), 'ai-workbench-generate-video');
        this.actionButton(actions, ui('一键合成短视频', 'Merge video'),
            () => this.plugin.executeShortVideoMerge(), 'mod-cta ai-workbench-merge-video');
        const avatar = panel.createDiv({ cls: 'ai-workbench-media-section' });
        avatar.createEl('h3', { text: ui('数字人口播', 'Digital human') });
        const avatarActions = avatar.createDiv({ cls: 'ai-workbench-media-actions' });
        this.actionButton(avatarActions, ui('生成数字人口播', 'Generate presenter video'),
            () => this.plugin.executeDigitalHuman(), 'mod-cta ai-workbench-generate-avatar');
    }

    /**
     * AI 对话面板：选择接入后端，在侧栏内直接对话。
     */
    private renderChat(panel: HTMLElement): void {
        panel.addClass('ai-workbench-chat-panel');
        const chat = this.plugin.settings.chat;
        const getSession = (): ChatSession =>
            chat.sessions.find(s => s.id === chat.activeSessionId) ?? chat.sessions[0];
        const sessionTitle = (s: ChatSession) => s.title || ui('新会话', 'New conversation');

        const switchSession = (id: string) => {
            chat.activeSessionId = id;
            void this.plugin.persistChatSettings();
            resetRetrySnapshot();
            renderLog();
        };
        const createSession = () => {
            const s = createChatSession('');
            chat.sessions.push(s);
            chat.activeSessionId = s.id;
            void this.plugin.persistChatSettings();
            resetRetrySnapshot();
            renderSessionMenu();
            renderLog();
        };
        const renameSession = () => {
            const s = getSession();
            new RenameSessionModal(this.app, sessionTitle(s), (title) => {
                s.title = title.trim();
                s.updatedAt = Date.now();
                void this.plugin.persistChatSettings();
                renderSessionMenu();
            }).open();
        };
        const removeSession = () => {
            if (chat.sessions.length <= 1) {
                new Notice(ui('至少保留一个会话', 'Keep at least one conversation'));
                return;
            }
            if (!window.confirm(ui('确定删除当前会话吗？', 'Delete this conversation?'))) return;
            const idx = chat.sessions.findIndex(s => s.id === chat.activeSessionId);
            chat.sessions.splice(idx, 1);
            chat.activeSessionId = chat.sessions[Math.max(0, idx - 1)].id;
            void this.plugin.persistChatSettings();
            resetRetrySnapshot();
            renderSessionMenu();
            renderLog();
        };

        const applyProfile = (id: string) => {
            this.plugin.settings.activeProfile.chat = id;
            syncActiveProfileToLegacy(this.plugin.settings);
            (this.plugin as unknown as { aiService: AIService }).aiService.updateSettings(this.plugin.settings.api);
            void this.plugin.persistChatSettings();
            renderModelMenu();
        };

        const log = panel.createDiv({ cls: 'ai-workbench-chat-log' });

        const renderBubble = (bubble: HTMLElement, text: string) => {
            bubble.empty();
            const file = this.app.workspace.getActiveFile();
            void MarkdownRenderer.renderMarkdown(text, bubble, file?.path ?? '', this.plugin);
        };

        const appendToNote = async (text: string) => {
            const file = this.app.workspace.getActiveFile();
            if (!file || file.extension !== 'md') {
                new Notice(ui('请先打开一篇 Markdown 笔记', 'Open a Markdown note first.'));
                return;
            }
            await (this.plugin as unknown as { fileService: FileService }).fileService.append(
                file, text, ui('AI 回答', 'AI answer')
            );
            new Notice(ui('已追加到当前笔记', 'Appended to the current note'));
        };

        const replaceSelectionInNote = (text: string) => {
            const file = this.app.workspace.getActiveFile();
            if (!file || file.extension !== 'md') {
                new Notice(ui('请先打开一篇 Markdown 笔记', 'Open a Markdown note first.'));
                return;
            }
            const replaced = (this.plugin as unknown as { replaceSelection: (t: string) => boolean }).replaceSelection(text);
            new Notice(replaced
                ? ui('已替换选区', 'Selection replaced')
                : ui('当前没有选区，请先选中要替换的文字', 'No selection to replace'));
        };

        let lastPrompt = '';
        let lastContext = '';
        const resetRetrySnapshot = () => { lastPrompt = ''; lastContext = ''; };
        let streamController: AbortController | null = null;
        let streaming = false;

        const createBotBubble = (label?: string) => {
            const msg = log.createDiv({ cls: 'ai-workbench-chat-msg is-bot' });
            msg.createDiv({ cls: 'avatar', text: 'AI' });
            const body = msg.createDiv({ cls: 'msg-body' });
            if (label?.trim()) body.createDiv({ cls: 'msg-name', text: label.trim() });
            const bubble = body.createDiv({ cls: 'bubble' });
            log.scrollTop = log.scrollHeight;
            return { msg, body, bubble };
        };

        const attachBotActions = (body: HTMLElement, text: string, opts?: { error?: boolean; aborted?: boolean }) => {
            const actions = body.createDiv({ cls: 'msg-actions' });
            const copyBtn = actions.createEl('button', { cls: 'ghost-btn', text: ui('复制', 'Copy') });
            copyBtn.onclick = () => { void navigator.clipboard?.writeText(text); new Notice(ui('已复制到剪贴板', 'Copied to clipboard')); };
            const appendBtn = actions.createEl('button', { cls: 'ghost-btn', text: ui('追加到笔记', 'Append to note') });
            appendBtn.onclick = () => void appendToNote(text);
            const replaceBtn = actions.createEl('button', { cls: 'ghost-btn', text: ui('替换选区', 'Replace selection') });
            replaceBtn.onclick = () => replaceSelectionInNote(text);
            if (opts?.error || opts?.aborted) {
                const retryBtn = actions.createEl('button', { cls: 'ghost-btn mod-warning', text: ui('重试', 'Retry') });
                retryBtn.onclick = () => void resend();
            }
        };

        const appendMsg = (role: 'user' | 'bot', text: string, opts?: { error?: boolean }, agent?: string) => {
            if (role === 'user') {
                const msg = log.createDiv({ cls: 'ai-workbench-chat-msg is-user' });
                msg.createDiv({ cls: 'avatar', text: ui('我', 'Me') });
                const body = msg.createDiv({ cls: 'msg-body' });
                body.createDiv({ cls: 'bubble' }).textContent = text;
                log.scrollTop = log.scrollHeight;
                return msg;
            }
            const { body, bubble } = createBotBubble(agent);
            if (opts?.error) bubble.classList.add('is-error');
            renderBubble(bubble, text);
            attachBotActions(body, text, opts);
            return body.closest('.ai-workbench-chat-msg') as HTMLElement;
        };

        const recordMessage = (role: 'user' | 'bot', text: string, error = false, agent?: string) => {
            const sess = getSession();
            sess.messages.push({ role, text, timestamp: Date.now(), error, agent });
            if (sess.messages.length > 100) sess.messages = sess.messages.slice(-100);
            sess.updatedAt = Date.now();
            if (!sess.title && role === 'user') sess.title = text.slice(0, 12);
            void this.plugin.persistChatSettings();
        };

        const renderLog = () => {
            log.empty();
            const sess = getSession();
            if (!sess || sess.messages.length === 0) {
                appendMsg('bot', ui('你好，已接入所选后端，可以直接提问。', 'Hi. Connect to the selected backend and ask a question.'));
            } else {
                for (const m of sess.messages) appendMsg(m.role, m.text, { error: !!m.error }, m.agent);
            }
        };
        renderLog();

        const optionsRow = panel.createDiv({ cls: 'ai-workbench-chat-options' });
        const opts = optionsRow.createEl('span');
        const noteLabel = opts.createEl('label');
        const noteCheck = noteLabel.createEl('input', { type: 'checkbox' });
        noteCheck.checked = chat.attachNote;
        noteCheck.onchange = () => {
            chat.attachNote = noteCheck.checked;
            void this.plugin.persistChatSettings();
        };
        noteLabel.appendText(ui('附带当前笔记', 'Attach current note'));
        const selLabel = opts.createEl('label');
        const selCheck = selLabel.createEl('input', { type: 'checkbox' });
        selCheck.checked = chat.attachSelection;
        selCheck.onchange = () => {
            chat.attachSelection = selCheck.checked;
            void this.plugin.persistChatSettings();
        };
        selLabel.appendText(ui('附带选区', 'Attach selection'));
        const newSessionIconBtn = optionsRow.createEl('button', {
            cls: 'ghost-btn',
            attr: { title: ui('新建会话', 'New conversation') }
        });
        setIcon(newSessionIconBtn, 'plus');
        newSessionIconBtn.onclick = () => createSession();
        const clearBtn = optionsRow.createEl('button', { cls: 'ghost-btn', text: ui('清空会话', 'Clear conversation') });
        clearBtn.onclick = () => {
            if (streaming) streamController?.abort();
            const sess = getSession();
            if (!sess || sess.messages.length === 0) return;
            if (!window.confirm(ui('确定清空当前会话记录吗？', 'Clear the current conversation?'))) return;
            sess.messages = [];
            sess.updatedAt = Date.now();
            resetRetrySnapshot();
            void this.plugin.persistChatSettings();
            renderLog();
        };
        const chainBtn = optionsRow.createEl('button', { cls: 'ghost-btn', text: ui('串联编排', 'Run chain') });
        let chaining = false;
        chainBtn.onclick = async () => {
            if (chaining || streaming) return;
            const group = this.plugin.getActiveGroup();
            const chain = group ? groupNodes(group, this.plugin.settings.agents) : buildAgentChain(this.plugin.settings.agents);
            if (chain.length === 0) {
                new Notice(ui('编排组暂无启用节点', 'The chain group has no enabled node'));
                return;
            }
            const sess = getSession();
            const lastUser = [...(sess?.messages ?? [])].reverse().find(m => m.role === 'user')?.text ?? '';
            const initial = input.value.trim() || lastPrompt || lastUser;
            if (!initial) {
                new Notice(ui('请先输入要流转的内容', 'Type the initial content to run the chain'));
                return;
            }
            chaining = true;
            chainBtn.disabled = true;
            appendMsg('user', initial);
            recordMessage('user', initial);
            input.value = '';
            try {
                await this.plugin.runAgentChain(initial, (node, output) => {
                    const { body, bubble } = createBotBubble(node.name);
                    if (output) {
                        renderBubble(bubble, output);
                        attachBotActions(body, output);
                        recordMessage('bot', output, false, node.name);
                    } else {
                        bubble.addClass('is-error');
                        const failed = ui('节点执行失败', 'Node failed');
                        bubble.textContent = failed;
                        attachBotActions(body, failed, { error: true });
                        recordMessage('bot', failed, true, node.name);
                    }
                }, group?.id);
            } finally {
                chaining = false;
                chainBtn.disabled = false;
            }
        };
        const inputZone = panel.createDiv({ cls: 'ai-workbench-chat-input-zone' });

        const input = inputZone.createEl('textarea', {
            cls: 'ai-workbench-chat-input',
            attr: { placeholder: ui('输入消息，回车发送，Shift+回车换行…', 'Type a message, Enter to send…') }
        });
        const autoGrow = () => {
            input.style.height = 'auto';
            input.style.height = Math.min(input.scrollHeight, 160) + 'px';
        };
        input.addEventListener('input', autoGrow);

        // 会话弹层
        const sessionPop = inputZone.createDiv({ cls: 'ai-workbench-chat-pop' });
        const sessionList = sessionPop.createDiv();
        const sessionFoot = sessionPop.createDiv({ cls: 'pop-foot' });
        const sessionNewBtn = sessionFoot.createEl('button', { text: ui('新建', 'New') });
        sessionNewBtn.onclick = () => createSession();
        const sessionRenameBtn = sessionFoot.createEl('button', { text: ui('重命名', 'Rename') });
        sessionRenameBtn.onclick = () => renameSession();
        const sessionRemoveBtn = sessionFoot.createEl('button', { cls: 'mod-warning', text: ui('删除', 'Delete') });
        sessionRemoveBtn.onclick = () => removeSession();

        // 模型档案弹层
        const modelPop = inputZone.createDiv({ cls: 'ai-workbench-chat-pop' });
        const modelList = modelPop.createDiv();

        const renderSessionMenu = () => {
            sessionList.empty();
            for (const s of chat.sessions) {
                const item = sessionList.createEl('div', { cls: 'pop-item' });
                if (s.id === chat.activeSessionId) item.addClass('active');
                item.createSpan({ cls: 'pi-name', text: sessionTitle(s) });
                item.onclick = () => switchSession(s.id);
            }
        };
        const renderModelMenu = () => {
            modelList.empty();
            const profiles = this.plugin.settings.profiles.filter(p => p.kind === 'chat');
            if (profiles.length === 0) {
                const empty = modelList.createDiv({ cls: 'pop-item' });
                empty.createSpan({ cls: 'pi-sub', text: ui('暂无文本模型档案，请在设置中新建。', 'No text model profile; add one in settings.') });
                return;
            }
            for (const p of profiles) {
                const item = modelList.createEl('div', { cls: 'pop-item' });
                if (p.id === this.plugin.settings.activeProfile.chat) item.addClass('active');
                item.createSpan({ cls: 'pi-name', text: p.name?.trim() || p.model || p.id });
                item.onclick = () => applyProfile(p.id);
            }
        };
        const modelFoot = modelPop.createDiv({ cls: 'pop-foot' });
        const manageModelBtn = modelFoot.createEl('button', { text: ui('管理模型档案', 'Manage models') });
        manageModelBtn.onclick = () => this.plugin.openWorkbenchSettings('models');

        // 智能体弹层：共享会话，仅切换绑定模型与人设提示词
        const agentPop = inputZone.createDiv({ cls: 'ai-workbench-chat-pop' });
        const agentListEl = agentPop.createDiv();
        const selectAgent = (id: string) => {
            this.plugin.selectAgent(id);
            void this.plugin.persistChatSettings();
            renderAgentMenu();
            refreshBarLabels();
        };
        const renderAgentMenu = () => {
            agentListEl.empty();
            const agents = this.plugin.settings.agents;
            if (agents.length === 0) {
                const empty = agentListEl.createDiv({ cls: 'pop-item' });
                empty.createSpan({ cls: 'pi-sub', text: ui('暂无智能体，请在设置中新建。', 'No agent; add one in settings.') });
                return;
            }
            for (const a of agents) {
                const item = agentListEl.createEl('div', { cls: 'pop-item' });
                if (!a.enabled) item.addClass('is-disabled');
                if (a.id === this.plugin.settings.activeAgent) item.addClass('active');
                item.createSpan({ cls: 'pi-name', text: a.name });
                const bound = agentModelProfile(a, this.plugin.settings.profiles);
                item.createSpan({ cls: 'pi-sub', text: bound?.name?.trim() || bound?.model || ui('跟随默认模型', 'Default model') });
                if (a.enabled) item.onclick = () => selectAgent(a.id);
            }
        };
        const agentFoot = agentPop.createDiv({ cls: 'pop-foot' });
        const manageAgentBtn = agentFoot.createEl('button', { text: ui('管理智能体…', 'Manage agents') });
        manageAgentBtn.onclick = () => this.plugin.openWorkbenchSettings('agents');

        // 编排组弹层：选择按场景拆分的串联编排组
        const groupPop = inputZone.createDiv({ cls: 'ai-workbench-chat-pop' });
        const groupListEl = groupPop.createDiv();
        const selectGroup = (id: string) => {
            this.plugin.selectChainGroup(id);
            void this.plugin.persistChatSettings();
            renderGroupMenu();
            refreshBarLabels();
        };
        const renderGroupMenu = () => {
            groupListEl.empty();
            const groups = this.plugin.settings.chainGroups;
            if (groups.length === 0) {
                const empty = groupListEl.createDiv({ cls: 'pop-item' });
                empty.createSpan({ cls: 'pi-sub', text: ui('暂无编排组，请在设置中新建。', 'No chain group; add one in settings.') });
                return;
            }
            for (const g of groups) {
                const item = groupListEl.createEl('div', { cls: 'pop-item' });
                if (!g.enabled) item.addClass('is-disabled');
                if (g.id === this.plugin.settings.activeChainGroup) item.addClass('active');
                item.createSpan({ cls: 'pi-name', text: g.name });
                item.createSpan({ cls: 'pi-sub', text: ui('{n} 个节点', '{n} nodes').replace('{n}', String(g.agentIds.length)) });
                if (g.enabled) item.onclick = () => selectGroup(g.id);
            }
        };
        const groupFoot = groupPop.createDiv({ cls: 'pop-foot' });
        const manageGroupBtn = groupFoot.createEl('button', { text: ui('管理编排组…', 'Manage groups') });
        manageGroupBtn.onclick = () => this.plugin.openWorkbenchSettings('agents');

        renderSessionMenu();
        renderModelMenu();
        renderAgentMenu();
        renderGroupMenu();

        const inputBar = inputZone.createDiv({ cls: 'ai-workbench-chat-actions' });
        const agentBtn = inputBar.createEl('button', { cls: 'bar-btn', attr: { title: ui('智能体', 'Agent') } });
        setIcon(agentBtn, 'bot');
        const agentBtnName = agentBtn.createSpan({ cls: 'name' });
        const groupBtn = inputBar.createEl('button', { cls: 'bar-btn', attr: { title: ui('编排组', 'Chain group') } });
        setIcon(groupBtn, 'layers');
        const groupBtnName = groupBtn.createSpan({ cls: 'name' });
        const sessionBtn = inputBar.createEl('button', { cls: 'bar-btn', attr: { title: ui('会话', 'Conversation') } });
        setIcon(sessionBtn, 'messages-square');
        const sessionBtnName = sessionBtn.createSpan({ cls: 'name' });
        const modelBtn = inputBar.createEl('button', { cls: 'bar-btn', attr: { title: ui('模型档案', 'Model profile') } });
        setIcon(modelBtn, 'cpu');
        const modelBtnName = modelBtn.createSpan({ cls: 'name' });
        const refreshBarLabels = () => {
            const activeAgent = this.plugin.getActiveAgent();
            agentBtnName.textContent = activeAgent ? activeAgent.name : ui('默认助手', 'Default');
            const activeGroup = this.plugin.getActiveGroup();
            groupBtnName.textContent = activeGroup ? activeGroup.name : ui('默认编排', 'Default group');
            sessionBtnName.textContent = sessionTitle(getSession());
            const active = activeModel(this.plugin.settings, 'chat');
            modelBtnName.textContent = active ? (active.model || active.name) : ui('未配置', 'None');
            modelBtn.style.display = chat.backend === 'model' ? '' : 'none';
        };
        refreshBarLabels();

        const closePops = () => { sessionPop.classList.remove('open'); modelPop.classList.remove('open'); agentPop.classList.remove('open'); groupPop.classList.remove('open'); };
        agentBtn.onclick = (e) => { e.stopPropagation(); closePops(); agentPop.classList.toggle('open'); };
        groupBtn.onclick = (e) => { e.stopPropagation(); closePops(); groupPop.classList.toggle('open'); };
        sessionBtn.onclick = (e) => { e.stopPropagation(); closePops(); sessionPop.classList.toggle('open'); };
        modelBtn.onclick = (e) => { e.stopPropagation(); closePops(); modelPop.classList.toggle('open'); };
        this.registerDomEvent(document, 'click', (e: MouseEvent) => {
            if (!inputZone.contains(e.target as Node)) closePops();
        });

        const sendBtn = inputBar.createEl('button', { cls: 'mod-cta ai-workbench-chat-send', text: ui('发送', 'Send') });

        const readContext = async (scope: AgentContextScope): Promise<string> => {
            let context = '';
            const selection = (this.plugin as unknown as { getSelectedText?: () => string | undefined }).getSelectedText?.();
            const attachSelection = scope === 'selection' || scope === 'note+selection';
            const attachNote = scope === 'note' || scope === 'note+selection';
            if (attachSelection && selCheck.checked && selection) context += selection;
            const file = this.app.workspace.getActiveFile();
            if (attachNote && noteCheck.checked && file) {
                const content = await this.app.vault.read(file);
                context = context ? context + '\n\n---\n\n' + content : content;
            }
            return context;
        };

        const setStreamingUI = (on: boolean) => {
            streaming = on;
            sendBtn.classList.toggle('is-stop', on);
            sendBtn.textContent = on ? ui('停止', 'Stop') : ui('发送', 'Send');
            sendBtn.disabled = false;
        };

        const submit = async (prompt: string, context: string) => {
            lastPrompt = prompt;
            lastContext = context;
            setStreamingUI(true);
            const activeAgent = this.plugin.getActiveAgent();
            const created = createBotBubble(activeAgent?.name);
            const cursor = created.body.createSpan({ cls: 'stream-cursor' });
            let replyText = '';
            let error = false;
            let aborted = false;
            streamController = new AbortController();
            const ai = (this.plugin as unknown as { aiService: AIService }).aiService;
            let agentApplied = false;
            try {
                if (chat.backend === 'claudian') {
                    await this.plugin.sendSelectionToClaudian(context || prompt, prompt);
                    replyText = ui('已发送到 Claudian，请在其面板查看结果。', 'Sent to Claudian; check its panel for the result.');
                } else {
                    if (activeAgent) {
                        ai.updateSettings(this.plugin.agentRequestSettings(activeAgent));
                        agentApplied = true;
                    }
                    const response = await this.plugin.chatStream(prompt, context, delta => {
                        replyText += delta;
                        created.bubble.textContent = replyText;
                        log.scrollTop = log.scrollHeight;
                    }, streamController.signal, activeAgent
                        ? { system: activeAgent.systemPrompt, temperature: activeAgent.temperature }
                        : undefined);
                    if (response.aborted) aborted = true;
                    else if (response.success && response.content) replyText = response.content;
                    else {
                        replyText = ui('出错了：', 'Error: ') + (response.error || '');
                        if (response.detail) replyText += '\n' + response.detail;
                        error = true;
                    }
                }
            } catch (err) {
                if (streamController.signal.aborted) aborted = true;
                else { error = true; replyText = ui('出错了：', 'Error: ') + (err instanceof Error ? err.message : String(err)); }
            } finally {
                if (agentApplied) ai.updateSettings(this.plugin.settings.api);
                streamController = null;
                cursor.remove();
                setStreamingUI(false);
                if (!replyText) {
                    created.msg.remove();
                } else {
                    if (error) created.bubble.classList.add('is-error');
                    if (aborted) created.bubble.classList.add('is-stopped');
                    renderBubble(created.bubble, replyText);
                    attachBotActions(created.body, replyText, { error, aborted });
                    recordMessage('bot', replyText, error, activeAgent?.name);
                }
            }
        };

        const resend = () => {
            if (lastPrompt && !streaming) void submit(lastPrompt, lastContext);
        };

        const send = async () => {
            if (streaming) { streamController?.abort(); return; }
            const prompt = input.value.trim();
            if (!prompt) return;
            appendMsg('user', prompt);
            recordMessage('user', prompt);
            input.value = '';
            const activeAgent = this.plugin.getActiveAgent();
            const context = await readContext(activeAgent?.contextScope ?? 'note+selection');
            await submit(prompt, context);
        };

        sendBtn.onclick = () => void send();
        input.addEventListener('keydown', (event: KeyboardEvent) => {
            if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void send();
            }
        });
    }

    private actionButton(container: HTMLElement, label: string, run: () => void, cls = ''): HTMLButtonElement {
        const button = container.createEl('button', { cls: 'ai-workbench-action-btn ' + cls, text: label });
        button.disabled = this.app.workspace.getActiveFile()?.extension !== 'md';
        button.onclick = run;
        return button;
    }

    private getDragAfterElement(container: HTMLElement, y: number): Element | null {
        const els = Array.from(container.querySelectorAll<HTMLElement>('.ai-workbench-category:not(.dragging)'));
        let closest: { offset: number; element: Element | null } = { offset: Number.NEGATIVE_INFINITY, element: null };
        for (const el of els) {
            const box = el.getBoundingClientRect();
            const offset = y - box.top;
            if (offset < 0 && offset > closest.offset) closest = { offset, element: el };
        }
        return closest.element;
    }

    private getDragAfterButton(container: HTMLElement, y: number): Element | null {
        return this.getDragAfter(container, y, '.draggable-action:not(.btn-dragging)');
    }

    private getDragAfter(container: HTMLElement, y: number, selector: string): Element | null {
        const els = Array.from(container.querySelectorAll<HTMLElement>(selector));
        let closest: { offset: number; element: Element | null } = { offset: Number.NEGATIVE_INFINITY, element: null };
        for (const el of els) {
            const box = el.getBoundingClientRect();
            const offset = y - box.top;
            if (offset < 0 && offset > closest.offset) closest = { offset, element: el };
        }
        return closest.element;
    }

    private updateDynamicContent(): void {
        const file = this.app.workspace.getActiveFile();
        if (this.noteInfoEl) {
            this.noteInfoEl.setText(file?.extension === 'md' ? file.basename : ui('请打开一篇 Markdown 笔记', 'Open a Markdown note'));
            this.noteInfoEl.title = file?.path ?? '';
        }
        this.tabPanel?.querySelectorAll<HTMLButtonElement>('.ai-workbench-action-btn').forEach(button => {
            button.disabled = file?.extension !== 'md';
        });
        const publish = this.publishingContainer?.querySelector<HTMLButtonElement>('.ai-workbench-publish-button');
        if (publish) publish.disabled = file?.extension !== 'md' || this.selectedPlatforms.size === 0;
        if (this.historyListEl) this.renderHistory(this.historyListEl);
    }

    refreshPublishingControls(): void {
        const enabled = this.plugin.settings.publishing.defaultPlatforms.filter(p => this.plugin.isPublishingPlatformConfigured(p));
        this.selectedPlatforms = new Set([...this.selectedPlatforms].filter(p => this.plugin.isPublishingPlatformConfigured(p)));
        for (const platform of enabled) {
            if (!this.knownDefaults.has(platform)) this.selectedPlatforms.add(platform);
        }
        this.knownDefaults = new Set(enabled);
        this.renderPanel();
    }

    private renderPublishingControls(): void {
        if (!this.publishingContainer) return;
        const container = this.publishingContainer;
        container.empty();
        const header = container.createDiv({ cls: 'ai-workbench-publishing-header' });
        header.createEl('h3', { text: t('publishing.publishToDraft') });
        const settingsButton = header.createEl('button', {
            cls: 'clickable-icon',
            attr: { 'aria-label': t('settings.publishingPlatforms') }
        });
        setIcon(settingsButton, 'settings');
        settingsButton.onclick = () => this.plugin.openPublishingSettings();

        const grid = container.createDiv({ cls: 'ai-workbench-platform-grid' });
        const getPlatformLabel = (platform: PublishingPlatform): string => {
            const keys: Record<PublishingPlatform, string> = {
                wechat: 'platforms.wechat',
                xiaohongshu: 'platforms.xiaohongshu',
                wechatChannels: 'platforms.wechatChannels',
                douyin: 'platforms.douyin',
                x: 'platforms.x',
                youtube: 'platforms.youtube'
            };
            return t(keys[platform]);
        };
        for (const platform of PUBLISHING_PLATFORMS) {
            const configured = this.plugin.isPublishingPlatformConfigured(platform);
            if (!configured) this.selectedPlatforms.delete(platform);
            const selected = configured && this.selectedPlatforms.has(platform);
            const button = grid.createEl('button', {
                cls: [
                    'ai-workbench-platform-option',
                    selected ? 'is-selected' : '',
                    configured ? '' : 'is-disabled'
                ].filter(Boolean).join(' '),
                attr: {
                    'aria-pressed': String(selected),
                    'aria-disabled': String(!configured),
                    'data-platform': platform
                }
            });
            const icon = button.createSpan({ cls: 'ai-workbench-platform-check' });
            setIcon(icon, selected ? 'check' : 'circle');
            const label = getPlatformLabel(platform);
            button.createSpan({ text: label });
            button.addEventListener('click', () => {
                if (!configured) {
                    new Notice(`${label} ${t('settings.platformNotConfigured')}`);
                    this.plugin.openPublishingSettings();
                    return;
                }
                if (selected) {
                    this.selectedPlatforms.delete(platform);
                } else {
                    this.selectedPlatforms.add(platform);
                }
                this.renderPublishingControls();
                this.publishingContainer?.querySelector<HTMLButtonElement>('[data-platform="' + platform + '"]')?.focus();
            });
        }

        const footer = container.createDiv({ cls: 'ai-workbench-publishing-footer' });

        const publishButton = footer.createEl('button', {
            cls: 'mod-cta ai-workbench-publish-button'
        });
        const publishIcon = publishButton.createSpan();
        setIcon(publishIcon, 'send');
        publishButton.createSpan({
            text: ui('编辑并保存草稿', 'Edit and save drafts')
        });
        publishButton.disabled = this.selectedPlatforms.size === 0 || this.app.workspace.getActiveFile()?.extension !== 'md';
        publishButton.addEventListener('click', () => {
            this.plugin.openPublishingModal([...this.selectedPlatforms]);
        });
    }

    private groupByCategory(prompts: CustomPrompt[]): Map<string, CustomPrompt[]> {
        const grouped = new Map<string, CustomPrompt[]>();

        // Initialize all categories in order
        for (const cat of PRESET_CATEGORIES) {
            grouped.set(cat.id, []);
        }
        grouped.set('uncategorized', []);

        // Group prompts
        for (const prompt of prompts) {
            const cat = prompt.category || 'uncategorized';
            if (!grouped.has(cat)) {
                grouped.set(cat, []);
            }
            grouped.get(cat)!.push(prompt);
        }

        // Remove empty categories and return in order
        const result = new Map<string, CustomPrompt[]>();
        for (const [catId, prompts] of grouped) {
            if (prompts.length > 0) {
                result.set(catId, prompts);
            }
        }

        return result;
    }


    private renderHistory(container: HTMLElement) {
        container.empty();
        const history = this.plugin.getHistory();

        if (history.length === 0) {
            container.createEl('p', { text: ui('暂无操作记录', 'No recent activity'), cls: 'muted' });
            return;
        }

        for (const entry of history.slice(0, 5)) {
            const item = container.createDiv({ cls: 'ai-workbench-history-item' });
            const time = new Date(entry.timestamp).toLocaleTimeString(i18n.getLanguage(), {
                hour: '2-digit',
                minute: '2-digit'
            });

            item.createEl('span', { text: time, cls: 'time' });
            item.createEl('span', { text: entry.actionName + (entry.isSelection ? ui('（选区）', ' (selection)') : '') });
            item.createEl('span', { text: entry.noteTitle, cls: 'note' });

            if (entry.success) {
                item.createEl('span', { text: '✓', cls: 'success' });
            } else {
                item.createEl('span', { text: '✗', cls: 'error' });
            }
        }
    }

    private showInstructionDialog() {
        const modal = new InstructionModal(this.app, (instruction) => {
            this.plugin.sendToClaudian(instruction);
        });
        modal.open();
    }

    async onClose() {
        this.stopLocaleSubscription?.();
        this.stopLocaleSubscription = undefined;
        this.tabPanel = this.noteInfoEl = this.historyListEl = this.publishingContainer = null;
    }
}

/**
 * 片段选择弹窗：逐个勾选或全选，批量生成参考图 / 视频。
 */
class ClipSelectionModal extends Modal {
    private selected: Set<number>;

    constructor(
        app: App,
        private clips: VideoClip[],
        private options: { title: string; confirmText: string },
        private onConfirm: (indices: number[]) => void
    ) {
        super(app);
        this.selected = new Set(clips.map(clip => clip.index));
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('ai-workbench-modal');

        contentEl.createEl('h2', { text: this.options.title });
        contentEl.createEl('p', {
            text: ui('勾选需要生成的片段，可逐个选择，也可全选一次生成全部。',
                'Check the clips to generate; pick them individually or select all.'),
            cls: 'setting-item-description'
        });

        const bar = contentEl.createDiv({ cls: 'preset-actions' });
        const allButton = bar.createEl('button', { text: ui('全选', 'Select all') });
        const noneButton = bar.createEl('button', { text: ui('全不选', 'Clear') });

        const list = contentEl.createDiv({ cls: 'preset-categories' });
        const countEl = contentEl.createDiv({ cls: 'preset-count' });

        const updateCount = () => {
            countEl.textContent = ui(`已选择 ${this.selected.size} 个`, `${this.selected.size} selected`);
        };

        const render = () => {
            list.empty();
            for (const clip of this.clips) {
                const item = list.createDiv({
                    cls: 'preset-item' + (this.selected.has(clip.index) ? ' selected' : '')
                });
                const checkbox = item.createEl('input', { type: 'checkbox' });
                checkbox.checked = this.selected.has(clip.index);
                checkbox.addEventListener('change', () => {
                    if (checkbox.checked) {
                        this.selected.add(clip.index);
                    } else {
                        this.selected.delete(clip.index);
                    }
                    item.toggleClass('selected', checkbox.checked);
                    updateCount();
                });

                const info = item.createDiv({ cls: 'preset-info' });
                info.createEl('strong', { text: `片段 ${clip.index + 1}：${clip.title}` });
                info.createEl('p', { text: clip.prompt, cls: 'preset-desc' });
                if (clip.script) {
                    info.createEl('p', {
                        text: ui(`口播：${clip.script}`, `Script: ${clip.script}`),
                        cls: 'preset-desc ai-workbench-clip-script'
                    });
                }
            }
        };

        allButton.addEventListener('click', () => {
            this.clips.forEach(clip => this.selected.add(clip.index));
            render();
            updateCount();
        });
        noneButton.addEventListener('click', () => {
            this.selected.clear();
            render();
            updateCount();
        });

        render();
        updateCount();

        const actions = contentEl.createDiv({ cls: 'modal-button-container' });
        const cancel = actions.createEl('button', { text: t('common.cancel') });
        cancel.addEventListener('click', () => this.close());

        const submit = actions.createEl('button', {
            text: this.options.confirmText,
            cls: 'mod-cta'
        });
        submit.addEventListener('click', () => {
            if (this.selected.size === 0) {
                new Notice(ui('请至少选择一个片段', 'Select at least one clip'));
                return;
            }
            const indices = this.clips
                .filter(clip => this.selected.has(clip.index))
                .map(clip => clip.index);
            this.close();
            this.onConfirm(indices);
        });
    }

    onClose() {
        this.contentEl.empty();
    }
}

/**
 * 已生成视频片段选择弹窗：勾选要合成的片段，按笔记中的先后顺序拼接。
 */
class VideoAssetSelectionModal extends Modal {
    private selected: Set<string>;

    constructor(
        app: App,
        private assets: VideoAssetRef[],
        private options: { title: string; confirmText: string },
        private onConfirm: (assets: VideoAssetRef[]) => void
    ) {
        super(app);
        this.selected = new Set(assets.map(asset => asset.path));
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('ai-workbench-modal');

        contentEl.createEl('h2', { text: this.options.title });
        contentEl.createEl('p', {
            text: ui('勾选需要合成的片段，将按列表顺序拼接为一个长视频。',
                'Check the clips to merge; they are concatenated in list order.'),
            cls: 'setting-item-description'
        });

        const bar = contentEl.createDiv({ cls: 'preset-actions' });
        const allButton = bar.createEl('button', { text: ui('全选', 'Select all') });
        const noneButton = bar.createEl('button', { text: ui('全不选', 'Clear') });

        const list = contentEl.createDiv({ cls: 'preset-categories' });
        const countEl = contentEl.createDiv({ cls: 'preset-count' });

        const updateCount = () => {
            countEl.textContent = ui(`已选择 ${this.selected.size} 个`, `${this.selected.size} selected`);
        };

        const render = () => {
            list.empty();
            for (const asset of this.assets) {
                const item = list.createDiv({
                    cls: 'preset-item' + (this.selected.has(asset.path) ? ' selected' : '')
                });
                const checkbox = item.createEl('input', { type: 'checkbox' });
                checkbox.checked = this.selected.has(asset.path);
                checkbox.addEventListener('change', () => {
                    if (checkbox.checked) {
                        this.selected.add(asset.path);
                    } else {
                        this.selected.delete(asset.path);
                    }
                    item.toggleClass('selected', checkbox.checked);
                    updateCount();
                });

                const info = item.createDiv({ cls: 'preset-info' });
                info.createEl('strong', { text: `片段 ${asset.index + 1}：${asset.name}` });
                info.createEl('p', { text: asset.path, cls: 'preset-desc' });
            }
        };

        allButton.addEventListener('click', () => {
            this.assets.forEach(asset => this.selected.add(asset.path));
            render();
            updateCount();
        });
        noneButton.addEventListener('click', () => {
            this.selected.clear();
            render();
            updateCount();
        });

        render();
        updateCount();

        const actions = contentEl.createDiv({ cls: 'modal-button-container' });
        const cancel = actions.createEl('button', { text: t('common.cancel') });
        cancel.addEventListener('click', () => this.close());

        const submit = actions.createEl('button', {
            text: this.options.confirmText,
            cls: 'mod-cta'
        });
        submit.addEventListener('click', () => {
            if (this.selected.size < 2) {
                new Notice(ui('请至少选择 2 个片段进行合成', 'Select at least two clips to merge'));
                return;
            }
            const picked = this.assets.filter(asset => this.selected.has(asset.path));
            this.close();
            this.onConfirm(picked);
        });
    }

    onClose() {
        this.contentEl.empty();
    }
}

interface DigitalHumanSelection {
    avatar: AvatarSource;
    voice: VoiceSource;
    script: string;
}

/**
 * 数字人口播配置弹窗：选择本人形象照片、克隆声音样本，确认口播文案。
 */
class DigitalHumanModal extends Modal {
    private avatarPath?: string;
    private voicePath?: string;
    private useDefaultAvatar: boolean;
    private useDefaultVoice: boolean;
    private script: string;

    constructor(
        app: App,
        private candidates: AvatarCandidate[],
        fallbackScript: string,
        private defaultAvatarId: string,
        private defaultVoiceId: string,
        private options: { title: string; confirmText: string },
        private onConfirm: (selection: DigitalHumanSelection) => void
    ) {
        super(app);
        this.script = fallbackScript;
        this.useDefaultAvatar = Boolean(defaultAvatarId);
        this.useDefaultVoice = Boolean(defaultVoiceId);
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('ai-workbench-modal');

        contentEl.createEl('h2', { text: this.options.title });
        contentEl.createEl('p', {
            text: ui('选择本人形象照片与声音样本，确认口播文案后生成数字人口播视频。',
                'Pick a portrait photo and voice sample, then confirm the script for the presenter video.'),
            cls: 'setting-item-description'
        });

        const images = this.candidates.filter(candidate => candidate.kind === 'image');
        const audios = this.candidates.filter(candidate => candidate.kind === 'audio');

        this.renderRadioGroup(
            contentEl,
            ui('形象照片', 'Portrait photo'),
            'avatar',
            images,
            this.defaultAvatarId,
            this.useDefaultAvatar,
            path => { this.avatarPath = path; this.useDefaultAvatar = false; },
            () => { this.useDefaultAvatar = true; this.avatarPath = undefined; }
        );

        this.renderRadioGroup(
            contentEl,
            ui('声音样本', 'Voice sample'),
            'voice',
            audios,
            this.defaultVoiceId,
            this.useDefaultVoice,
            path => { this.voicePath = path; this.useDefaultVoice = false; },
            () => { this.useDefaultVoice = true; this.voicePath = undefined; }
        );

        const scriptLabel = contentEl.createEl('label', { text: ui('口播文案', 'Script') });
        scriptLabel.addClass('setting-item-name');
        const scriptInput = contentEl.createEl('textarea', { cls: 'ai-workbench-avatar-script' });
        scriptInput.value = this.script;
        scriptInput.rows = 8;
        scriptInput.addEventListener('input', () => { this.script = scriptInput.value; });

        const actions = contentEl.createDiv({ cls: 'modal-button-container' });
        const cancel = actions.createEl('button', { text: t('common.cancel') });
        cancel.addEventListener('click', () => this.close());

        const submit = actions.createEl('button', {
            text: this.options.confirmText,
            cls: 'mod-cta'
        });
        submit.addEventListener('click', () => {
            if (!this.script.trim()) {
                new Notice(ui('口播文案不能为空', 'Script must not be empty'));
                return;
            }
            if (!this.avatarPath && !this.useDefaultAvatar) {
                new Notice(ui('请选择形象照片或使用默认形象', 'Select a portrait photo or use the default avatar'));
                return;
            }
            if (!this.voicePath && !this.useDefaultVoice) {
                new Notice(ui('请选择声音样本或使用默认音色', 'Select a voice sample or use the default voice'));
                return;
            }
            const avatar: AvatarSource = this.useDefaultAvatar && this.defaultAvatarId
                ? { kind: 'avatarId', avatarId: this.defaultAvatarId }
                : { kind: 'photo', path: this.avatarPath };
            const voice: VoiceSource = this.useDefaultVoice && this.defaultVoiceId
                ? { kind: 'voiceId', voiceId: this.defaultVoiceId }
                : { kind: 'sample', path: this.voicePath };
            this.close();
            this.onConfirm({ avatar, voice, script: this.script.trim() });
        });
    }

    private renderRadioGroup(
        container: HTMLElement,
        label: string,
        group: string,
        items: AvatarCandidate[],
        defaultId: string,
        useDefault: boolean,
        onPickPath: (path: string) => void,
        onPickDefault: () => void
    ): void {
        container.createEl('div', { text: label, cls: 'setting-item-name' });
        const list = container.createDiv({ cls: 'preset-categories' });

        if (defaultId) {
            const item = list.createDiv({ cls: 'preset-item' + (useDefault ? ' selected' : '') });
            const radio = item.createEl('input', { type: 'radio', attr: { name: group } });
            radio.checked = useDefault;
            radio.addEventListener('change', () => { onPickDefault(); markSelected(); });
            const info = item.createDiv({ cls: 'preset-info' });
            info.createEl('strong', { text: ui('使用默认形象/音色 ID', 'Use default ID') });
            info.createEl('p', { text: defaultId, cls: 'preset-desc' });
        }

        for (const candidate of items) {
            const selected = !useDefault && this.pathMatches(group, candidate.path);
            const item = list.createDiv({ cls: 'preset-item' + (selected ? ' selected' : '') });
            const radio = item.createEl('input', { type: 'radio', attr: { name: group } });
            radio.checked = selected;
            radio.addEventListener('change', () => { onPickPath(candidate.path); markSelected(); });
            const info = item.createDiv({ cls: 'preset-info' });
            info.createEl('strong', { text: candidate.name });
            info.createEl('p', { text: candidate.path, cls: 'preset-desc' });
        }

        if (items.length === 0 && !defaultId) {
            list.createEl('p', {
                text: ui('素材目录中暂无此类文件', 'No file of this kind in the asset folder'),
                cls: 'preset-desc'
            });
        }

        const markSelected = () => {
            list.querySelectorAll('.preset-item').forEach(el => el.removeClass('selected'));
            const checked = list.querySelector<HTMLInputElement>('input:checked');
            checked?.closest('.preset-item')?.addClass('selected');
        };
    }

    private pathMatches(group: string, path: string): boolean {
        return group === 'avatar' ? this.avatarPath === path : this.voicePath === path;
    }

    onClose() {
        this.contentEl.empty();
    }
}

/**
 * Simple instruction input modal
 */
class ShortVideoPromptModal extends Modal {
    constructor(
        app: App,
        private prompt: string,
        private voiceover: boolean,
        private onConfirm: (prompt: string) => Promise<void>
    ) {
        super(app);
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('ai-workbench-modal');
        contentEl.createEl('h2', {
            text: this.voiceover
                ? ui('编辑口播视频提示词', 'Edit voiceover video prompt')
                : ui('编辑短视频提示词', 'Edit video prompt')
        });
        contentEl.createEl('p', {
            text: this.voiceover
                ? ui('每个分镜请保留【画面】与【口播】；口播文案需与文章全文对应。确认后写入笔记。',
                    'Keep 【画面】 and 【口播】 for each shot; the script must match the article. Confirm to write to the note.')
                : ui('确认后将提示词写入发起操作的笔记。', 'Confirm to write the prompt to the original note.'),
            cls: 'setting-item-description'
        });

        const textarea = contentEl.createEl('textarea');
        textarea.value = this.prompt;
        textarea.rows = 14;
        textarea.setAttribute('aria-label', ui('短视频提示词', 'Video prompt'));
        textarea.style.width = '100%';
        textarea.style.minHeight = '260px';

        const actions = contentEl.createDiv({ cls: 'modal-button-container' });
        const cancel = actions.createEl('button', { text: t('common.cancel') });
        cancel.addEventListener('click', () => this.close());

        const submit = actions.createEl('button', {
            text: ui('写入笔记', 'Write to note'),
            cls: 'mod-cta'
        });
        submit.addEventListener('click', async () => {
            const value = textarea.value.trim();
            if (!value) {
                new Notice(ui('视频提示词不能为空', 'The video prompt is empty.'));
                return;
            }
            submit.disabled = true;
            this.close();
            await this.onConfirm(value);
        });
    }

    onClose() {
        this.contentEl.empty();
    }
}

/** 生成提示词前选择视频类型：口播视频（带对应口播文案）或纯画面视频（BGM）。 */
class VoiceoverModeModal extends Modal {
    private voiceover = true;

    constructor(
        app: App,
        private onConfirm: (voiceover: boolean) => Promise<void>
    ) {
        super(app);
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('ai-workbench-modal');
        contentEl.createEl('h2', { text: ui('选择视频类型', 'Select video type') });
        contentEl.createEl('p', {
            text: ui('口播视频需要为每个分镜配与文章对应的口播文案；纯画面视频以配乐和 BGM 为主，不需要口播。',
                'A voiceover video pairs each shot with a matching script; a picture-only video uses music and BGM without narration.'),
            cls: 'setting-item-description'
        });

        const options = [
            {
                value: true,
                title: ui('口播视频', 'Voiceover video'),
                desc: ui('每段画面配对应的口播文案，承接全文逻辑', 'Each shot has a matching narration following the article')
            },
            {
                value: false,
                title: ui('纯画面视频（BGM）', 'Picture-only video (BGM)'),
                desc: ui('只有画面与配乐，不生成口播文案', 'Visuals and music only, no narration')
            }
        ];

        const list = contentEl.createDiv({ cls: 'preset-categories' });
        const items: HTMLElement[] = [];
        for (const option of options) {
            const item = list.createDiv({ cls: 'preset-item' });
            const radio = item.createEl('input', { type: 'radio', attr: { name: 'video-type' } });
            radio.checked = this.voiceover === option.value;
            radio.addEventListener('change', () => {
                this.voiceover = option.value;
                items.forEach(el => el.removeClass('selected'));
                item.addClass('selected');
            });
            const info = item.createDiv({ cls: 'preset-info' });
            info.createEl('strong', { text: option.title });
            info.createEl('p', { text: option.desc, cls: 'preset-desc' });
            items.push(item);
        }
        items[0]?.addClass('selected');

        const actions = contentEl.createDiv({ cls: 'modal-button-container' });
        const cancel = actions.createEl('button', { text: t('common.cancel') });
        cancel.addEventListener('click', () => this.close());

        const submit = actions.createEl('button', {
            text: ui('下一步', 'Next'),
            cls: 'mod-cta'
        });
        submit.addEventListener('click', async () => {
            submit.disabled = true;
            this.close();
            await this.onConfirm(this.voiceover);
        });
    }

    onClose() {
        this.contentEl.empty();
    }
}

type AvatarSelection =
    | { mode: 'none' }
    | { mode: 'photo'; path: string }
    | { mode: 'avatarId'; id: string };

type VoiceSelection =
    | { mode: 'none' }
    | { mode: 'sample'; path: string }
    | { mode: 'voiceId'; id: string };

/**
 * 视频片段生成弹窗：选择绑定的人物形象与音色（跨片段保持一致），勾选要生成的片段。
 * 形象 / 音色可从笔记素材选取、使用默认 ID，或从本地上传写入素材目录。
 */
class ClipCharacterModal extends Modal {
    private selected: Set<number>;
    private avatarCandidates: AvatarCandidate[];
    private voiceCandidates: AvatarCandidate[];
    private avatarSelection: AvatarSelection;
    private voiceSelection: VoiceSelection;

    constructor(
        app: App,
        private clips: VideoClip[],
        avatarCandidates: AvatarCandidate[],
        voiceCandidates: AvatarCandidate[],
        private defaultAvatarId: string,
        private defaultVoiceId: string,
        private options: { title: string; confirmText: string },
        private uploads: {
            uploadAvatar: (file: { name: string; data: ArrayBuffer }) => Promise<AvatarCandidate>;
            uploadVoice: (file: { name: string; data: ArrayBuffer }) => Promise<AvatarCandidate>;
        },
        private onConfirm: (indices: number[], binding: ClipCharacterBinding) => Promise<void>
    ) {
        super(app);
        this.selected = new Set(clips.map(clip => clip.index));
        this.avatarCandidates = [...avatarCandidates];
        this.voiceCandidates = [...voiceCandidates];
        this.avatarSelection = defaultAvatarId
            ? { mode: 'avatarId', id: defaultAvatarId }
            : { mode: 'none' };
        this.voiceSelection = defaultVoiceId
            ? { mode: 'voiceId', id: defaultVoiceId }
            : { mode: 'none' };
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('ai-workbench-modal');

        contentEl.createEl('h2', { text: this.options.title });
        contentEl.createEl('p', {
            text: ui('绑定的形象与音色会应用到本次所有片段，保证跨片段人物与声音一致。',
                'The chosen avatar and voice apply to every clip so the person and voice stay consistent.'),
            cls: 'setting-item-description'
        });

        this.renderCharacterSection(
            contentEl,
            ui('人物形象', 'Avatar'),
            'avatar',
            this.avatarCandidates,
            this.defaultAvatarId,
            'image',
            'image/*'
        );

        this.renderCharacterSection(
            contentEl,
            ui('声音音色', 'Voice'),
            'voice',
            this.voiceCandidates,
            this.defaultVoiceId,
            'audio',
            'audio/*'
        );

        const bar = contentEl.createDiv({ cls: 'preset-actions' });
        const allButton = bar.createEl('button', { text: ui('全选', 'Select all') });
        const noneButton = bar.createEl('button', { text: ui('全不选', 'Clear') });
        const countEl = contentEl.createDiv({ cls: 'preset-count' });

        const list = contentEl.createDiv({ cls: 'preset-categories' });
        const updateCount = () => {
            countEl.textContent = ui(`已选择 ${this.selected.size} 个片段`, `${this.selected.size} clip(s) selected`);
        };

        const renderClips = () => {
            list.empty();
            for (const clip of this.clips) {
                const item = list.createDiv({
                    cls: 'preset-item' + (this.selected.has(clip.index) ? ' selected' : '')
                });
                const checkbox = item.createEl('input', { type: 'checkbox' });
                checkbox.checked = this.selected.has(clip.index);
                checkbox.addEventListener('change', () => {
                    if (checkbox.checked) this.selected.add(clip.index);
                    else this.selected.delete(clip.index);
                    item.toggleClass('selected', checkbox.checked);
                    updateCount();
                });
                const info = item.createDiv({ cls: 'preset-info' });
                info.createEl('strong', { text: `片段 ${clip.index + 1}：${clip.title}` });
                info.createEl('p', { text: clip.prompt, cls: 'preset-desc' });
                if (clip.script) {
                    info.createEl('p', {
                        text: ui(`口播：${clip.script}`, `Script: ${clip.script}`),
                        cls: 'preset-desc ai-workbench-clip-script'
                    });
                }
            }
        };

        allButton.addEventListener('click', () => {
            this.clips.forEach(clip => this.selected.add(clip.index));
            renderClips();
            updateCount();
        });
        noneButton.addEventListener('click', () => {
            this.selected.clear();
            renderClips();
            updateCount();
        });

        renderClips();
        updateCount();

        const actions = contentEl.createDiv({ cls: 'modal-button-container' });
        const cancel = actions.createEl('button', { text: t('common.cancel') });
        cancel.addEventListener('click', () => this.close());

        const submit = actions.createEl('button', {
            text: this.options.confirmText,
            cls: 'mod-cta'
        });
        submit.addEventListener('click', async () => {
            if (this.selected.size === 0) {
                new Notice(ui('请至少选择一个片段', 'Select at least one clip'));
                return;
            }
            const binding: ClipCharacterBinding = {};
            if (this.avatarSelection.mode === 'photo') {
                binding.avatar = { kind: 'photo', path: this.avatarSelection.path };
            } else if (this.avatarSelection.mode === 'avatarId') {
                binding.avatar = { kind: 'avatarId', avatarId: this.avatarSelection.id };
            }
            if (this.voiceSelection.mode === 'sample') {
                binding.voice = { kind: 'sample', path: this.voiceSelection.path };
            } else if (this.voiceSelection.mode === 'voiceId') {
                binding.voice = { kind: 'voiceId', voiceId: this.voiceSelection.id };
            }
            const indices = this.clips
                .filter(clip => this.selected.has(clip.index))
                .map(clip => clip.index);
            submit.disabled = true;
            this.close();
            await this.onConfirm(indices, binding);
        });
    }

    private renderCharacterSection(
        container: HTMLElement,
        label: string,
        group: string,
        candidates: AvatarCandidate[],
        defaultId: string,
        kind: 'image' | 'audio',
        accept: string
    ): void {
        const section = container.createDiv({ cls: 'ai-workbench-character-section' });
        const head = section.createDiv({ cls: 'setting-item-name' });
        head.setText(label);

        const uploadInput = section.createEl('input', {
            type: 'file',
            attr: { accept, hidden: true }
        });
        const uploadButton = section.createEl('button', {
            text: kind === 'image' ? ui('上传形象照片', 'Upload photo') : ui('上传声音样本', 'Upload sample')
        });
        uploadButton.addEventListener('click', () => uploadInput.click());
        uploadInput.addEventListener('change', async () => {
            const file = uploadInput.files?.[0];
            if (!file) return;
            try {
                const data = await file.arrayBuffer();
                const candidate = kind === 'image'
                    ? await this.uploads.uploadAvatar({ name: file.name, data })
                    : await this.uploads.uploadVoice({ name: file.name, data });
                if (kind === 'image') {
                    this.avatarCandidates.push(candidate);
                    this.avatarSelection = { mode: 'photo', path: candidate.path };
                } else {
                    this.voiceCandidates.push(candidate);
                    this.voiceSelection = { mode: 'sample', path: candidate.path };
                }
                paint();
            } catch (error) {
                new Notice(error instanceof Error ? error.message : ui('上传失败', 'Upload failed'));
            } finally {
                uploadInput.value = '';
            }
        });

        const list = section.createDiv({ cls: 'preset-categories' });

        const paint = () => {
            list.empty();
            const current: AvatarSelection | VoiceSelection =
                kind === 'image' ? this.avatarSelection : this.voiceSelection;

            const noneChecked = current.mode === 'none';
            const noneItem = list.createDiv({ cls: 'preset-item' + (noneChecked ? ' selected' : '') });
            const noneRadio = noneItem.createEl('input', { type: 'radio', attr: { name: group } });
            noneRadio.checked = noneChecked;
            noneRadio.addEventListener('change', () => {
                if (kind === 'image') this.avatarSelection = { mode: 'none' };
                else this.voiceSelection = { mode: 'none' };
                paint();
            });
            const noneInfo = noneItem.createDiv({ cls: 'preset-info' });
            noneInfo.createEl('strong', { text: ui('不使用', 'None') });
            noneInfo.createEl('p', { text: ui('本段不绑定形象 / 音色', 'No avatar / voice bound for these clips'), cls: 'preset-desc' });

            if (defaultId) {
                const idChecked = current.mode === 'avatarId' || current.mode === 'voiceId';
                const idItem = list.createDiv({ cls: 'preset-item' + (idChecked ? ' selected' : '') });
                const idRadio = idItem.createEl('input', { type: 'radio', attr: { name: group } });
                idRadio.checked = idChecked;
                idRadio.addEventListener('change', () => {
                    if (kind === 'image') this.avatarSelection = { mode: 'avatarId', id: defaultId };
                    else this.voiceSelection = { mode: 'voiceId', id: defaultId };
                    paint();
                });
                const idInfo = idItem.createDiv({ cls: 'preset-info' });
                idInfo.createEl('strong', { text: ui('使用默认 ID', 'Use default ID') });
                idInfo.createEl('p', { text: defaultId, cls: 'preset-desc' });
            }

            for (const candidate of candidates) {
                const pathChecked = current.mode === 'photo' && current.path === candidate.path
                    || current.mode === 'sample' && current.path === candidate.path;
                const item = list.createDiv({ cls: 'preset-item' + (pathChecked ? ' selected' : '') });
                const radio = item.createEl('input', { type: 'radio', attr: { name: group } });
                radio.checked = pathChecked;
                radio.addEventListener('change', () => {
                    if (kind === 'image') this.avatarSelection = { mode: 'photo', path: candidate.path };
                    else this.voiceSelection = { mode: 'sample', path: candidate.path };
                    paint();
                });
                const info = item.createDiv({ cls: 'preset-info' });
                info.createEl('strong', { text: candidate.name });
                info.createEl('p', { text: candidate.path, cls: 'preset-desc' });
            }
        };

        paint();
    }

    onClose() {
        this.contentEl.empty();
    }
}

class InstructionModal extends Modal {
    private onSubmit: (instruction: string) => void;
    private instruction: string = '';

    constructor(app: App, onSubmit: (instruction: string) => void) {
        super(app);
        this.onSubmit = onSubmit;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.addClass('ai-workbench-modal');

        contentEl.createEl('h3', { text: '发送到 Claudian' });

        new Setting(contentEl)
            .setName('附加指令')
            .setDesc('输入你想让 Claudian 执行的操作')
            .addText(text => text
                .setPlaceholder('例如：帮我重写这一段...')
                .onChange((value) => {
                    this.instruction = value;
                }));

        new Setting(contentEl)
            .addButton(btn => btn
                .setButtonText('取消')
                .onClick(() => {
                    this.close();
                }))
            .addButton(btn => btn
                .setButtonText('发送')
                .setCta()
                .onClick(() => {
                    this.onSubmit(this.instruction);
                    this.close();
                }));
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
    }
}

/**
 * Preset Import Modal
 */
class PresetImportModal extends Modal {
    private categorizedPresets: any[];
    private onImport: (selected: Omit<CustomPrompt, 'id' | 'createdAt' | 'updatedAt'>[]) => void;
    private selected: Set<string> = new Set(); // Use preset name as key
    private allPresets: Omit<CustomPrompt, 'id' | 'createdAt' | 'updatedAt'>[] = [];

    constructor(
        app: App,
        categorizedPresets: any[],
        onImport: (selected: Omit<CustomPrompt, 'id' | 'createdAt' | 'updatedAt'>[]) => void
    ) {
        super(app);
        this.categorizedPresets = categorizedPresets;
        this.onImport = onImport;

        // Flatten all presets
        for (const cat of categorizedPresets) {
            for (const preset of cat.presets) {
                this.allPresets.push(preset);
            }
        }
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.addClass('ai-workbench-preset-modal');

        contentEl.createEl('h3', { text: '导入预设 Prompt' });

        // Select all / none
        const actionsBar = contentEl.createDiv({ cls: 'preset-actions' });
        actionsBar.createEl('button', { text: '全选' }, btn => {
            btn.addEventListener('click', () => {
                for (const p of this.allPresets) {
                    this.selected.add(p.name);
                }
                this.renderCategories(container);
            });
        });
        actionsBar.createEl('button', { text: '全不选' }, btn => {
            btn.addEventListener('click', () => {
                this.selected.clear();
                this.renderCategories(container);
            });
        });

        // Preset categories
        const container = contentEl.createDiv({ cls: 'preset-categories' });
        this.renderCategories(container);

        // Import button
        const footerSetting = new Setting(contentEl);
        footerSetting.controlEl.createEl('span', { text: `已选择 ${this.selected.size} 个`, cls: 'preset-count' });
        footerSetting
            .addButton(btn => btn
                .setButtonText('取消')
                .onClick(() => this.close()))
            .addButton(btn => btn
                .setButtonText('导入')
                .setCta()
                .onClick(() => {
                    const selectedPresets = this.allPresets.filter(p => this.selected.has(p.name));
                    this.onImport(selectedPresets);
                    this.close();
                }));
    }

    private renderCategories(container: HTMLElement) {
        container.empty();

        for (const cat of this.categorizedPresets) {
            const section = container.createDiv({ cls: 'preset-category' });

            // Category header
            const header = section.createDiv({ cls: 'preset-category-header' });
            header.createEl('span', { text: cat.category.icon + ' ' + cat.category.name, cls: 'preset-category-name' });
            header.createEl('span', { text: cat.category.description, cls: 'preset-category-desc' });

            // Category presets
            const list = section.createDiv({ cls: 'preset-category-list' });

            for (const preset of cat.presets) {
                const item = list.createDiv({
                    cls: 'preset-item' + (this.selected.has(preset.name) ? ' selected' : '')
                });

                const checkbox = item.createEl('input', { type: 'checkbox' });
                checkbox.checked = this.selected.has(preset.name);
                checkbox.addEventListener('change', () => {
                    if (checkbox.checked) {
                        this.selected.add(preset.name);
                    } else {
                        this.selected.delete(preset.name);
                    }
                    item.toggleClass('selected', checkbox.checked);
                    this.updateCount();
                });

                const info = item.createDiv({ cls: 'preset-info' });
                info.createEl('strong', { text: preset.name });
                info.createEl('p', { text: preset.description, cls: 'preset-desc' });
            }
        }
    }

    private updateCount() {
        const countEl = this.contentEl.querySelector('.preset-count');
        if (countEl) {
            countEl.textContent = `已选择 ${this.selected.size} 个`;
        }
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
    }
}

/**
 * Statistics Modal
 */
class StatisticsModal extends Modal {
    private stats: any;
    private summary: any;
    private onReset: () => void;

    constructor(app: App, stats: any, summary: any, onReset: () => void) {
        super(app);
        this.stats = stats;
        this.summary = summary;
        this.onReset = onReset;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.addClass('ai-workbench-stats-modal');

        contentEl.createEl('h2', { text: '📊 使用统计' });

        // Overview
        const overview = contentEl.createDiv({ cls: 'stats-overview' });

        const createStatCard = (label: string, value: string) => {
            const card = overview.createDiv({ cls: 'stat-card' });
            card.createEl('div', { text: value, cls: 'stat-value' });
            card.createEl('div', { text: label, cls: 'stat-label' });
        };

        createStatCard('总请求数', this.summary.totalRequests.toString());
        createStatCard('成功率', this.summary.successRate);
        createStatCard('总 Token', this.summary.totalTokens);
        createStatCard('预估费用', this.stats.totalTokensUsed ? '$' + ((this.stats.totalTokensUsed / 1000000) * 0.15).toFixed(4) : '$0');

        // Top Actions
        if (this.summary.topActions.length > 0) {
            const actionsSection = contentEl.createDiv({ cls: 'stats-section' });
            actionsSection.createEl('h3', { text: '常用操作' });

            for (const item of this.summary.topActions) {
                const row = actionsSection.createDiv({ cls: 'stats-row' });
                row.createEl('span', { text: item.action });
                row.createEl('span', { text: item.count + ' 次', cls: 'stats-count' });
            }
        }

        // Details
        const details = contentEl.createDiv({ cls: 'stats-section' });
        details.createEl('h3', { text: '详细统计' });

        const detailsList = details.createDiv({ cls: 'stats-details' });
        detailsList.createEl('p', { text: `Prompt Tokens: ${this.stats.promptTokens.toLocaleString()}` });
        detailsList.createEl('p', { text: `Completion Tokens: ${this.stats.completionTokens.toLocaleString()}` });
        detailsList.createEl('p', { text: `失败请求: ${this.stats.failedRequests}` });

        const lastReset = new Date(this.stats.lastReset).toLocaleDateString('zh-CN');
        detailsList.createEl('p', { text: `统计开始: ${lastReset}`, cls: 'muted' });

        // Actions
        new Setting(contentEl)
            .addButton(btn => btn
                .setButtonText('重置统计')
                .setWarning()
                .onClick(async () => {
                    this.onReset();
                    this.close();
                }))
            .addButton(btn => btn
                .setButtonText('关闭')
                .setCta()
                .onClick(() => this.close()));
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
    }
}

class BuiltinPromptModal extends Modal {
    private onSave: (override: { name?: string; prompt?: string; outputMode?: string }) => void;
    private name: string;
    private prompt: string;
    private outputMode: string;
    private title: string;

    constructor(app: App, title: string, initial: BuiltinActionOverride, onSave: (override: { name?: string; prompt?: string; outputMode?: string }) => void) {
        super(app);
        this.title = title;
        this.name = initial.name ?? '';
        this.prompt = initial.prompt ?? '';
        this.outputMode = initial.outputMode ?? '';
        this.onSave = onSave;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.addClass('ai-workbench-modal');

        contentEl.createEl('h3', { text: this.title });

        new Setting(contentEl)
            .setName(ui('动作名称', 'Action name'))
            .setDesc(ui('留空则使用内置默认名称。', 'Leave empty to keep the built-in name.'))
            .addText(text => text
                .setPlaceholder(ui('例如：深度总结', 'e.g. Deep summary'))
                .setValue(this.name)
                .onChange(value => { this.name = value; }));

        new Setting(contentEl)
            .setName(ui('提示词', 'Prompt'))
            .setDesc(ui('覆写该动作的 AI 指令；留空则恢复内置默认。', 'Override the AI instruction; leave empty to restore the built-in default.'))
            .addTextArea(text => text
                .setValue(this.prompt)
                .onChange(value => { this.prompt = value; }));

        new Setting(contentEl)
            .setName(ui('输出方式', 'Output mode'))
            .addDropdown(dropdown => {
                dropdown.addOption('', ui('跟随动作默认', 'Action default'));
                dropdown.addOption('append', ui('追加到笔记末尾', 'Append'));
                dropdown.addOption('prepend', ui('插入到笔记开头', 'Prepend'));
                dropdown.addOption('newFile', ui('新建笔记保存', 'New file'));
                dropdown.addOption('replace', ui('替换正文', 'Replace'));
                dropdown.addOption('selection', ui('替换选区', 'Selection'));
                dropdown.setValue(this.outputMode);
                dropdown.onChange(value => { this.outputMode = value; });
            });

        const buttonRow = contentEl.createDiv({ cls: 'ai-workbench-modal-actions' });
        const cancel = buttonRow.createEl('button', { text: ui('取消', 'Cancel') });
        cancel.onclick = () => this.close();
        const save = buttonRow.createEl('button', { cls: 'mod-cta', text: ui('保存', 'Save') });
        save.onclick = () => {
            this.onSave({ name: this.name, prompt: this.prompt, outputMode: this.outputMode });
            this.close();
        };
    }

    onClose() {
        this.contentEl.empty();
    }
}

class RenameSessionModal extends Modal {
    private title: string;
    private onSave: (title: string) => void;

    constructor(app: App, initial: string, onSave: (title: string) => void) {
        super(app);
        this.title = initial;
        this.onSave = onSave;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.addClass('ai-workbench-modal');
        contentEl.createEl('h3', { text: ui('重命名会话', 'Rename conversation') });
        new Setting(contentEl)
            .setName(ui('名称', 'Name'))
            .addText(text => text
                .setPlaceholder(ui('会话名称', 'Conversation name'))
                .setValue(this.title)
                .onChange(value => { this.title = value; }));
        const buttonRow = contentEl.createDiv({ cls: 'ai-workbench-modal-actions' });
        const cancel = buttonRow.createEl('button', { text: ui('取消', 'Cancel') });
        cancel.onclick = () => this.close();
        const save = buttonRow.createEl('button', { cls: 'mod-cta', text: ui('保存', 'Save') });
        save.onclick = () => { this.onSave(this.title); this.close(); };
    }

    onClose() {
        this.contentEl.empty();
    }
}

interface BuiltinManageOptions {
    builtIn: Array<[ActionType, string, string]>;
    overrides: Record<string, BuiltinActionOverride>;
    hidden: string[];
    onEdit: (type: ActionType, next: { name?: string; prompt?: string; outputMode?: string }) => void;
    onToggleHidden: (type: ActionType) => void;
}

class BuiltinActionsManageModal extends Modal {
    private options: BuiltinManageOptions;

    constructor(app: App, options: BuiltinManageOptions) {
        super(app);
        this.options = options;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.addClass('ai-workbench-modal');
        contentEl.createEl('h3', { text: ui('管理动作', 'Manage actions') });
        this.renderList();
    }

    private renderList(): void {
        const { contentEl } = this;
        contentEl.empty();
        for (const [type, zh, en] of this.options.builtIn) {
            const override = this.options.overrides[type];
            const row = contentEl.createDiv({ cls: 'ai-workbench-custom-prompt-item' });
            const info = row.createDiv({ cls: 'prompt-info' });
            info.createEl('strong', { text: override?.name?.trim() || ui(zh, en) });
            const actions = row.createDiv({ cls: 'prompt-actions' });

            const editBtn = actions.createEl('button', { text: t('common.edit') });
            editBtn.onclick = () => {
                new BuiltinPromptModal(this.app, ui(zh, en), override ?? {}, (next) => {
                    this.options.onEdit(type, next);
                }).open();
            };

            const hidden = this.options.hidden.includes(type);
            const toggleBtn = actions.createEl('button', {
                cls: hidden ? '' : 'mod-warning',
                text: hidden ? ui('恢复', 'Restore') : ui('移除', 'Remove')
            });
            toggleBtn.onclick = () => {
                this.options.onToggleHidden(type);
                this.renderList();
            };
        }
    }

    onClose() {
        this.contentEl.empty();
    }
}
