import { configHelp } from './config-help';
import { App, Modal, Notice, Setting, type TextComponent } from 'obsidian';
import type AIWorkbenchPlugin from '../../main';
import { t } from '../i18n';
import { ui } from './tabs';
import {
    activeModel, blankProfile, MODEL_DEFAULTS, MODEL_PROTOCOLS, protocolFor,
    removeModelProfile, saveModelProfile, syncActiveProfileToLegacy, uid,
    type ModelKind, type ModelProfile
} from '../services/model-profiles';
import {
    dashscopeEndpoint, dashscopeRegions, filterModelPresets, selectedPreset, type ModelPreset
} from '../services/model-catalog';
import { ModelTester, type TestResult, type TestStage } from '../services/model-test';
import { modelUrl, ModelRequestError } from '../services/model-http';

export class ModelSettingsUI {
    private previews: ModelTestPreview[] = [];
    private saving = false;

    constructor(private app: App, private plugin: AIWorkbenchPlugin, private tester: ModelTester) {}

    clearPreviews(): void {
        this.previews.forEach(preview => preview.dispose());
        this.previews = [];
    }

    render(container: HTMLElement, kind: ModelKind, refresh: () => void): void {
        this.clearPreviews();
        const settings = this.plugin.settings;
        const profiles = settings.profiles.filter(profile => profile.kind === kind);
        const active = activeModel(settings, kind);
        const activeId = active?.id;
        new Setting(container)
            .setName(ui('默认模型', 'Default model'))
            .setDesc(active?.apiKey && active.endpoint && active.model ? active.name : ui('未配置', 'Not configured'))
            .addButton(button => button.setButtonText(ui('添加模型', 'Add model')).setCta().onClick(() => {
                new ProfileModal(this.app, blankProfile(kind), this.plugin, this.tester,
                    profile => this.commit(() => saveModelProfile(settings, profile), refresh)).open();
            }));

        const list = container.createDiv({ cls: 'ai-workbench-model-profiles' });
        for (const profile of profiles) {
            const item = list.createDiv({ cls: 'ai-workbench-model-profile-item' });
            const info = item.createDiv({ cls: 'model-profile-info' });
            const title = info.createDiv({ cls: 'model-profile-title' });
            title.createEl('strong', { text: profile.name });
            if (profile.id === activeId) title.createSpan({ text: ui('默认', 'Default'), cls: 'model-profile-active' });
            info.createEl('p', { text: profile.model, cls: 'model-profile-meta' });
            const endpoint = publicEndpoint(profile.endpoint);
            if (endpoint) info.createEl('p', { text: endpoint, cls: 'model-profile-endpoint' });

            const actions = item.createDiv({ cls: 'model-profile-actions' });
            const testButton = actions.createEl('button', { text: ui('测试', 'Test') });
            const preview = new ModelTestPreview(item, this.tester, this.plugin);
            this.previews.push(preview);
            testButton.onclick = () => void preview.run(profile, testButton);
            actions.createEl('button', { text: t('common.edit') }).onclick = () => {
                new ProfileModal(this.app, profile, this.plugin, this.tester,
                    edited => this.commit(() => saveModelProfile(settings, edited), refresh), true).open();
            };
            actions.createEl('button', { text: ui('复制', 'Duplicate') }).onclick = () => {
                const copy = { ...profile, id: uid(kind), headers: { ...profile.headers },
                    name: profile.name + ui(' 副本', ' copy'), createdAt: Date.now() };
                new ProfileModal(this.app, copy, this.plugin, this.tester,
                    edited => this.commit(() => saveModelProfile(settings, edited), refresh)).open();
            };
            if (profile.id !== activeId) {
                actions.createEl('button', { text: ui('设为默认', 'Make default') }).onclick = () => {
                    void this.commit(() => { settings.activeProfile[kind] = profile.id; }, refresh);
                };
            }
            actions.createEl('button', { text: t('common.delete'), cls: 'mod-warning' }).onclick = () => {
                if (this.saving) return;
                const replacement = settings.profiles.filter(item => item.kind === kind && item.id !== profile.id);
                const isDefault = activeModel(settings, kind)?.id === profile.id;
                new RemoveModelModal(this.app, profile, isDefault, replacement,
                    id => this.commit(() => removeModelProfile(settings, profile, id), refresh)).open();
            };
        }
    }

    private async commit(change: () => void, refresh: () => void): Promise<boolean> {
        if (this.saving) return false;
        this.saving = true;
        const settings = this.plugin.settings;
        const previous = [...settings.profiles];
        const active = { ...settings.activeProfile };
        try {
            change();
            await this.plugin.saveSettings();
            refresh();
            return true;
        } catch {
            settings.profiles = previous;
            settings.activeProfile = active;
            syncActiveProfileToLegacy(settings);
            new Notice(ui('模型配置保存失败，请重试。', 'Could not save the model configuration. Try again.'));
            return false;
        } finally {
            this.saving = false;
        }
    }
}

function publicEndpoint(endpoint: string): string {
    try {
        return modelUrl(endpoint).origin;
    } catch {
        return '';
    }
}

const protocolLabels: Record<string, string> = {
    compatible: 'Compatible API',
    responses: 'OpenAI Responses',
    anthropic: 'Anthropic Messages',
    'openai-image': 'OpenAI Images',
    'gemini-image': 'Gemini Interactions (Image)',
    'ark-image': 'Seedream',
    'wan-image': 'DashScope Image',
    'siliconflow-image': 'SiliconFlow Image',
    cogview: 'CogView',
    'ark-video': 'Seedance',
    'wan-video': 'DashScope Video',
    'minimax-video': 'MiniMax Video',
    'vidu-video': 'Vidu',
    'runway-video': 'Runway',
    'gemini-video': 'Gemini Interactions (Video)'
};

class ProfileModal extends Modal {
    private profile: ModelProfile;
    private activePreset?: ModelPreset;
    private originalOrigin: string;
    private headersText: string;
    private presetMeta?: HTMLElement;
    private endpointInput?: TextComponent;
    private preview?: ModelTestPreview;

    constructor(
        app: App,
        private original: ModelProfile,
        private plugin: AIWorkbenchPlugin,
        private tester: ModelTester,
        private saveProfile: (profile: ModelProfile) => Promise<boolean>,
        private editing = false
    ) {
        super(app);
        this.profile = { ...original, apiKey: '', protocol: protocolFor(original.kind, original.protocol) };
        this.activePreset = selectedPreset(original.kind, original.provider, original.model, original.protocol);
        this.originalOrigin = publicEndpoint(original.endpoint);
        this.headersText = '';
    }

    onOpen(): void {
        this.modalEl.addClass('ai-workbench-model-modal');
        this.render();
    }

    private render(): void {
        const { contentEl, profile } = this;
        this.preview?.dispose();
        contentEl.empty();
        this.setTitle(this.editing ? ui('编辑模型', 'Edit model') : ui('添加模型', 'Add model'));
        configHelp(contentEl, '选择模型预设后填写对应服务商的 API Key。火山方舟需先开通 Seedream 生图或 Seedance 视频模型，保存后设为默认。写作用文字模型，文章配图和参考图用生图模型，短视频用视频模型。测试会调用服务并可能计费。接口参数可调整地址、模型 ID、超时、尺寸和时长，请求头通常保持 {}。', 'Choose a preset and enter the API key issued by that provider. Activate Seedream or Seedance in the Volcengine console first, then save and make default. Text models power writing; image models power illustrations; video models power clips. Tests may incur charges. Adjust URL, model ID, timeout, size and duration in API settings. Headers normally remain {}.');
        const presetArea = contentEl.createEl('details', { cls: 'ai-workbench-preset-directory' });
        presetArea.open = !profile.endpoint;
        presetArea.createEl('summary', { text: ui('浏览模型预设', 'Browse model presets') });
        const search = presetArea.createEl('input', {
            attr: { type: 'search', placeholder: ui('搜索厂商或模型', 'Search providers or models'),
                'aria-label': ui('搜索模型预设', 'Search model presets') }
        });
        const results = presetArea.createDiv({ cls: 'ai-workbench-preset-list' });
        const renderResults = () => {
            results.empty();
            const presets = filterModelPresets(profile.kind, search.value);
            if (!presets.length) results.createEl('p', { text: ui('没有匹配的模型。', 'No matching models.') });
            for (const preset of presets) {
                results.createEl('button', { text: preset.label, attr: { title: preset.model } }).onclick = () => {
                    this.applyPreset(preset);
                    this.render();
                    contentEl.querySelector<HTMLInputElement>('input[type=password]')?.focus();
                };
            }
        };
        search.oninput = renderResults;
        renderResults();
        this.presetMeta = contentEl.createDiv({ cls: 'ai-workbench-preset-meta' });
        this.renderPresetDetails();

        new Setting(contentEl).setName(ui('档案名称', 'Profile name')).addText(input => input
            .setValue(profile.name).onChange(value => { profile.name = value; }));
        let keyInput: HTMLInputElement;
        new Setting(contentEl).setName('API Key').addText(input => {
            keyInput = input.inputEl;
            input.inputEl.type = 'password';
            input.inputEl.autocomplete = 'off';
            input.setValue(profile.apiKey)
                .setPlaceholder(this.original.apiKey && publicEndpoint(profile.endpoint) === this.originalOrigin ? ui('已保存，留空保留', 'Saved. Leave blank to keep it.') : 'API Key')
                .onChange(value => {
                    profile.apiKey = value;
                });
        }).addButton(button => {
            button.setButtonText(ui('显示', 'Show'));
            button.buttonEl.setAttribute('aria-pressed', 'false');
            button.onClick(() => {
                const show = keyInput.type === 'password';
                if (show && !keyInput.value && publicEndpoint(profile.endpoint) === this.originalOrigin) {
                    keyInput.value = this.original.apiKey || '';
                }
                keyInput.type = show ? 'text' : 'password';
                button.setButtonText(show ? ui('隐藏', 'Hide') : ui('显示', 'Show'));
                button.buttonEl.setAttribute('aria-pressed', String(show));
            });
        });

        const advanced = contentEl.createEl('details', { cls: 'ai-workbench-model-options' });
        advanced.open = !this.activePreset && !this.original.endpoint;
        advanced.createEl('summary', { text: ui('接口与生成参数', 'API and generation settings') });
        new Setting(advanced).setName(ui('接口协议', 'API protocol')).addDropdown(input => {
            for (const protocol of MODEL_PROTOCOLS[profile.kind]) {
                input.addOption(protocol, protocol === 'compatible' ? ui('兼容接口', 'Compatible API') : protocolLabels[protocol]);
            }
            input.setValue(profile.protocol ?? 'compatible').onChange(value => {
                profile.protocol = protocolFor(profile.kind, value);
                if (profile.protocol !== this.activePreset?.protocol) this.activePreset = undefined;
                this.renderPresetDetails();
            });
        });
        new Setting(advanced).setName(ui('API 地址', 'API URL')).addText(input => {
            this.endpointInput = input.setValue(profile.endpoint).onChange(value => { profile.endpoint = value; });
        });
        new Setting(advanced).setName(ui('模型 ID', 'Model ID')).addText(input => input
            .setValue(profile.model).onChange(value => { profile.model = value; }));
        new Setting(advanced).setName(ui('超时（秒）', 'Timeout (seconds)'))
            .addText(input => setNumberInput(input, profile.timeout, 1, 3600, value => { profile.timeout = value; }));
        if (profile.kind !== 'chat') {
            new Setting(advanced)
                .setName(ui('尺寸或比例', 'Size or aspect ratio'))
                .addText(input => input.setValue(profile.size ?? '').onChange(value => { profile.size = value; }));
        }
        if (profile.kind === 'video') {
            new Setting(advanced).setName(ui('时长（秒）', 'Duration (seconds)'))
                .addText(input => setNumberInput(input, profile.duration ?? 5, 1, 60, value => { profile.duration = value; }));
        }
        new Setting(advanced)
            .setName(ui('自定义请求头', 'Custom headers'))
            .setDesc(this.original.headers && Object.keys(this.original.headers).length > 0
                ? ui('已保存。留空保留，输入 {} 清空。', 'Saved. Leave blank to keep or enter {} to clear.')
                : ui('可选，填写 JSON 对象。', 'Optional. Enter a JSON object.'))
            .addTextArea(input => {
                input.inputEl.rows = 3;
                input.setValue(this.headersText).onChange(value => { this.headersText = value; });
            });
        const buttons = contentEl.createDiv({ cls: 'modal-button-container' });
        buttons.createEl('button', { text: t('common.cancel') }).onclick = () => this.close();
        const test = buttons.createEl('button', { text: ui('测试当前配置', 'Test current configuration') });
        this.preview = new ModelTestPreview(contentEl, this.tester, this.plugin);
        test.onclick = () => {
            const profile = this.readForm();
            if (profile) void this.preview?.run(profile, test);
        };
        const save = buttons.createEl('button', { text: t('common.save'), cls: 'mod-cta' });
        save.onclick = async () => {
            const profile = this.readForm();
            if (!profile) return;
            save.disabled = true;
            if (await this.saveProfile(profile)) this.close();
            else save.disabled = false;
        };
    }

    private applyPreset(preset: ModelPreset): void {
        const profile = this.profile;
        if (publicEndpoint(profile.endpoint) !== publicEndpoint(preset.endpoint)) {
            profile.apiKey = '';
            this.headersText = '{}';
        }
        this.activePreset = preset;
        Object.assign(profile, {
            provider: preset.provider, protocol: preset.protocol, endpoint: preset.endpoint,
            model: preset.model, name: preset.label, size: preset.size, duration: preset.duration
        });
    }

    private renderPresetDetails(): void {
        const details = this.presetMeta;
        const preset = this.activePreset;
        if (!details) return;
        details.empty();
        if (!preset) return;
        details.createEl('span', { text: preset.label });
        details.createEl('a', {
            text: ui('官方文档', 'API documentation'),
            attr: { href: preset.docs, target: '_blank', rel: 'noopener noreferrer' }
        });
        if (preset.endpoint.includes('volces.com')) {
            details.createEl('p', { cls: 'setting-item-description', text: ui(
                '使用火山方舟专属接入点时，可在接口参数的「模型 ID」填写 Endpoint ID。',
                'For a dedicated Volcengine endpoint, enter its Endpoint ID in the Model ID field.'
            ) });
        }
        if (!preset.dashscope) return;
        const service = preset.dashscope;
        let region = this.profile.endpoint.includes('southeast') || this.profile.endpoint.includes('intl')
            ? dashscopeRegions[1].id : dashscopeRegions[0].id;
        let workspace = /^https:\/\/([^./]+)\.[^.]+\.maas\.aliyuncs\.com/.exec(this.profile.endpoint)?.[1] ?? '';
        const update = () => {
            this.profile.endpoint = dashscopeEndpoint(service, region, workspace.trim());
            this.endpointInput?.setValue(this.profile.endpoint);
        };
        new Setting(details)
            .setName(ui('服务区域', 'Service region'))
            .setDesc(ui('API Key、模型与服务区域需一致。', 'The API key and model must match the region.'))
            .addDropdown(input => {
                input.addOption(dashscopeRegions[0].id, ui('北京', 'Beijing'));
                input.addOption(dashscopeRegions[1].id, ui('新加坡', 'Singapore'));
                input.setValue(region).onChange(value => {
                    region = value === dashscopeRegions[1].id ? dashscopeRegions[1].id : dashscopeRegions[0].id;
                    update();
                });
            });
        new Setting(details)
            .setName(ui('工作空间 ID', 'Workspace ID'))
            .setDesc(ui('选填。留空使用该区域的公共地址。', 'Optional. Leave blank for the regional public URL.'))
            .addText(input => input.setValue(workspace).onChange(value => {
                workspace = value;
                update();
            }));
    }

    private readForm(): ModelProfile | undefined {
        const profile = this.profile;
        const endpoint = profile.endpoint.trim();
        const sameOrigin = publicEndpoint(endpoint) === this.originalOrigin;
        const apiKey = profile.apiKey.trim() || (sameOrigin ? this.original.apiKey : '');
        try {
            modelUrl(endpoint);
            if (!profile.model.trim() || !apiKey) throw new ModelRequestError('settings');
            const parsed: unknown = this.headersText.trim()
                ? JSON.parse(this.headersText) : (sameOrigin ? this.original.headers ?? {} : {});
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
                Object.values(parsed).some(value => typeof value !== 'string')) throw new TypeError();
            const headers = parsed as Record<string, string>;
            new Headers(headers);
            const size = profile.size?.trim() || MODEL_DEFAULTS[profile.kind].size;
            if (profile.protocol === 'runway-video' && !/^\d{3,4}[x*:×]\d{3,4}$/.test(size)) {
                throw new ModelRequestError('parameters');
            }
            return {
                ...profile, name: profile.name.trim() || profile.model.trim(), model: profile.model.trim(), endpoint, apiKey, headers,
                timeout: validNumber(profile.timeout, 1, 3600),
                size: profile.kind === 'chat' ? undefined : size,
                duration: profile.kind === 'video' ? validNumber(profile.duration ?? 5, 1, 60) : undefined
            };
        } catch (error) {
            new Notice(error instanceof ModelRequestError ? error.message :
                ui('请求头必须是键和值均为字符串的有效 JSON 对象。', 'Enter valid JSON headers with string keys and values.'));
            return undefined;
        }
    }

    onClose(): void {
        this.preview?.dispose();
        this.contentEl.empty();
    }
}

function setNumberInput(input: TextComponent, value: number, min: number, max: number, change: (value: number) => void): void {
    input.inputEl.type = 'number';
    input.inputEl.min = String(min);
    input.inputEl.max = String(max);
    input.inputEl.step = '1';
    input.setValue(String(value)).onChange(value => change(Number(value)));
}

function validNumber(value: number, min: number, max: number): number {
    if (!Number.isInteger(value) || value < min || value > max) throw new ModelRequestError('parameters');
    return value;
}

class RemoveModelModal extends Modal {
    constructor(
        app: App, private profile: ModelProfile, private active: boolean, private alternatives: ModelProfile[],
        private remove: (replacement?: string) => Promise<boolean>
    ) { super(app); }

    onOpen(): void {
        this.modalEl.addClass('ai-workbench-remove-model-modal');
        this.setTitle(ui('删除模型档案', 'Delete model profile'));
        this.contentEl.createEl('p', { text: this.profile.name });
        let next: string | undefined;
        const buttons = this.contentEl.createDiv({ cls: 'modal-button-container' });
        buttons.createEl('button', { text: t('common.cancel') }).onclick = () => this.close();
        const confirm = buttons.createEl('button', { text: t('common.delete'), cls: 'mod-warning' });
        if (this.active) {
            confirm.disabled = true;
            new Setting(this.contentEl).setName(ui('删除后的默认模型', 'Default model after deletion')).addDropdown(input => {
                input.addOption('', ui('请选择', 'Select an option'));
                for (const profile of this.alternatives) input.addOption(profile.id, profile.name);
                input.addOption('disable', ui('停用此类模型', 'Disable this model type'));
                input.onChange(value => {
                    next = value === 'disable' ? undefined : value;
                    confirm.disabled = value === '';
                });
            });
            this.contentEl.appendChild(buttons);
        }
        confirm.onclick = async () => {
            confirm.disabled = true;
            if (await this.remove(next)) this.close();
            else confirm.disabled = false;
        };
    }
}

class ModelTestPreview {
    private result: HTMLElement;
    private objectUrl?: string;
    private disposed = false;

    constructor(container: HTMLElement, private tester: ModelTester, private plugin: AIWorkbenchPlugin) {
        this.result = container.createDiv({ cls: 'ai-workbench-model-result', attr: { 'aria-live': 'polite' } });
    }

    async run(profile: ModelProfile, button: HTMLButtonElement): Promise<void> {
        button.disabled = true;
        try {
            const result = await this.tester.run(profile, this.plugin.settings, duration => window.confirm(
                duration
                    ? ui('将提交一次 ' + duration + ' 秒的视频生成测试，可能产生费用。继续？',
                        'Generate a ' + duration + '-second test video? The provider may charge for this call.')
                    : ui('将生成一张测试图片，可能产生费用。继续？', 'Generate one test image? The provider may charge for this call.')
            ), stage => this.showProgress(stage));
            if (!this.disposed && result) this.render(result);
        } catch (error) {
            if (!this.disposed) this.message(error instanceof ModelRequestError ? error.message :
                new ModelRequestError('network').message, 'is-error');
        } finally {
            button.disabled = false;
        }
    }

    private message(text: string, cls = ''): HTMLElement {
        this.clear();
        return this.result.createEl('p', { text, cls });
    }

    private showProgress(stage: TestStage): void {
        if (this.disposed) return;
        if (stage === 'requesting') this.message(ui('正在请求模型…', 'Requesting model…'));
        if (stage === 'waiting') this.message(ui('等待视频生成…', 'Waiting for the video…'));
        if (stage === 'downloading') this.message(ui('正在下载视频…', 'Downloading the video…'));
    }

    private render(result: TestResult): void {
        const success = ui('测试成功', 'Test succeeded');
        if (result.kind === 'chat') {
            this.message(success, 'is-success');
            this.result.createEl('p', { text: result.text });
            return;
        }
        const status = this.message(ui('正在验证媒体预览…', 'Checking the media preview…'));
        const data = new Uint8Array(result.media.bytes.byteLength);
        data.set(result.media.bytes);
        this.objectUrl = URL.createObjectURL(new Blob([data.buffer], { type: result.media.mimeType }));
        const url = this.objectUrl;
        const ready = () => {
            if (this.objectUrl !== url || this.disposed) return;
            status.setText(success);
            status.addClass('is-success');
        };
        const failed = () => {
            if (this.objectUrl === url && !this.disposed) this.message(new ModelRequestError('format').message, 'is-error');
        };
        if (result.kind === 'image') {
            const image = this.result.createEl('img', { attr: { alt: ui('测试生成的图像', 'Generated test image') } });
            image.onload = ready;
            image.onerror = failed;
            image.src = url;
        } else {
            const video = this.result.createEl('video', { attr: { controls: '', preload: 'auto', playsinline: '',
                'aria-label': ui('测试生成的视频', 'Generated test video') } });
            video.onloadeddata = ready;
            video.onerror = failed;
            video.src = url;
        }
    }

    private clear(): void {
        if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
        this.objectUrl = undefined;
        this.result.empty();
    }

    dispose(): void {
        this.disposed = true;
        this.clear();
    }
}
