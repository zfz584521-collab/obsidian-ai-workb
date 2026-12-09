import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const mainSource = await readFile(new URL('../main.ts', import.meta.url), 'utf8');
const styles = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
const settingsSource = await readFile(new URL('../src/settings.ts', import.meta.url), 'utf8');

test('workbench has task tabs and one set of media actions', () => {
    assert.match(mainSource, /id: 'writing'/);
    assert.match(mainSource, /id: 'media'/);
    assert.match(mainSource, /id: 'publishing'/);
    assert.match(mainSource, /createEl\('details', \{\s*cls: 'ai-workbench-category ai-workbench-category--' \+ categoryClass/s);
    assert.match(mainSource, /this\.groupByCategory\(writingPrompts\)/);
    for (const action of ['wechat-images', 'generate-video-prompt', 'generate-video-image', 'generate-video']) {
        const button = new RegExp('ai-workbench-' + action + "(?=[' ])", 'g');
        assert.equal([...mainSource.matchAll(button)].length, 1);
    }
});

test('category cards use restrained accents and neutral action buttons', () => {
    assert.match(
        styles,
        /\.ai-workbench-category::before/,
        'category cards should render a narrow accent bar'
    );
    assert.match(
        styles,
        /\.ai-workbench-category--basic\s*\{/,
        'the basic category should define an accent'
    );
    assert.match(
        styles,
        /\.ai-workbench-category--xiaohongshu\s*\{/,
        'the Xiaohongshu category should define an accent'
    );
    assert.match(
        styles,
        /\.ai-workbench-category-header\s+\.category-count/,
        'the action count should have a dedicated style'
    );
    assert.match(
        styles,
        /\.ai-workbench-category\s+\.ai-workbench-buttons/,
        'category grids should be scoped for compact card spacing'
    );
    assert.match(
        styles,
        /\.ai-workbench-action-btn\.custom\s*\{[^}]*border-style:\s*solid/s,
        'custom action buttons should use a neutral solid border'
    );
});

test('writing excludes the publish-only Xiaohongshu action', () => {
    assert.match(mainSource, /getCustomPromptsService\(\)\.getEnabled\(\)\s*\.filter\(prompt => prompt\.automationAction !== 'xiaohongshu-format-publish'\)/);
});

test('sidebar exposes an AI chat tab with backend chips, agent/group switchers and message log', () => {
    assert.match(mainSource, /id: 'ai'/);
    assert.match(mainSource, /renderChat\(panel\)/);
    assert.match(mainSource, /ai-workbench-chat-log/);
    assert.match(mainSource, /ai-workbench-chat-pop/);
    assert.match(mainSource, /activeChainGroup/);
    assert.match(mainSource, /sess\.messages = \[\]/);
    assert.match(styles, /\.ai-workbench-chat-log/);
    assert.match(styles, /\.bar-btn/);
});

test('custom prompt modal records its owning module', () => {
    assert.match(settingsSource, /private category: string/);
    assert.match(settingsSource, /dropdown\.addOption\(cat\.id/);
    assert.match(settingsSource, /category: this\.category/);
});

test('chat panel persists backend, preferences and per-session history', () => {
    assert.match(mainSource, /this\.plugin\.settings\.chat/);
    assert.match(mainSource, /persistChatSettings\(\)/);
    assert.match(mainSource, /sess\.messages\.push/);
    assert.match(mainSource, /activeSessionId/);
    assert.match(mainSource, /createChatSession/);
    assert.match(mainSource, /RenameSessionModal/);
    assert.match(mainSource, /renderSessionMenu/);
    assert.match(mainSource, /slice\(-100\)/);
});

test('chat panel offers direct text model profile selection', () => {
    assert.match(mainSource, /activeModel\(this\.plugin\.settings, 'chat'\)/);
    assert.match(mainSource, /activeProfile\.chat/);
    assert.match(mainSource, /syncActiveProfileToLegacy\(this\.plugin\.settings\)/);
    assert.match(mainSource, /updateSettings\(this\.settings\.api\)|updateSettings\(this\.plugin\.settings\.api\)/);
    assert.match(mainSource, /renderModelMenu/);
    assert.match(styles, /\.bar-btn/);
});

test('chat answer supports copy, append to note, retry and markdown rendering', () => {
    assert.match(mainSource, /MarkdownRenderer\.renderMarkdown/);
    assert.match(mainSource, /msg-actions/);
    assert.match(mainSource, /fileService\.append/);
    assert.match(mainSource, /const resend = /);
    assert.match(mainSource, /autoGrow/);
    assert.match(mainSource, /replaceSelection\(/);
    assert.match(mainSource, /替换选区/);
    assert.match(mainSource, /resetRetrySnapshot/);
    assert.match(styles, /\.msg-actions/);
    assert.match(styles, /\.bubble\.is-error/);
});

test('chat panel streams answers with stop control and aborted state', () => {
    assert.match(mainSource, /chatStream\(/);
    assert.match(mainSource, /streamController/);
    assert.match(mainSource, /is-stop/);
    assert.match(mainSource, /is-stopped/);
    assert.match(mainSource, /stream-cursor/);
    assert.match(styles, /\.stream-cursor/);
});

test('sidebar categories support hiding and restoring', () => {
    assert.match(mainSource, /this\.plugin\.settings\.hiddenCategories/);
    assert.match(mainSource, /ai-workbench-category-eye/);
    assert.match(mainSource, /ai-workbench-category-tray/);
});

test('category cards are draggable to reorder and persist order', () => {
    assert.match(mainSource, /this\.plugin\.settings\.categoryOrder/);
    assert.match(mainSource, /ai-workbench-category-list/);
    assert.match(mainSource, /group\.draggable = true/);
    assert.match(mainSource, /getDragAfterElement\(/);
    assert.match(styles, /\.ai-workbench-category-grip/);
    assert.match(styles, /\.ai-workbench-category\.dragging/);
});

test('prompt buttons can be dragged onto another module to reassign it', () => {
    assert.match(mainSource, /draggable-action/);
    assert.match(mainSource, /btn\.dataset\.promptId = prompt\.id/);
    assert.match(mainSource, /update\(promptId, \{ category: categoryId \}\)/);
    assert.match(styles, /\.ai-workbench-action-btn\.btn-dragging/);
    assert.match(styles, /\.ai-workbench-buttons\.drop-over/);
});

test('prompt buttons can be reordered within the same module', () => {
    assert.match(mainSource, /reorderCategory\(categoryId, orderedIds\)/);
    assert.match(mainSource, /getDragAfterButton\(/);
});

test('note action buttons can be reordered within the note actions module', () => {
    assert.match(mainSource, /this\.plugin\.settings\.builtInOrder/);
    assert.match(mainSource, /builtin-action/);
    assert.match(mainSource, /btn\.dataset\.action = type/);
});

test('builtin note actions render as a card inside the unified module list', () => {
    assert.match(mainSource, /ai-workbench-category--builtin/);
    assert.match(mainSource, /builtinCard\.dataset\.category = 'builtin'/);
    assert.match(mainSource, /hiddenCategories\.includes\('builtin'\)/);
    assert.match(mainSource, /toggleHidden\('builtin'\)/);
});

test('builtin actions support editing prompt overrides and removal with restore', () => {
    assert.match(mainSource, /this\.plugin\.settings\.hiddenBuiltinActions/);
    assert.match(mainSource, /this\.plugin\.settings\.builtinActionOverrides/);
    assert.match(mainSource, /new BuiltinPromptModal\(/);
    assert.match(mainSource, /new BuiltinActionsManageModal\(/);
    assert.match(mainSource, /clean\.outputMode/);
    assert.match(mainSource, /ai-workbench-buttons/);
});

test('writing sidebar exposes create-prompt and import-preset entries', () => {
    assert.match(mainSource, /ai-workbench-template-header/);
    assert.match(mainSource, /ai-workbench-entry-btn/);
    assert.match(mainSource, /new CustomPromptModal\(this\.app/);
    assert.match(mainSource, /showPresetImportModal/);
});
