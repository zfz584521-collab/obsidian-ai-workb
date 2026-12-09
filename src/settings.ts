import { configHelp } from './ui/config-help';
/**
 * Settings Tab - Plugin settings UI
 */

import { App, PluginSettingTab, Setting, Modal, Notice, debounce, setIcon } from 'obsidian';
import type AIWorkbenchPlugin from '../main';
import { CustomPrompt, ShortcutBinding } from './types';
import { PRESET_CATEGORIES } from './services/presets';
import { SETTINGS_DEBOUNCE_MS } from './constants';
import { PublishingSettingsRenderer } from './publishing/settings-ui';
import { DEFAULT_XIAOHONGSHU_FORMATTING_RULES } from './xiaohongshu/formatting';
import { t, i18n } from './i18n';
import { renderTabs, ui } from './ui/tabs';

type SettingsSection = 'models' | 'agents' | 'templates' | 'publishing' | 'general';
import type { ModelKind, ModelProfile } from './services/model-profiles';
import { activeModel } from './services/model-profiles';
import {
    addAgent, updateAgent, duplicateAgent, removeAgent, toggleAgent, moveAgent,
    agentModelProfile, type AgentProfile, type AgentContextScope, type AgentOutputMode,
    addChainGroup, updateChainGroup, duplicateChainGroup, removeChainGroup, toggleChainGroup,
    moveChainGroup, addChainNode, removeChainNode, moveChainNode, getGroup,
    type AgentChainGroup
} from './services/agents';
import { ModelTester } from './services/model-test';
import { ModelSettingsUI } from './ui/model-settings';

export class WorkbenchSettingTab extends PluginSettingTab {
    plugin: AIWorkbenchPlugin;

    private modelSettings: ModelSettingsUI;

    constructor(app: App, plugin: AIWorkbenchPlugin, fetchFn: typeof fetch) {
        super(app, plugin);
        this.plugin = plugin;
        this.modelSettings = new ModelSettingsUI(app, plugin, new ModelTester(fetchFn));
    }

    hide(): void {
        this.modelSettings.clearPreviews();
    }

    private section: SettingsSection = 'models';
    private modelKind: ModelKind = 'chat';

    selectSection(section: SettingsSection): void {
        this.section = section;
        if (this.containerEl.isConnected) this.display();
    }

    display(): void {
        this.modelSettings.clearPreviews();
        const { containerEl } = this;
        containerEl.empty();
        containerEl.addClass('ai-workbench-settings');
        renderTabs(containerEl, ui('工作台设置', 'Workbench settings'), [
            { id: 'models', label: ui('模型', 'Models') },
            { id: 'agents', label: ui('智能体', 'Agents') },
            { id: 'templates', label: ui('模板与输出', 'Templates & output') },
            { id: 'publishing', label: t('settings.publishingPlatforms') },
            { id: 'general', label: ui('通用与维护', 'General & maintenance') }
        ], this.section, (section, panel) => {
            const help: Record<string, [string, string]> = {
                models: ['三类模型各自设置默认档案。添加并保存后选择设为默认。API Key 应与地址所属服务商一致。', 'Select a default profile for each model type. Add, save and make default. The API key must belong to the endpoint provider.'],
                agents: ['会话历史在所有智能体间共享，切换只换绑定模型与人设。编排组按场景拆分，组内节点按顺序串联；停用节点与未挂载动作不参与运行。', 'Conversations are shared across agents; switching only changes the bound model and persona. Chain groups split scenarios; nodes run in order. Disabled nodes and unmounted actions are skipped.'],
                templates: ['模板填写任务名称和指令，输出方式决定追加、替换或新建笔记。导入时填写本插件导出的模板 JSON。', 'Set a task name and instructions. Output mode controls appending, replacing or creating notes. Import accepts exported template JSON.'],
                publishing: ['配置并启用目标平台，再从侧栏发布页编辑和提交草稿。官方接口使用平台凭据，Webhook 使用自己的中转地址和鉴权。', 'Configure and enable platforms, then edit and submit drafts in Publish. Official APIs use platform credentials; webhooks use your gateway URL and authentication.'],
                general: ['设置语言、快捷键、右键菜单和备份。快捷键选择操作、按键及修饰键。备份管理可恢复笔记修改。', 'Configure language, shortcuts, context menus and backups. Shortcuts require an action, key and modifiers. Backup management restores note changes.']
            };
            configHelp(panel, help[section][0], help[section][1]);
            this.section = section;
            this.modelSettings.clearPreviews();
            if (section === 'models') this.renderModelTabs(panel);
            if (section === 'agents') this.renderAgentSection(panel);
            if (section === 'templates') this.renderTemplates(panel);
            if (section === 'publishing') this.renderPublishing(panel);
            if (section === 'general') this.renderGeneral(panel);
        });
    }

    private renderModelTabs(containerEl: HTMLElement): void {
        const kinds: ModelKind[] = ['chat', 'image', 'video'];
        renderTabs(containerEl, ui('模型类型', 'Model types'),
            kinds.map(id => ({ id, label: this.modelTitle(id) })), this.modelKind,
            (kind, panel) => {
                this.modelKind = kind;
                this.modelSettings.render(panel, kind, () => this.display());
                this.renderModelAdvanced(panel, kind);
            });
        this.renderAvatarSettings(containerEl);
    }

    /** 数字人口播连接与生成偏好配置（独立于模型档案体系）。 */
    private renderAvatarSettings(container: HTMLElement): void {
        const avatar = this.plugin.settings.avatars;
        const section = container.createDiv({ cls: 'ai-workbench-avatar-settings' });
        section.createEl('h3', { text: ui('数字人口播', 'Digital human presenter') });

        new Setting(section)
            .setName(ui('接口地址', 'Endpoint'))
            .addText(text => text
                .setPlaceholder('https://api.example.com/v1')
                .setValue(avatar.endpoint)
                .onChange(async value => {
                    avatar.endpoint = value.trim();
                    await this.plugin.saveSettings();
                }));

        new Setting(section)
            .setName(ui('API Key', 'API Key'))
            .addText(text => text
                .setPlaceholder('API Key')
                .setValue(avatar.apiKey)
                .onChange(async value => {
                    avatar.apiKey = value.trim();
                    await this.plugin.saveSettings();
                }));

        new Setting(section)
            .setName(ui('数字人模型', 'Presenter model'))
            .addText(text => text
                .setPlaceholder('avatar / digital-human model')
                .setValue(avatar.model)
                .onChange(async value => {
                    avatar.model = value.trim();
                    await this.plugin.saveSettings();
                }));

        new Setting(section)
            .setName(ui('画幅尺寸', 'Aspect ratio'))
            .addText(text => text
                .setPlaceholder('1080x1920')
                .setValue(avatar.aspectRatio)
                .onChange(async value => {
                    avatar.aspectRatio = value.trim() || '1080x1920';
                    await this.plugin.saveSettings();
                }));

        new Setting(section)
            .setName(ui('口播时长（秒）', 'Duration (seconds)'))
            .addSlider(slider => slider
                .setLimits(5, 120, 1)
                .setValue(avatar.duration)
                .setDynamicTooltip()
                .onChange(async value => {
                    avatar.duration = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(section)
            .setName(ui('默认形象 ID', 'Default avatar ID'))
            .setDesc(ui('任务未选择照片时使用的已训练数字人形象', 'Trained avatar used when no photo is selected'))
            .addText(text => text
                .setPlaceholder('avatarId')
                .setValue(avatar.defaultAvatarId)
                .onChange(async value => {
                    avatar.defaultAvatarId = value.trim();
                    await this.plugin.saveSettings();
                }));

        new Setting(section)
            .setName(ui('默认音色 ID', 'Default voice ID'))
            .setDesc(ui('任务未选择声音样本时使用的已克隆音色', 'Cloned voice used when no sample is selected'))
            .addText(text => text
                .setPlaceholder('voiceId')
                .setValue(avatar.defaultVoiceId)
                .onChange(async value => {
                    avatar.defaultVoiceId = value.trim();
                    await this.plugin.saveSettings();
                }));
    }

    // ============ Agents ============

    private static BUILTIN_TOOL_LABELS: Record<string, string> = {
        summarize: '总结',
        outline: '大纲',
        translate: '翻译',
        format: '格式化',
        mindmap: '思维导图',
        mermaid: 'Mermaid 思维导图',
        'wechat-insert-images': '公众号配图',
        'generate-short-video': '生成短视频片段',
        'merge-short-video': '合成短视频',
        'generate-digital-human': '数字人口播'
    };

    private agentModelLabel(agent: AgentProfile): string {
        const bound = agentModelProfile(agent, this.plugin.settings.profiles);
        if (bound) return bound.name?.trim() || bound.model || bound.id;
        const active = activeModel(this.plugin.settings, 'chat');
        return active ? (active.model || active.name || active.id) : ui('跟随默认文本模型', 'Follow default text model');
    }

    private agentToolLabel(tool: string): string {
        if (tool.startsWith('custom:')) {
            const prompt = this.plugin.getCustomPromptsService().getById(tool.slice(7));
            return prompt?.name ?? tool;
        }
        return WorkbenchSettingTab.BUILTIN_TOOL_LABELS[tool] ?? tool;
    }

    private renderAgentSection(containerEl: HTMLElement): void {
        this.renderChainGroups(containerEl);
        this.renderAgentList(containerEl);
    }

    private renderChainGroups(containerEl: HTMLElement): void {
        containerEl.createEl('h2', { text: ui('编排组', 'Chain groups') });
        containerEl.createEl('p', {
            cls: 'muted',
            text: ui('按场景拆分编排组，如公众号、朋友圈、短视频；组内节点按顺序串联，上一节点产出作为下一节点输入。',
                'Group agents by scenario (article, moments, short video). Nodes run in order; each output feeds the next.')
        });

        new Setting(containerEl)
            .setName(ui('新建编排组', 'New chain group'))
            .setDesc(ui('创建一组有序的智能体编排。', 'Create an ordered agent chain.'))
            .addButton(btn => btn
                .setButtonText(t('common.create'))
                .onClick(() => {
                    new ChainGroupModal(this.app, async draft => {
                        addChainGroup(this.plugin.settings, draft);
                        await this.plugin.saveSettings();
                        this.display();
                    }, undefined, this.plugin.settings.agents).open();
                }));

        const groupList = containerEl.createDiv({ cls: 'ai-workbench-agent-list' });
        const groups = this.plugin.settings.chainGroups;
        if (groups.length === 0) {
            groupList.createEl('p', { cls: 'muted', text: ui('暂无编排组', 'No chain group yet') });
        }
        groups.forEach((group, index) => {
            const item = groupList.createDiv({ cls: 'ai-workbench-agent-item' });
            if (!group.enabled) item.addClass('is-disabled');
            const info = item.createDiv({ cls: 'agent-info' });
            const titleRow = info.createDiv({ cls: 'agent-title-row' });
            titleRow.createEl('strong', { text: group.name });
            titleRow.createSpan({ cls: 'agent-model', text: ui('{n} 个节点', '{n} nodes').replace('{n}', String(group.agentIds.length)) });
            if (group.description) info.createEl('p', { cls: 'agent-desc', text: group.description });
            if (group.agentIds.length > 0) {
                const chips = info.createDiv({ cls: 'agent-tools' });
                for (const agentId of group.agentIds) {
                    const agent = this.plugin.settings.agents.find(a => a.id === agentId);
                    chips.createEl('span', { cls: 'agent-tool-chip', text: agent?.name ?? agentId });
                }
            }
            const ops = item.createDiv({ cls: 'agent-ops' });
            new Setting(ops)
                .setName(group.enabled ? ui('已启用', 'Enabled') : ui('已停用', 'Disabled'))
                .addToggle(toggle => toggle
                    .setValue(group.enabled)
                    .onChange(async value => {
                        toggleChainGroup(this.plugin.settings, group.id, value);
                        await this.plugin.saveSettings();
                        this.display();
                    }));
            const upBtn = ops.createEl('button', { cls: 'ghost-btn', attr: { title: ui('上移', 'Move up') } });
            setIcon(upBtn, 'arrow-up');
            upBtn.disabled = index === 0;
            upBtn.onclick = async () => {
                moveChainGroup(this.plugin.settings, group.id, -1);
                await this.plugin.saveSettings();
                this.display();
            };
            const downBtn = ops.createEl('button', { cls: 'ghost-btn', attr: { title: ui('下移', 'Move down') } });
            setIcon(downBtn, 'arrow-down');
            downBtn.disabled = index === groups.length - 1;
            downBtn.onclick = async () => {
                moveChainGroup(this.plugin.settings, group.id, 1);
                await this.plugin.saveSettings();
                this.display();
            };
            ops.createEl('button', { text: t('common.edit'), cls: 'ghost-btn' }, btn => {
                btn.addEventListener('click', () => {
                    new ChainGroupModal(this.app, async draft => {
                        updateChainGroup(this.plugin.settings, group.id, draft);
                        await this.plugin.saveSettings();
                        this.display();
                    }, group, this.plugin.settings.agents).open();
                });
            });
            ops.createEl('button', { text: ui('复制', 'Duplicate'), cls: 'ghost-btn' }, btn => {
                btn.addEventListener('click', async () => {
                    duplicateChainGroup(this.plugin.settings, group.id);
                    await this.plugin.saveSettings();
                    this.display();
                });
            });
            ops.createEl('button', { text: t('common.delete'), cls: 'mod-warning ghost-btn' }, btn => {
                btn.addEventListener('click', async () => {
                    if (!window.confirm(ui('确定删除该编排组吗？', 'Delete this chain group?'))) return;
                    removeChainGroup(this.plugin.settings, group.id);
                    await this.plugin.saveSettings();
                    this.display();
                });
            });
        });
    }

    private renderAgentList(containerEl: HTMLElement): void {
        containerEl.createEl('h2', { text: ui('智能体节点', 'Agent nodes') });
        containerEl.createEl('p', {
            cls: 'muted',
            text: ui('会话历史在所有智能体间共享；智能体作为可复用节点，可被任意编排组挂载。',
                'Conversations are shared across agents. Agents are reusable nodes that any chain group can mount.')
        });

        new Setting(containerEl)
            .setName(ui('新建智能体', 'New agent'))
            .setDesc(ui('创建独立人设、绑定模型与复用动作的智能体。', 'Create an agent with its own persona, model and reusable actions.'))
            .addButton(btn => btn
                .setButtonText(t('common.create'))
                .onClick(() => {
                    new AgentModal(this.app, async draft => {
                        addAgent(this.plugin.settings, draft);
                        await this.plugin.saveSettings();
                        this.display();
                    }, undefined, this.plugin.settings.profiles, this.plugin.getCustomPromptsService().getAll()).open();
                }));

        const list = containerEl.createDiv({ cls: 'ai-workbench-agent-list' });
        const agents = this.plugin.settings.agents;
        if (agents.length === 0) {
            list.createEl('p', { cls: 'muted', text: ui('暂无智能体', 'No agents yet') });
            return;
        }

        agents.forEach((agent, index) => {
            const item = list.createDiv({ cls: 'ai-workbench-agent-item' });
            if (!agent.enabled) item.addClass('is-disabled');

            const info = item.createDiv({ cls: 'agent-info' });
            const titleRow = info.createDiv({ cls: 'agent-title-row' });
            titleRow.createEl('strong', { text: agent.name });
            titleRow.createSpan({ cls: 'agent-model', text: this.agentModelLabel(agent) });
            if (agent.description) info.createEl('p', { cls: 'agent-desc', text: agent.description });
            if (agent.tools.length > 0) {
                const chips = info.createDiv({ cls: 'agent-tools' });
                for (const tool of agent.tools) {
                    chips.createEl('span', { cls: 'agent-tool-chip', text: this.agentToolLabel(tool) });
                }
            }

            const ops = item.createDiv({ cls: 'agent-ops' });

            new Setting(ops)
                .setName(agent.enabled ? ui('已启用', 'Enabled') : ui('已停用', 'Disabled'))
                .addToggle(toggle => toggle
                    .setValue(agent.enabled)
                    .onChange(async value => {
                        toggleAgent(this.plugin.settings, agent.id, value);
                        await this.plugin.saveSettings();
                        this.display();
                    }));

            const upBtn = ops.createEl('button', { cls: 'ghost-btn', attr: { title: ui('上移', 'Move up') } });
            setIcon(upBtn, 'arrow-up');
            upBtn.disabled = index === 0;
            upBtn.onclick = async () => {
                moveAgent(this.plugin.settings, agent.id, -1);
                await this.plugin.saveSettings();
                this.display();
            };

            const downBtn = ops.createEl('button', { cls: 'ghost-btn', attr: { title: ui('下移', 'Move down') } });
            setIcon(downBtn, 'arrow-down');
            downBtn.disabled = index === agents.length - 1;
            downBtn.onclick = async () => {
                moveAgent(this.plugin.settings, agent.id, 1);
                await this.plugin.saveSettings();
                this.display();
            };

            ops.createEl('button', { text: t('common.edit'), cls: 'ghost-btn' }, btn => {
                btn.addEventListener('click', () => {
                    new AgentModal(this.app, async draft => {
                        updateAgent(this.plugin.settings, agent.id, draft);
                        await this.plugin.saveSettings();
                        this.display();
                    }, agent, this.plugin.settings.profiles, this.plugin.getCustomPromptsService().getAll()).open();
                });
            });

            ops.createEl('button', { text: ui('复制', 'Duplicate'), cls: 'ghost-btn' }, btn => {
                btn.addEventListener('click', async () => {
                    duplicateAgent(this.plugin.settings, agent.id);
                    await this.plugin.saveSettings();
                    this.display();
                });
            });

            ops.createEl('button', { text: t('common.delete'), cls: 'mod-warning ghost-btn' }, btn => {
                btn.addEventListener('click', async () => {
                    if (!window.confirm(ui('确定删除该智能体吗？', 'Delete this agent?'))) return;
                    removeAgent(this.plugin.settings, agent.id);
                    await this.plugin.saveSettings();
                    this.display();
                });
            });
        });
    }

    private renderTemplates(containerEl: HTMLElement): void {
        // Custom Prompts Settings
        containerEl.createEl('h2', { text: t('settings.customPrompts') });

        const promptsContainer = containerEl.createDiv({ cls: 'ai-workbench-custom-prompts' });
        this.renderCustomPrompts(promptsContainer);

        new Setting(containerEl)
            .setName(t('settings.addNewPrompt'))
            .setDesc(t('settings.addNewPromptDesc'))
            .addButton(btn => btn
                .setButtonText(t('common.create'))
                .onClick(() => {
                    const modal = new CustomPromptModal(this.app, async (prompt) => {
                        this.plugin.getCustomPromptsService().add(prompt);
                        await this.plugin.saveSettings();
                        this.plugin.refreshCustomPromptCommands();
                        this.display();
                    });
                    modal.open();
                }))
            .addButton(btn => btn
                .setButtonText(t('settings.importPreset'))
                .setCta()
                .onClick(() => {
                    this.plugin['showPresetImportModal']();
                }));

        // Import/Export
        new Setting(containerEl)
            .setName(t('settings.importExport'))
            .addButton(btn => btn
                .setButtonText(t('settings.exportPrompts'))
                .onClick(() => {
                    const data = this.plugin.getCustomPromptsService().export();
                    const json = JSON.stringify(data, null, 2);
                    navigator.clipboard.writeText(json);
                    new Notice(t('notices.copiedToClipboard'));
                }))
            .addButton(btn => btn
                .setButtonText(t('settings.importPrompts'))
                .onClick(() => {
                    const modal = new ImportPromptsModal(this.app, async (json) => {
                        try {
                            const data = JSON.parse(json);
                            const count = this.plugin.getCustomPromptsService().import(data);
                            await this.plugin.saveSettings();
                            this.plugin.refreshCustomPromptCommands();
                            this.display();
                            new Notice(t('notices.importSuccess', { count }));
                        } catch (e) {
                            new Notice(t('notices.importFailed'));
                        }
                    });
                    modal.open();
                }));

        // Output Settings
        containerEl.createEl('h2', { text: t('settings.outputSettings') });

        new Setting(containerEl)
            .setName(t('settings.summaryPosition'))
            .setDesc(t('settings.summaryPositionDesc'))
            .addDropdown(dropdown => dropdown
                .addOption('append', t('settings.summaryPositionAppend'))
                .addOption('prepend', t('settings.summaryPositionPrepend'))
                .addOption('newFile', t('settings.summaryPositionNewFile'))
                .setValue(this.plugin.settings.output.summaryPosition)
                .onChange(async (value: 'append' | 'prepend' | 'newFile') => {
                    this.plugin.settings.output.summaryPosition = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName(t('settings.outputLanguage'))
            .setDesc(t('settings.outputLanguageDesc'))
            .addDropdown(dropdown => dropdown
                .addOption('auto', t('settings.outputLanguageAuto'))
                .addOption('zh', t('settings.outputLanguageZh'))
                .addOption('en', t('settings.outputLanguageEn'))
                .setValue(this.plugin.settings.output.language)
                .onChange(async (value: 'auto' | 'zh' | 'en') => {
                    this.plugin.settings.output.language = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName(t('settings.addTimestamp'))
            .setDesc(t('settings.addTimestampDesc'))
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.output.includeTimestamp)
                .onChange(async (value) => {
                    this.plugin.settings.output.includeTimestamp = value;
                    await this.plugin.saveSettings();
                }));

        // Xiaohongshu Formatting
        containerEl.createEl('h2', { text: ui('小红书自动排版', 'Xiaohongshu formatting') });
        const formattingRules = this.plugin.settings.xiaohongshuFormatting.rules;

        new Setting(containerEl)
            .setName(ui('排版规则', 'Formatting rules'))
            .setDesc(ui('用于小红书排版和草稿保存。留空恢复默认规则。', 'Used for Xiaohongshu formatting and saving drafts. Leave empty to restore the defaults.'))
            .addTextArea(text => {
                text.inputEl.rows = 12;
                text.inputEl.addClass('ai-workbench-xiaohongshu-formatting-rules');
                text
                    .setPlaceholder(DEFAULT_XIAOHONGSHU_FORMATTING_RULES)
                    .setValue(formattingRules)
                    .onChange(debounce(async (value: string) => {
                        this.plugin.settings.xiaohongshuFormatting.rules =
                            value.trim() || DEFAULT_XIAOHONGSHU_FORMATTING_RULES;
                        await this.plugin.saveSettings();
                    }, SETTINGS_DEBOUNCE_MS));
            });

    }

    private renderPublishing(containerEl: HTMLElement): void {
        // Publishing platform settings
        containerEl.createEl('h2', { text: t('settings.publishingPlatforms') });
        new PublishingSettingsRenderer(this.app, this.plugin, containerEl).render();

    }

    private renderGeneral(containerEl: HTMLElement): void {
        // Language Settings (at the top)
        containerEl.createEl('h2', { text: t('settings.language') });

        new Setting(containerEl)
            .setName(t('settings.language'))
            .setDesc(t('settings.languageDesc'))
            .addDropdown(dropdown => dropdown
                .addOption('auto', t('settings.languageAuto'))
                .addOption('zh-CN', t('settings.languageZhCN'))
                .addOption('en', t('settings.languageEn'))
                .setValue(this.plugin.settings.i18n.language)
                .onChange(async (value: 'auto' | 'zh-CN' | 'en') => {
                    this.plugin.settings.i18n.language = value;
                    await this.plugin.saveSettings();
                    // Update i18n service
                    const obsidianLocale = (this.app.vault as any).getConfig?.('locale')?.toString();
                    i18n.setLanguage(value, obsidianLocale);
                    // Re-render settings to show updated language
                    this.display();
                }));

        // Keyboard Shortcuts
        containerEl.createEl('h2', { text: t('settings.shortcuts') });

        new Setting(containerEl)
            .setName(t('settings.enableShortcuts'))
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.shortcuts.enabled)
                .onChange(async (value) => {
                    this.plugin.settings.shortcuts.enabled = value;
                    await this.plugin.saveSettings();
                    this.plugin.refreshShortcuts();
                }));

        const shortcutsContainer = containerEl.createDiv({ cls: 'ai-workbench-shortcuts' });
        this.renderShortcuts(shortcutsContainer);

        new Setting(containerEl)
            .setName(t('settings.addShortcut'))
            .addButton(btn => btn
                .setButtonText(t('common.create'))
                .onClick(() => {
                    const modal = new ShortcutModal(
                        this.app,
                        this.plugin.getCustomPromptsService().getAll(),
                        async (binding) => {
                            this.plugin.getShortcutsService().addBinding(binding);
                            await this.plugin.saveSettings();
                            this.plugin.refreshShortcuts();
                            this.display();
                        }
                    );
                    modal.open();
                }));

        // Context Menu Settings
        containerEl.createEl('h2', { text: t('settings.contextMenu') });

        new Setting(containerEl)
            .setName(t('settings.enableContextMenu'))
            .setDesc(t('settings.enableContextMenuDesc'))
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.contextMenu.enabled)
                .onChange(async (value) => {
                    this.plugin.settings.contextMenu.enabled = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName(t('settings.showBuiltInActions'))
            .setDesc(t('settings.showBuiltInActionsDesc'))
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.contextMenu.showBuiltInActions)
                .onChange(async (value) => {
                    this.plugin.settings.contextMenu.showBuiltInActions = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName(t('settings.showCustomPrompts'))
            .setDesc(t('settings.showCustomPromptsDesc'))
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.contextMenu.showCustomPrompts)
                .onChange(async (value) => {
                    this.plugin.settings.contextMenu.showCustomPrompts = value;
                    await this.plugin.saveSettings();
                }));

        // Backup Settings
        containerEl.createEl('h2', { text: t('settings.backupSettings') });

        new Setting(containerEl)
            .setName(t('settings.enableBackup'))
            .setDesc(t('settings.enableBackupDesc'))
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.backup.enabled)
                .onChange(async (value) => {
                    this.plugin.settings.backup.enabled = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName(t('settings.maxBackupCount'))
            .setDesc(t('settings.maxBackupCountDesc'))
            .addSlider(slider => slider
                .setLimits(1, 50, 1)
                .setValue(this.plugin.settings.backup.maxCount)
                .setDynamicTooltip()
                .onChange(async (value) => {
                    this.plugin.settings.backup.maxCount = value;
                    await this.plugin.saveSettings();
                }));

        // Claudian Settings
        containerEl.createEl('h2', { text: t('settings.claudianIntegration') });

        new Setting(containerEl)
            .setName(t('settings.showClaudianButton'))
            .setDesc(t('settings.showClaudianButtonDesc'))
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.claudian.showButton)
                .onChange(async (value) => {
                    this.plugin.settings.claudian.showButton = value;
                    await this.plugin.saveSettings();
                }));

        // UI Settings
        containerEl.createEl('h2', { text: t('settings.uiSettings') });

        new Setting(containerEl)
            .setName(t('settings.showStatusBar'))
            .setDesc(t('settings.showStatusBarDesc'))
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.ui.showStatusBar)
                .onChange(async (value) => {
                    this.plugin.settings.ui.showStatusBar = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName(t('settings.confirmBeforeReplace'))
            .setDesc(t('settings.confirmBeforeReplaceDesc'))
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.ui.confirmBeforeReplace)
                .onChange(async (value) => {
                    this.plugin.settings.ui.confirmBeforeReplace = value;
                    await this.plugin.saveSettings();
                }));

        // Backup Management
        containerEl.createEl('h2', { text: t('settings.backupManagement') });

        new Setting(containerEl)
            .setName(t('settings.manageBackups'))
            .setDesc(t('settings.manageBackupsDesc'))
            .addButton(btn => btn
                .setButtonText(t('settings.manageBackups'))
                .onClick(() => {
                    this.plugin.getBackupManager().showBackupModal();
                }));

        new Setting(containerEl)
            .setName(t('settings.clearAllBackups'))
            .addButton(btn => btn
                .setButtonText(t('settings.clearConfirm'))
                .setWarning()
                .onClick(async () => {
                    const count = await this.plugin.getBackupManager().clearAll();
                    new Notice(t('notices.backupCleared', { count }));
                }));
    }

    // ============ Model Profiles ============

    private modelTitle(kind: ModelKind): string {
        if (kind === 'chat') return ui('文字模型', 'Text models');
        if (kind === 'image') return ui('生图模型', 'Image models');
        return ui('视频模型', 'Video models');
    }

    private renderModelAdvanced(container: HTMLElement, kind: ModelKind): void {
        if (kind === 'chat') return;

        container.createEl('h3', { text: t('settings.modelAdvanced') });

        if (kind === 'image') {
            new Setting(container)
                .setName(t('settings.retryCount'))
                .addSlider(slider => slider
                    .setLimits(0, 5, 1)
                    .setValue(this.plugin.settings.images.retryCount)
                    .setDynamicTooltip()
                    .onChange(async value => {
                        this.plugin.settings.images.retryCount = value;
                        await this.plugin.saveSettings();
                    }));

            new Setting(container)
                .setName(t('settings.concurrency'))
                .addSlider(slider => slider
                    .setLimits(1, 5, 1)
                    .setValue(this.plugin.settings.images.concurrency)
                    .setDynamicTooltip()
                    .onChange(async value => {
                        this.plugin.settings.images.concurrency = value;
                        await this.plugin.saveSettings();
                    }));

            new Setting(container)
                .setName(t('settings.maxImages'))
                .addSlider(slider => slider
                    .setLimits(1, 10, 1)
                    .setValue(this.plugin.settings.images.maxImages)
                    .setDynamicTooltip()
                    .onChange(async value => {
                        this.plugin.settings.images.maxImages = value;
                        await this.plugin.saveSettings();
                    }));

            new Setting(container)
                .setName(t('settings.previewPrompt'))
                .addToggle(toggle => toggle
                    .setValue(this.plugin.settings.images.previewTasks)
                    .onChange(async value => {
                        this.plugin.settings.images.previewTasks = value;
                        await this.plugin.saveSettings();
                    }));

            new Setting(container)
                .setName(t('settings.keepOriginalPrompts'))
                .setDesc(t('settings.keepOriginalPromptsDesc'))
                .addToggle(toggle => toggle
                    .setValue(this.plugin.settings.images.keepOriginalPrompts)
                    .onChange(async value => {
                        this.plugin.settings.images.keepOriginalPrompts = value;
                        await this.plugin.saveSettings();
                    }));
        }

        if (kind === 'video') {
            new Setting(container)
                .setName(t('settings.retryCount'))
                .addSlider(slider => slider
                    .setLimits(0, 5, 1)
                    .setValue(this.plugin.settings.videos.retryCount)
                    .setDynamicTooltip()
                    .onChange(async value => {
                        this.plugin.settings.videos.retryCount = value;
                        await this.plugin.saveSettings();
                    }));

            new Setting(container)
                .setName(t('settings.pollInterval'))
                .addSlider(slider => slider
                    .setLimits(1, 30, 1)
                    .setValue(this.plugin.settings.videos.pollInterval)
                    .setDynamicTooltip()
                    .onChange(async value => {
                        this.plugin.settings.videos.pollInterval = value;
                        await this.plugin.saveSettings();
                    }));

            new Setting(container)
                .setName(t('settings.maxPollAttempts'))
                .addSlider(slider => slider
                    .setLimits(1, 240, 1)
                    .setValue(this.plugin.settings.videos.maxPollAttempts)
                    .setDynamicTooltip()
                    .onChange(async value => {
                        this.plugin.settings.videos.maxPollAttempts = value;
                        await this.plugin.saveSettings();
                    }));

            new Setting(container)
                .setName(ui('口播语速（字/秒）', 'Narration speed (chars/sec)'))
                .setDesc(ui('按口播文案字数估算片段时长；语速越快，同等文案所需时长越短',
                    'Estimates clip duration from narration length; faster speech means shorter clips'))
                .addSlider(slider => slider
                    .setLimits(2, 8, 0.5)
                    .setValue(this.plugin.settings.videos.charsPerSecond)
                    .setDynamicTooltip()
                    .onChange(async value => {
                        this.plugin.settings.videos.charsPerSecond = value;
                        await this.plugin.saveSettings();
                    }));

            new Setting(container)
                .setName(ui('单段时长上限（秒）', 'Max clip duration (seconds)'))
                .setDesc(ui('单个口播片段的最长时长，口播再长也不超过此值',
                    'Longest duration of a single narration clip, whatever the script length'))
                .addSlider(slider => slider
                    .setLimits(10, 60, 5)
                    .setValue(this.plugin.settings.videos.maxClipDuration)
                    .setDynamicTooltip()
                    .onChange(async value => {
                        this.plugin.settings.videos.maxClipDuration = value;
                        await this.plugin.saveSettings();
                    }));

            new Setting(container)
                .setName(ui('ffmpeg 路径', 'ffmpeg path'))
                .setDesc(ui('用于把多个视频片段合成为长视频；留空时使用系统 PATH 中的 ffmpeg',
                    'Used to merge clips into one video; leave empty to use ffmpeg from PATH'))
                .addText(text => text
                    .setPlaceholder('ffmpeg 或 C:\\ffmpeg\\bin\\ffmpeg.exe')
                    .setValue(this.plugin.settings.videos.ffmpegPath)
                    .onChange(async value => {
                        this.plugin.settings.videos.ffmpegPath = value.trim();
                        await this.plugin.saveSettings();
                    }));
        }
    }

    private renderCustomPrompts(container: HTMLElement) {
        container.empty();
        const prompts = this.plugin.getCustomPromptsService().getAll();

        if (prompts.length === 0) {
            container.createEl('p', { text: t('settings.noPrompts'), cls: 'muted' });
            return;
        }

        for (const prompt of prompts) {
            const item = container.createDiv({ cls: 'ai-workbench-custom-prompt-item' });

            const info = item.createDiv({ cls: 'prompt-info' });
            info.createEl('strong', { text: prompt.name });
            if (prompt.description) {
                info.createEl('p', { text: prompt.description, cls: 'prompt-desc' });
            }

            const actions = item.createDiv({ cls: 'prompt-actions' });

            new Setting(actions)
                .setName(prompt.enabled === false ? ui('已关闭', 'Disabled') : ui('已启用', 'Enabled'))
                .addToggle(toggle => toggle
                    .setValue(prompt.enabled !== false)
                    .onChange(async (value) => {
                        this.plugin.getCustomPromptsService().update(prompt.id, { enabled: value });
                        await this.plugin.saveSettings();
                        this.plugin.refreshCustomPromptCommands();
                        this.display();
                    }));

            actions.createEl('button', { text: t('common.edit') }, btn => {
                btn.addEventListener('click', () => {
                    const modal = new CustomPromptModal(this.app, async (updated) => {
                        this.plugin.getCustomPromptsService().update(prompt.id, updated);
                        await this.plugin.saveSettings();
                        this.display();
                    }, prompt);
                    modal.open();
                });
            });

            actions.createEl('button', { text: t('common.delete'), cls: 'mod-warning' }, btn => {
                btn.addEventListener('click', async () => {
                    await this.plugin.deleteCustomPrompt(prompt.id);
                    this.display();
                });
            });
        }
    }

    private renderShortcuts(container: HTMLElement) {
        container.empty();
        const bindings = this.plugin.settings.shortcuts.bindings;

        if (bindings.length === 0) {
            container.createEl('p', { text: t('settings.noShortcuts'), cls: 'muted' });
            return;
        }

        for (let i = 0; i < bindings.length; i++) {
            const binding = bindings[i];
            const item = container.createDiv({ cls: 'ai-workbench-shortcut-item' });

            const display = this.plugin.getShortcutsService().getBindingDisplay(binding);
            const actionName = this.plugin.getActionDisplayName(binding.actionId, binding.customPromptId);

            item.createEl('kbd', { text: display, cls: 'shortcut-key' });
            item.createEl('span', { text: '→ ' + actionName, cls: 'shortcut-action' });

            const deleteBtn = item.createEl('button', { text: '×', cls: 'shortcut-delete' });
            deleteBtn.addEventListener('click', async () => {
                this.plugin.getShortcutsService().removeBinding(i);
                await this.plugin.saveSettings();
                this.plugin.refreshShortcuts();
                this.display();
            });
        }
    }


}

/**
 * Custom Prompt Edit Modal
 */
export class CustomPromptModal extends Modal {
    private onSave: (prompt: Omit<CustomPrompt, 'id' | 'createdAt' | 'updatedAt'>) => void;
    private existingPrompt?: CustomPrompt;

    private name: string = '';
    private description: string = '';
    private prompt: string = '';
    private outputMode: 'append' | 'prepend' | 'newFile' | 'replace' | 'selection' = 'append';
    private enabled: boolean = true;
    private category: string = 'basic';

    constructor(
        app: App,
        onSave: (prompt: Omit<CustomPrompt, 'id' | 'createdAt' | 'updatedAt'>) => void,
        existingPrompt?: CustomPrompt
    ) {
        super(app);
        this.onSave = onSave;
        this.existingPrompt = existingPrompt;

        if (existingPrompt) {
            this.name = existingPrompt.name;
            this.description = existingPrompt.description;
            this.prompt = existingPrompt.prompt;
            this.outputMode = existingPrompt.outputMode;
            this.enabled = existingPrompt.enabled !== false;
            this.category = existingPrompt.category || 'basic';
        }
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.addClass('ai-workbench-modal');

        contentEl.createEl('h3', { text: this.existingPrompt ? t('settings.editPrompt') : t('settings.newPrompt') });

        new Setting(contentEl)
            .setName(t('settings.promptName'))
            .setDesc(t('settings.promptNameDesc'))
            .addText(text => text
                .setPlaceholder(t('settings.promptNameDesc'))
                .setValue(this.name)
                .onChange(value => this.name = value));

        new Setting(contentEl)
            .setName(t('settings.promptDescription'))
            .setDesc(t('settings.promptDescriptionDesc'))
            .addText(text => text
                .setPlaceholder(t('common.optional'))
                .setValue(this.description)
                .onChange(value => this.description = value));

        new Setting(contentEl)
            .setName(t('settings.promptTemplate'))
            .setDesc(t('settings.promptTemplateDesc'))
            .addTextArea(text => text
                .setPlaceholder(ui('请帮我…', 'Help me…'))
                .setValue(this.prompt)
                .onChange(value => this.prompt = value));

        new Setting(contentEl)
            .setName(ui('归属模块', 'Module'))
            .setDesc(ui('决定该动作显示在侧栏哪个分组中', 'Which sidebar group this action appears in'))
            .addDropdown(dropdown => {
                for (const cat of PRESET_CATEGORIES) {
                    dropdown.addOption(cat.id, ui(cat.name, cat.name));
                }
                dropdown.setValue(this.category);
                dropdown.onChange(value => this.category = value);
            });

        new Setting(contentEl)
            .setName(ui('启用模板', 'Enable template'))
            .setDesc(ui('关闭后从侧栏、右键菜单和命令入口隐藏。', 'Hide disabled templates from the sidebar, context menu, and command palette.'))
            .addToggle(toggle => toggle
                .setValue(this.enabled)
                .onChange(value => this.enabled = value));

        new Setting(contentEl)
            .setName(t('settings.outputMode'))
            .addDropdown(dropdown => dropdown
                .addOption('append', t('settings.outputModeAppend'))
                .addOption('prepend', t('settings.outputModePrepend'))
                .addOption('newFile', t('settings.outputModeNewFile'))
                .addOption('replace', t('settings.outputModeReplace'))
                .addOption('selection', t('settings.outputModeSelection'))
                .setValue(this.outputMode)
                .onChange(value => this.outputMode = value as any));

        new Setting(contentEl)
            .addButton(btn => btn
                .setButtonText(t('common.cancel'))
                .onClick(() => this.close()))
            .addButton(btn => btn
                .setButtonText(t('common.save'))
                .setCta()
                .onClick(() => {
                    if (!this.name.trim()) {
                        new Notice(t('validation.nameRequired'));
                        return;
                    }
                    if (!this.prompt.trim()) {
                        new Notice(t('validation.promptRequired'));
                        return;
                    }
                    this.onSave({
                        name: this.name.trim(),
                        description: this.description.trim(),
                        prompt: this.prompt.trim(),
                        outputMode: this.outputMode,
                        enabled: this.enabled,
                        category: this.category,
                        automationAction: this.existingPrompt?.automationAction
                    });
                    this.close();
                }));
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
    }
}

/**
 * Shortcut Edit Modal
 */
class ShortcutModal extends Modal {
    private onSave: (binding: ShortcutBinding) => void;
    private customPrompts: any[];

    private actionId: string = 'summarize';
    private customPromptId: string = '';
    private key: string = '';
    private modifiers: ('Ctrl' | 'Alt' | 'Shift')[] = ['Ctrl', 'Alt'];

    constructor(
        app: App,
        customPrompts: any[],
        onSave: (binding: ShortcutBinding) => void
    ) {
        super(app);
        this.customPrompts = customPrompts;
        this.onSave = onSave;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.addClass('ai-workbench-modal');

        contentEl.createEl('h3', { text: t('settings.newShortcut') });

        new Setting(contentEl)
            .setName(t('settings.action'))
            .addDropdown(dropdown => {
                dropdown.addOption('summarize', t('actions.summarize'));
                dropdown.addOption('outline', t('actions.outline'));
                dropdown.addOption('translate', t('actions.translate'));
                dropdown.addOption('format', t('actions.format'));
                dropdown.addOption('mindmap', t('actions.mindmap'));
                dropdown.addOption('mermaid', t('actions.mermaid'));
                dropdown.addOption('wechat-insert-images', t('actions.wechatInsertImages'));
                dropdown.addOption('generate-short-video', ui('生成短视频片段', 'Generate clips'));
                dropdown.addOption('merge-short-video', ui('一键合成短视频', 'Merge video'));
                dropdown.addOption('generate-digital-human', ui('生成数字人口播', 'Generate presenter video'));

                for (const prompt of this.customPrompts) {
                    dropdown.addOption(`custom:${prompt.id}`, `${t('actions.custom')}: ${prompt.name}`);
                }

                dropdown.onChange(value => {
                    if (value.startsWith('custom:')) {
                        this.actionId = 'custom';
                        this.customPromptId = value.replace('custom:', '');
                    } else {
                        this.actionId = value;
                        this.customPromptId = '';
                    }
                });
            });

        new Setting(contentEl)
            .setName(t('settings.key'))
            .setDesc(t('settings.keyDesc'))
            .addText(text => text
                .setPlaceholder('S')
                .setValue(this.key)
                .onChange(value => this.key = value.toUpperCase()));

        new Setting(contentEl)
            .setName(t('settings.modifiers'))
            .setDesc(t('settings.modifiersDesc'))
            .addToggle(toggle => toggle
                .setTooltip('Ctrl / ⌘')
                .setValue(this.modifiers.includes('Ctrl'))
                .onChange(value => {
                    if (value) {
                        if (!this.modifiers.includes('Ctrl')) this.modifiers.push('Ctrl');
                    } else {
                        this.modifiers = this.modifiers.filter(m => m !== 'Ctrl');
                    }
                }))
            .addToggle(toggle => toggle
                .setTooltip('Alt / ⌥')
                .setValue(this.modifiers.includes('Alt'))
                .onChange(value => {
                    if (value) {
                        if (!this.modifiers.includes('Alt')) this.modifiers.push('Alt');
                    } else {
                        this.modifiers = this.modifiers.filter(m => m !== 'Alt');
                    }
                }))
            .addToggle(toggle => toggle
                .setTooltip('Shift / ⇧')
                .setValue(this.modifiers.includes('Shift'))
                .onChange(value => {
                    if (value) {
                        if (!this.modifiers.includes('Shift')) this.modifiers.push('Shift');
                    } else {
                        this.modifiers = this.modifiers.filter(m => m !== 'Shift');
                    }
                }));

        new Setting(contentEl)
            .addButton(btn => btn
                .setButtonText(t('common.cancel'))
                .onClick(() => this.close()))
            .addButton(btn => btn
                .setButtonText(t('common.save'))
                .setCta()
                .onClick(() => {
                    if (!this.key) {
                        new Notice(t('validation.keyRequired'));
                        return;
                    }
                    this.onSave({
                        actionId: this.actionId,
                        customPromptId: this.customPromptId || undefined,
                        key: this.key,
                        modifiers: this.modifiers
                    });
                    this.close();
                }));
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
    }
}

/**
 * Chain Group Edit Modal
 */
interface ChainGroupDraft {
    name: string;
    description: string;
    agentIds: string[];
    enabled: boolean;
}

class ChainGroupModal extends Modal {
    private onSave: (draft: ChainGroupDraft) => void;
    private existing?: AgentChainGroup;
    private agents: AgentProfile[];

    private name: string = '';
    private description: string = '';
    private enabled: boolean = true;
    private agentIds: string[] = [];

    private nodeHost!: HTMLElement;
    private pickSelect!: HTMLSelectElement;

    constructor(
        app: App,
        onSave: (draft: ChainGroupDraft) => void,
        existing?: AgentChainGroup,
        agents: AgentProfile[] = []
    ) {
        super(app);
        this.onSave = onSave;
        this.existing = existing;
        this.agents = agents;
        if (existing) {
            this.name = existing.name;
            this.description = existing.description;
            this.enabled = existing.enabled;
            this.agentIds = [...existing.agentIds];
        }
    }

    private agentName(id: string): string {
        return this.agents.find(a => a.id === id)?.name ?? id;
    }

    private renderNodes(): void {
        this.nodeHost.empty();
        this.agentIds.forEach((id, index) => {
            const row = this.nodeHost.createDiv({ cls: 'agent-tool-row' });
            row.createSpan({ cls: 'node-order', text: String(index + 1) });
            row.createSpan({ cls: 'node-name', text: this.agentName(id) });
            const up = row.createEl('button', { cls: 'ghost-btn', attr: { title: ui('上移', 'Move up') } });
            setIcon(up, 'arrow-up');
            up.disabled = index === 0;
            up.onclick = () => {
                const target = index - 1;
                [this.agentIds[index], this.agentIds[target]] = [this.agentIds[target], this.agentIds[index]];
                this.renderNodes();
            };
            const down = row.createEl('button', { cls: 'ghost-btn', attr: { title: ui('下移', 'Move down') } });
            setIcon(down, 'arrow-down');
            down.disabled = index === this.agentIds.length - 1;
            down.onclick = () => {
                const target = index + 1;
                [this.agentIds[index], this.agentIds[target]] = [this.agentIds[target], this.agentIds[index]];
                this.renderNodes();
            };
            const remove = row.createEl('button', { cls: 'mod-warning ghost-btn', text: ui('移除', 'Remove') });
            remove.onclick = () => {
                this.agentIds.splice(index, 1);
                this.renderNodes();
            };
        });

        this.pickSelect.empty();
        const available = this.agents.filter(a => !this.agentIds.includes(a.id));
        if (available.length === 0) {
            const opt = this.pickSelect.createEl('option', { value: '' });
            opt.textContent = ui('无可选智能体', 'No agent available');
        } else {
            for (const agent of available) {
                const opt = this.pickSelect.createEl('option', { value: agent.id });
                opt.textContent = agent.name;
            }
        }
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.addClass('ai-workbench-modal');
        contentEl.createEl('h3', { text: this.existing ? ui('编辑编排组', 'Edit chain group') : ui('新建编排组', 'New chain group') });

        new Setting(contentEl)
            .setName(ui('编排组名称', 'Group name'))
            .addText(text => text
                .setPlaceholder(ui('如：公众号 / 朋友圈 / 短视频', 'e.g. Article / Moments / Short video'))
                .setValue(this.name)
                .onChange(value => this.name = value));

        new Setting(contentEl)
            .setName(ui('组说明', 'Description'))
            .setDesc(ui('一句话说明这组编排的适用场景。', 'One-line summary of the scenario this group covers.'))
            .addText(text => text
                .setPlaceholder(ui('可选', 'Optional'))
                .setValue(this.description)
                .onChange(value => this.description = value));

        const pickRow = contentEl.createDiv({ cls: 'agent-tools-host' });
        pickRow.createEl('div', { cls: 'setting-item-name', text: ui('编排节点', 'Chain nodes') });
        const pickLine = pickRow.createDiv({ cls: 'chain-pick-line' });
        this.pickSelect = pickLine.createEl('select');
        const addBtn = pickLine.createEl('button', { text: ui('添加节点', 'Add node') });
        addBtn.onclick = () => {
            const id = this.pickSelect.value;
            if (id && !this.agentIds.includes(id)) {
                this.agentIds.push(id);
                this.renderNodes();
            }
        };
        this.nodeHost = pickRow.createDiv({ cls: 'chain-node-list' });

        new Setting(contentEl)
            .setName(ui('启用编排组', 'Enable group'))
            .setDesc(ui('停用后不显示在对话编排组列表，也不参与运行。', 'Disabled groups are hidden from the selector and skipped.'))
            .addToggle(toggle => toggle
                .setValue(this.enabled)
                .onChange(value => this.enabled = value));

        new Setting(contentEl)
            .addButton(btn => btn
                .setButtonText(t('common.cancel'))
                .onClick(() => this.close()))
            .addButton(btn => btn
                .setButtonText(t('common.save'))
                .setCta()
                .onClick(() => {
                    if (!this.name.trim()) {
                        new Notice(t('validation.nameRequired'));
                        return;
                    }
                    this.onSave({
                        name: this.name.trim(),
                        description: this.description.trim(),
                        agentIds: [...this.agentIds],
                        enabled: this.enabled
                    });
                    this.close();
                }));

        this.renderNodes();
    }

    onClose() {
        this.contentEl.empty();
    }
}

/**
 * Agent Edit Modal
 */
interface AgentDraft {
    name: string;
    description: string;
    modelProfileId: string;
    systemPrompt: string;
    temperature: number;
    contextScope: AgentContextScope;
    outputMode: AgentOutputMode;
    tools: string[];
    enabled: boolean;
}

const AGENT_BUILTIN_TOOLS: readonly [string, string][] = [
    ['summarize', '总结'],
    ['outline', '大纲'],
    ['translate', '翻译'],
    ['format', '格式化'],
    ['mindmap', '思维导图'],
    ['mermaid', 'Mermaid 思维导图'],
    ['wechat-insert-images', '公众号配图'],
    ['generate-short-video', '生成短视频片段'],
    ['merge-short-video', '合成短视频'],
    ['generate-digital-human', '数字人口播']
];

class AgentModal extends Modal {
    private onSave: (draft: AgentDraft) => void;
    private existing?: AgentProfile;
    private profiles: ModelProfile[];
    private prompts: CustomPrompt[];

    private name: string = '';
    private description: string = '';
    private modelProfileId: string = '';
    private systemPrompt: string = '';
    private temperature: number = 0.7;
    private contextScope: AgentContextScope = 'note+selection';
    private outputMode: AgentOutputMode = 'append';
    private tools: Set<string> = new Set();
    private enabled: boolean = true;

    constructor(
        app: App,
        onSave: (draft: AgentDraft) => void,
        existing?: AgentProfile,
        profiles: ModelProfile[] = [],
        prompts: CustomPrompt[] = []
    ) {
        super(app);
        this.onSave = onSave;
        this.existing = existing;
        this.profiles = profiles;
        this.prompts = prompts;
        if (existing) {
            this.name = existing.name;
            this.description = existing.description;
            this.modelProfileId = existing.modelProfileId;
            this.systemPrompt = existing.systemPrompt;
            this.temperature = existing.temperature;
            this.contextScope = existing.contextScope;
            this.outputMode = existing.outputMode;
            this.tools = new Set(existing.tools);
            this.enabled = existing.enabled;
        }
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.addClass('ai-workbench-modal');

        contentEl.createEl('h3', { text: this.existing ? ui('编辑智能体', 'Edit agent') : ui('新建智能体', 'New agent') });

        new Setting(contentEl)
            .setName(ui('智能体名称', 'Agent name'))
            .addText(text => text
                .setPlaceholder(ui('如：写作', 'e.g. Writer'))
                .setValue(this.name)
                .onChange(value => this.name = value));

        new Setting(contentEl)
            .setName(ui('职责描述', 'Description'))
            .setDesc(ui('一句话说明该智能体负责什么。', 'One-line summary of what this agent does.'))
            .addText(text => text
                .setPlaceholder(ui('可选', 'Optional'))
                .setValue(this.description)
                .onChange(value => this.description = value));

        new Setting(contentEl)
            .setName(ui('绑定模型档案', 'Model profile'))
            .setDesc(ui('留空则跟随当前默认文本模型。', 'Leave empty to follow the default text model.'))
            .addDropdown(dropdown => {
                dropdown.addOption('', ui('跟随默认文本模型', 'Follow default text model'));
                for (const profile of this.profiles.filter(p => p.kind === 'chat')) {
                    dropdown.addOption(profile.id, profile.name?.trim() || profile.model || profile.id);
                }
                dropdown.setValue(this.modelProfileId);
                dropdown.onChange(value => this.modelProfileId = value);
            });

        new Setting(contentEl)
            .setName(ui('人设 / 职责提示词', 'System prompt'))
            .setDesc(ui('作为系统提示词发给模型，定义口吻、分工与约束。', 'Sent as the system prompt; defines tone, role and constraints.'))
            .addTextArea(text => text
                .setPlaceholder(ui('你是……', 'You are…'))
                .setValue(this.systemPrompt)
                .onChange(value => this.systemPrompt = value));

        new Setting(contentEl)
            .setName(ui('温度', 'Temperature'))
            .setDesc(ui('越高越发散，越低越稳定。', 'Higher is more creative, lower is more focused.'))
            .addSlider(slider => slider
                .setLimits(0, 2, 0.1)
                .setValue(this.temperature)
                .setDynamicTooltip()
                .onChange(value => this.temperature = value));

        new Setting(contentEl)
            .setName(ui('上下文范围', 'Context scope'))
            .addDropdown(dropdown => dropdown
                .addOption('selection', ui('仅选区', 'Selection only'))
                .addOption('note', ui('当前笔记', 'Current note'))
                .addOption('note+selection', ui('笔记 + 选区', 'Note + selection'))
                .addOption('none', ui('不附带上下文', 'No context'))
                .setValue(this.contextScope)
                .onChange(value => this.contextScope = value as AgentContextScope));

        new Setting(contentEl)
            .setName(ui('默认输出方式', 'Default output mode'))
            .addDropdown(dropdown => dropdown
                .addOption('append', ui('追加到笔记', 'Append to note'))
                .addOption('prepend', ui('前置到笔记', 'Prepend to note'))
                .addOption('newFile', ui('新建文件', 'New file'))
                .addOption('selection', ui('替换选区', 'Replace selection'))
                .setValue(this.outputMode)
                .onChange(value => this.outputMode = value as AgentOutputMode));

        const toolsHost = contentEl.createDiv({ cls: 'agent-tools-host' });
        toolsHost.createEl('div', { cls: 'setting-item-name', text: ui('挂载动作', 'Mounted actions') });
        toolsHost.createEl('div', { cls: 'setting-item-description', text: ui('内置动作与模板可被任意智能体复用，不强制归属。', 'Built-in actions and templates are reusable across agents.') });

        const toolRow = (id: string, label: string) => {
            const row = toolsHost.createDiv({ cls: 'agent-tool-row' });
            const check = row.createEl('input', { type: 'checkbox', attr: { id: 'agent-tool-' + id } });
            check.checked = this.tools.has(id);
            check.onchange = () => {
                if (check.checked) this.tools.add(id); else this.tools.delete(id);
            };
            row.createEl('label', { attr: { for: 'agent-tool-' + id }, text: label });
        };
        for (const [id, label] of AGENT_BUILTIN_TOOLS) toolRow(id, label);
        for (const prompt of this.prompts) toolRow('custom:' + prompt.id, prompt.name);

        new Setting(contentEl)
            .setName(ui('启用智能体', 'Enable agent'))
            .setDesc(ui('停用后不显示在对话切换列表，也不参与编排链。', 'Disabled agents are hidden from the switcher and skipped in the chain.'))
            .addToggle(toggle => toggle
                .setValue(this.enabled)
                .onChange(value => this.enabled = value));

        new Setting(contentEl)
            .addButton(btn => btn
                .setButtonText(t('common.cancel'))
                .onClick(() => this.close()))
            .addButton(btn => btn
                .setButtonText(t('common.save'))
                .setCta()
                .onClick(() => {
                    if (!this.name.trim()) {
                        new Notice(t('validation.nameRequired'));
                        return;
                    }
                    this.onSave({
                        name: this.name.trim(),
                        description: this.description.trim(),
                        modelProfileId: this.modelProfileId,
                        systemPrompt: this.systemPrompt.trim(),
                        temperature: this.temperature,
                        contextScope: this.contextScope,
                        outputMode: this.outputMode,
                        tools: [...this.tools],
                        enabled: this.enabled
                    });
                    this.close();
                }));
    }

    onClose() {
        this.contentEl.empty();
    }
}

/**
 * Import Prompts Modal
 */
class ImportPromptsModal extends Modal {
    private onImport: (json: string) => void;
    private json: string = '';

    constructor(app: App, onImport: (json: string) => void) {
        super(app);
        this.onImport = onImport;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.addClass('ai-workbench-modal');

        contentEl.createEl('h3', { text: t('settings.importPrompts') });

        new Setting(contentEl)
            .setName('JSON')
            .setDesc(t('validation.jsonDataRequired'))
            .addTextArea(text => text
                .setPlaceholder('[{...}]')
                .setValue(this.json)
                .onChange(value => this.json = value));

        new Setting(contentEl)
            .addButton(btn => btn
                .setButtonText(t('common.cancel'))
                .onClick(() => this.close()))
            .addButton(btn => btn
                .setButtonText(t('common.import'))
                .setCta()
                .onClick(() => {
                    if (!this.json.trim()) {
                        new Notice(t('validation.jsonDataRequired'));
                        return;
                    }
                    this.onImport(this.json);
                    this.close();
                }));
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
    }
}
