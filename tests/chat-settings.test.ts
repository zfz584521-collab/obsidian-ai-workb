import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SETTINGS, migrateChatSettings } from '../src/types';

test('default chat settings persist backend, preferences and empty sessions', () => {
    assert.equal(DEFAULT_SETTINGS.chat.backend, 'model');
    assert.equal(DEFAULT_SETTINGS.chat.attachNote, true);
    assert.equal(DEFAULT_SETTINGS.chat.attachSelection, false);
    assert.deepEqual(DEFAULT_SETTINGS.chat.sessions, []);
    assert.equal(DEFAULT_SETTINGS.chat.activeSessionId, '');
});

test('migrate legacy single-session history into one chat session', () => {
    const migrated = migrateChatSettings({ history: [{ role: 'user', text: 'hi', timestamp: 1 }] });
    assert.equal(migrated.sessions.length, 1);
    assert.equal(migrated.activeSessionId, migrated.sessions[0].id);
    assert.deepEqual(migrated.sessions[0].messages, [{ role: 'user', text: 'hi', timestamp: 1 }]);
});

test('migrate keeps existing sessions and active session', () => {
    const first = migrateChatSettings({});
    const second = migrateChatSettings({ sessions: first.sessions, activeSessionId: first.activeSessionId });
    assert.equal(second.sessions.length, 1);
    assert.equal(second.activeSessionId, first.activeSessionId);
});

test('default settings hide no sidebar categories', () => {
    assert.deepEqual(DEFAULT_SETTINGS.hiddenCategories, []);
    assert.deepEqual(DEFAULT_SETTINGS.categoryOrder, []);
    assert.deepEqual(DEFAULT_SETTINGS.builtInOrder, []);
    assert.deepEqual(DEFAULT_SETTINGS.hiddenBuiltinActions, []);
    assert.deepEqual(DEFAULT_SETTINGS.builtinActionOverrides, {});
});
