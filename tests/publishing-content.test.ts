import assert from 'node:assert/strict';
import test from 'node:test';
import {
    applyPlatformOverride,
    createIdempotencyKey,
    extractTitle,
    extractTitleOptions,
    findMediaReferences,
    preparePlatformBody,
    preparePublishBody,
    stripFrontmatter
} from '../src/publishing/content';
import {
    validateCommonContent,
    validatePlatformConfiguration,
    validateServiceUrl
} from '../src/publishing/validation';
import { PlatformSettings, PublishContent } from '../src/publishing/types';

const baseContent: PublishContent = {
    sourcePath: 'Notes/example.md',
    title: 'Base title',
    bodyMarkdown: 'Base body',
    images: [],
    tags: ['base']
};

const webhookSettings: PlatformSettings = {
    enabled: true,
    connectionType: 'webhook',
    official: {},
    webhook: {
        url: 'https://relay.example.com/draft',
        mediaUploadUrl: '',
        authType: 'none',
        token: '',
        headers: {},
        signingSecret: ''
    },
    defaults: {}
};

test('extractTitle follows frontmatter, h1, then filename priority', () => {
    assert.equal(extractTitle('# Heading\nBody', 'File name', 'Frontmatter'), 'Frontmatter');
    assert.equal(extractTitle('# Heading\nBody', 'File name'), 'Heading');
    assert.equal(extractTitle('Body', 'File name'), 'File name');
});

test('stripFrontmatter removes only the leading frontmatter block', () => {
    assert.equal(
        stripFrontmatter('---\ntitle: Example\n---\n# Heading\n---\nBody'),
        '# Heading\n---\nBody'
    );
});

test('extractTitleOptions reads article-provided title candidates before body marker', () => {
    const markdown = [
        '标题选项：',
        '1. 别再拿 AI 当搜索引擎了',
        '2、用 Claude 和 Obsidian 搭建第二大脑',
        '- 让知识库自己长大的方法',
        '',
        '【正文】',
        '',
        '真正的正文'
    ].join('\n');

    assert.deepEqual(extractTitleOptions(markdown, 'fallback'), [
        '别再拿 AI 当搜索引擎了',
        '用 Claude 和 Obsidian 搭建第二大脑',
        '让知识库自己长大的方法'
    ]);
});

test('extractTitleOptions reads numbered Chinese title labels before opening marker', () => {
    const markdown = [
        '标题候选：',
        '标题一：Obsidian网页剪藏工具完全教程：从零基础到高效',
        '标题二：收藏不是学习，Obsidian Web Clipper 才是知识入口',
        '标题三：让网页剪藏真正变成自己的知识',
        '',
        '【开头】',
        '正文内容'
    ].join('\n');

    assert.deepEqual(extractTitleOptions(markdown, 'fallback'), [
        'Obsidian网页剪藏工具完全教程：从零基础到高效',
        '收藏不是学习，Obsidian Web Clipper 才是知识入口',
        '让网页剪藏真正变成自己的知识'
    ]);
});

test('extractTitleOptions reads titles from decorative title option sections', () => {
    const markdown = [
        '# 2万字超长实战 Karpathy 的 LLM Wiki！别再把 AI 当聊天工具了',
        '',
        '—— 标题选项 ——',
        '1. Karpathy都在用的外脑搭建法：Claude+Obsidian，让你的知识自动复利',
        '2. 别再问完就忘了！手把手教你搭一个越问越聪明的个人知识库',
        '3. 给 AI 配一个“无限记忆卡”：零基础搭建会自我繁殖的第二大脑',
        '',
        '—— 正文 ——',
        '',
        '【开头】',
        '正文内容'
    ].join('\n');

    assert.deepEqual(extractTitleOptions(markdown, 'fallback').slice(0, 3), [
        'Karpathy都在用的外脑搭建法：Claude+Obsidian，让你的知识自动复利',
        '别再问完就忘了！手把手教你搭一个越问越聪明的个人知识库',
        '给 AI 配一个“无限记忆卡”：零基础搭建会自我繁殖的第二大脑'
    ]);
});

test('preparePublishBody removes body marker and all planning content above it', () => {
    const markdown = [
        '标题选项：',
        '1. 候选标题',
        '',
        '摘要：这部分不应该进正文',
        '',
        '【正文】',
        '',
        '## 第一节',
        '',
        '正文内容'
    ].join('\n');

    assert.equal(preparePublishBody(markdown), '## 第一节\n\n正文内容');
});

test('preparePublishBody uses opening marker as body start and removes structural markers', () => {
    const markdown = [
        '标题候选：',
        '标题一：候选标题',
        '',
        '【开头】',
        '开头正文',
        '',
        '【结尾】',
        '结尾正文'
    ].join('\n');

    assert.equal(preparePublishBody(markdown), '开头正文\n\n结尾正文');
});

test('preparePublishBody treats decorative正文 divider as body start', () => {
    const markdown = [
        '—— 标题选项 ——',
        '1. 候选标题',
        '',
        '—— 正文 ——',
        '',
        '【开头】',
        '正文内容'
    ].join('\n');

    assert.equal(preparePublishBody(markdown), '正文内容');
});

test('preparePublishBody removes image-task annotation lines from the body', () => {
    const markdown = [
        '哈喽我是石榴爸爸，最近挖到全网最干的 LLM 知识库搭建长文。',
        '',
        '【配图1 - 位置：开头下方】',
        '🖼️ 图片描述：年轻人坐在明亮的书桌前，对着笔记本电脑查看知识图谱界面',
        '🎨 AI绘图提示词：明亮现代的居家办公场景，暖色调清新科技风，high quality',
        '位置：开头下方',
        '',
        '你现在用 AI 的方式，本质上就是在用一个失忆的搜索引擎。'
    ].join('\n');

    assert.equal(
        preparePublishBody(markdown),
        '哈喽我是石榴爸爸，最近挖到全网最干的 LLM 知识库搭建长文。\n\n你现在用 AI 的方式，本质上就是在用一个失忆的搜索引擎。'
    );
});

test('preparePublishBody removes the whole image-failure quote block', () => {
    const markdown = [
        '正常正文段落。',
        '',
        '> [!warning] 配图生成失败',
        '> 本位置的图片未生成成功：任务超时',
        '> 提示词：bright office scene',
        '',
        '后续正常正文。'
    ].join('\n');

    assert.equal(preparePublishBody(markdown), '正常正文段落。\n\n后续正常正文。');
});

test('preparePublishBody strips internal workflow sections as a whole', () => {
    const markdown = [
        '开头正文段落。',
        '',
        '结尾正文段落。',
        '',
        '## AI 短视频提示词',
        '把文案改写成视频提示词。',
        '',
        '## AI 短视频参考图',
        '![[assets/ref-01.png]]',
        '',
        '## AI 生成短视频',
        '![[assets/video-01.mp4]]',
        '',
        '## AI 合成长视频',
        '![[assets/video-merged-01.mp4]]',
        '',
        '## 配图',
        '![[assets/inline-01.png]]'
    ].join('\n');

    assert.equal(preparePublishBody(markdown), '开头正文段落。\n\n结尾正文段落。');
});

test('preparePlatformBody keeps images but drops video embeds for article platforms', () => {
    const markdown = [
        '开头正文段落。',
        '',
        '结尾正文段落。',
        '',
        '![[assets/body-image.png]]',
        '![[assets/body-clip.mp4]]',
        '',
        '## AI 生成短视频',
        '![[assets/video-01.mp4]]'
    ].join('\n');

    assert.equal(
        preparePlatformBody(markdown, 'wechat'),
        '开头正文段落。\n\n结尾正文段落。\n\n![[assets/body-image.png]]'
    );
});

test('preparePlatformBody drops both image and video embeds for video platforms', () => {
    const markdown = [
        '口播文案开头。',
        '',
        '口播文案结尾。',
        '',
        '![[assets/body-image.png]]',
        '![[assets/body-clip.mp4]]',
        '',
        '## AI 短视频参考图',
        '![[assets/ref-01.png]]'
    ].join('\n');

    assert.equal(
        preparePlatformBody(markdown, 'douyin'),
        '口播文案开头。\n\n口播文案结尾。'
    );
});

test('findMediaReferences reads wiki embeds and markdown images', () => {
    assert.deepEqual(findMediaReferences(
        '![[assets/cover.png]]\n![Alt](https://example.com/a.jpg)\n![[clip.mp4]]'
    ), [
        { kind: 'image', path: 'assets/cover.png', source: 'vault' },
        { kind: 'image', path: 'https://example.com/a.jpg', source: 'remote' },
        { kind: 'video', path: 'clip.mp4', source: 'vault' }
    ]);
});

test('findMediaReferences tolerates malformed URL encoding', () => {
    assert.deepEqual(findMediaReferences('![[assets/100%cover.png]]'), [{
        kind: 'image',
        path: 'assets/100%cover.png',
        source: 'vault'
    }]);
});

test('applyPlatformOverride only replaces explicit fields', () => {
    const merged = applyPlatformOverride(baseContent, {
        title: 'X title',
        cover: null
    });

    assert.equal(merged.title, 'X title');
    assert.equal(merged.bodyMarkdown, baseContent.bodyMarkdown);
    assert.equal(merged.cover, undefined);
    assert.notEqual(merged.tags, baseContent.tags);
});

test('createIdempotencyKey is stable and platform specific', async () => {
    const first = await createIdempotencyKey('task-1', 'wechat', baseContent);
    const second = await createIdempotencyKey('task-1', 'wechat', baseContent);
    const otherPlatform = await createIdempotencyKey('task-1', 'x', baseContent);

    assert.equal(first, second);
    assert.notEqual(first, otherPlatform);
    assert.match(first, /^task-1-wechat-[a-f0-9]{64}$/);
});

test('validateServiceUrl permits HTTPS and local HTTP only', () => {
    assert.equal(validateServiceUrl('https://relay.example.com'), true);
    assert.equal(validateServiceUrl('http://localhost:8787'), true);
    assert.equal(validateServiceUrl('http://127.0.0.1:8787'), true);
    assert.equal(validateServiceUrl('http://relay.example.com'), false);
});

test('validateCommonContent requires title and either body or video', () => {
    assert.deepEqual(
        validateCommonContent({ ...baseContent, title: '', bodyMarkdown: '' }).map(issue => issue.code),
        ['TITLE_REQUIRED', 'CONTENT_REQUIRED']
    );
});

test('webhook configuration requires media URL when local media exists', () => {
    const content: PublishContent = {
        ...baseContent,
        images: [{
            kind: 'image',
            source: 'vault',
            path: 'assets/image.png',
            name: 'image.png'
        }]
    };

    assert.deepEqual(
        validatePlatformConfiguration('wechat', webhookSettings, content).map(issue => issue.code),
        ['MEDIA_UPLOAD_URL_REQUIRED']
    );
});

test('unsupported official mode returns an actionable issue', () => {
    assert.deepEqual(
        validatePlatformConfiguration('x', {
            ...webhookSettings,
            connectionType: 'official'
        }, baseContent),
        [{
            code: 'OFFICIAL_API_UNAVAILABLE',
            field: 'connectionType',
            message: 'X 当前不提供本插件可用的草稿接口，请改用 Webhook'
        }]
    );
});
