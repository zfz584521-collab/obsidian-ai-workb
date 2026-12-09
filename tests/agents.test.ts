import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SETTINGS, type WorkbenchSettings } from '../src/types';
import {
    migrateAgentSettings,
    resolveAgent,
    enabledAgents,
    buildAgentChain,
    agentModelProfile,
    addAgent,
    updateAgent,
    duplicateAgent,
    removeAgent,
    toggleAgent,
    moveAgent,
    defaultAssistantAgent,
    presetAgents,
    DEFAULT_AGENT_ID,
    migrateChainGroups,
    resolveGroup,
    groupNodes,
    addChainGroup,
    updateChainGroup,
    duplicateChainGroup,
    removeChainGroup,
    toggleChainGroup,
    moveChainGroup,
    addChainNode,
    removeChainNode,
    moveChainNode,
    DEFAULT_GROUP_ID
} from '../src/services/agents';

function freshSettings(): WorkbenchSettings {
    return structuredClone(DEFAULT_SETTINGS);
}

test('first run seeds default assistant plus five preset agents and selects the default', () => {
    const settings = freshSettings();
    migrateAgentSettings(settings, undefined);
    assert.equal(settings.agents.length, 1 + presetAgents().length);
    assert.equal(settings.activeAgent, DEFAULT_AGENT_ID);
    assert.equal(settings.agents[0].name, '默认助手');
    const names = settings.agents.map(a => a.name);
    assert.deepEqual(names.slice(1), ['选题', '写作', '配图', '视频生成', '发布']);
    assert.ok(settings.agents.every(a => a.enabled));
});

test('legacy persisted agents are sanitized and active agent falls back safely', () => {
    const settings = freshSettings();
    migrateAgentSettings(settings, {
        activeAgent: 'missing-id',
        agents: [
            { id: 'a1', name: '  写作  ', enabled: false, contextScope: 'bogus', outputMode: 'bogus', temperature: 9, tools: ['summarize', 5] },
            { id: 'a2', name: '选题', enabled: true }
        ]
    });
    assert.equal(settings.agents.length, 2);
    const a1 = settings.agents[0];
    assert.equal(a1.name, '写作');
    assert.equal(a1.contextScope, 'note+selection');
    assert.equal(a1.outputMode, 'append');
    assert.equal(a1.temperature, 2);
    assert.deepEqual(a1.tools, ['summarize']);
    // 选中项缺失且 a1 停用，回退到第一个启用项 a2
    assert.equal(settings.activeAgent, 'a2');
});

test('resolveAgent prefers selected enabled, otherwise first enabled, otherwise first', () => {
    const settings = freshSettings();
    migrateAgentSettings(settings, undefined);
    const [def, topic, write] = settings.agents;
    toggleAgent(settings, def.id, false);
    assert.equal(resolveAgent(settings.agents, write.id)?.id, write.id);
    assert.equal(resolveAgent(settings.agents, def.id)?.id, topic.id); // def 停用 → 首个启用
    toggleAgent(settings, topic.id, false);
    toggleAgent(settings, write.id, false);
    for (const a of settings.agents.filter(x => x.enabled)) toggleAgent(settings, a.id, false);
    assert.equal(resolveAgent(settings.agents, '')?.id, def.id); // 全停用 → 第一项
});

test('add / update / duplicate / remove keep active agent valid', () => {
    const settings = freshSettings();
    migrateAgentSettings(settings, undefined);
    const created = addAgent(settings, { name: '评审', systemPrompt: '你是评审。' });
    assert.ok(created.id.startsWith('agent_'));
    assert.equal(created.temperature, 0.7);

    const updated = updateAgent(settings, created.id, { name: '复审', temperature: 0.4 });
    assert.equal(updated?.name, '复审');
    assert.equal(updated?.temperature, 0.4);

    const copy = duplicateAgent(settings, created.id);
    assert.equal(copy?.name, '复审 副本');
    assert.notEqual(copy?.id, created.id);
    assert.equal(settings.agents[settings.agents.findIndex(a => a.id === created.id) + 1].id, copy?.id);

    settings.activeAgent = created.id;
    assert.equal(removeAgent(settings, created.id), true);
    assert.notEqual(settings.activeAgent, created.id);
    assert.ok(settings.agents.some(a => a.id === copy?.id));
});

test('toggle and move update state and order', () => {
    const settings = freshSettings();
    migrateAgentSettings(settings, undefined);
    const first = settings.agents[0];
    const second = settings.agents[1];
    toggleAgent(settings, second.id, false);
    assert.deepEqual(enabledAgents(settings.agents).map(a => a.id), settings.agents.filter(a => a.id !== second.id).map(a => a.id));

    moveAgent(settings, first.id, 1);
    assert.equal(settings.agents[0].id, second.id);
    assert.equal(settings.agents[1].id, first.id);
    // 越界移动被忽略
    moveAgent(settings, settings.agents[0].id, -1);
    assert.equal(settings.agents[0].id, second.id);
});

test('chain keeps list order and skips disabled nodes', () => {
    const settings = freshSettings();
    migrateAgentSettings(settings, undefined);
    toggleAgent(settings, settings.agents[2].id, false);
    const chain = buildAgentChain(settings.agents);
    assert.equal(chain.length, settings.agents.length - 1);
    assert.ok(chain.every(a => a.enabled));
    assert.deepEqual(chain.map(a => a.id), settings.agents.filter(a => a.enabled).map(a => a.id));
});

test('agentModelProfile binds a chat profile, empty id falls back to default, image/video ignored', () => {
    const settings = freshSettings();
    settings.profiles = [
        { id: 'chat-1', kind: 'chat', name: '豆包', provider: 'custom', endpoint: '', apiKey: '', model: 'doubao', timeout: 60, headers: {}, createdAt: 0 },
        { id: 'img-1', kind: 'image', name: 'Seedream', provider: 'custom', endpoint: '', apiKey: '', model: 'seedream', timeout: 120, headers: {}, createdAt: 0 }
    ];
    const agent = addAgent(settings, { name: '写作', modelProfileId: 'chat-1' });
    assert.equal(agentModelProfile(agent, settings.profiles)?.id, 'chat-1');
    const loose = addAgent(settings, { name: '泛用', modelProfileId: '' });
    assert.equal(agentModelProfile(loose, settings.profiles), undefined);
    const wrong = addAgent(settings, { name: '错绑', modelProfileId: 'img-1' });
    assert.equal(agentModelProfile(wrong, settings.profiles), undefined);
});

test('default assistant carries the built-in default system prompt', () => {
    const assistant = defaultAssistantAgent();
    assert.ok(assistant.systemPrompt.length > 0);
    assert.equal(assistant.modelProfileId, '');
    assert.equal(assistant.outputMode, 'append');
});

// ============ Chain groups ============

function freshWithAgents(): WorkbenchSettings {
    const settings = freshSettings();
    migrateAgentSettings(settings, undefined);
    return settings;
}

test('first run seeds a default group from enabled agents and selects it', () => {
    const settings = freshWithAgents();
    migrateChainGroups(settings, undefined);
    assert.equal(settings.chainGroups.length, 1);
    const group = settings.chainGroups[0];
    assert.equal(group.id, DEFAULT_GROUP_ID);
    assert.deepEqual(group.agentIds, settings.agents.filter(a => a.enabled).map(a => a.id));
    assert.equal(settings.activeChainGroup, DEFAULT_GROUP_ID);
});

test('persisted groups drop dangling agent refs and fall back active group safely', () => {
    const settings = freshWithAgents();
    const [a1, a2] = settings.agents;
    migrateChainGroups(settings, {
        activeChainGroup: 'missing',
        chainGroups: [
            { id: 'g1', name: '公众号', enabled: false, agentIds: [a1.id, 'ghost-id', 5] },
            { id: 'g2', name: '朋友圈', enabled: true, agentIds: [a2.id] }
        ]
    });
    assert.equal(settings.chainGroups.length, 2);
    assert.deepEqual(settings.chainGroups[0].agentIds, [a1.id]);
    // g1 停用、选中项缺失，回退到第一个启用组 g2
    assert.equal(settings.activeChainGroup, 'g2');
});

test('resolveGroup prefers selected enabled, otherwise first enabled, otherwise first', () => {
    const settings = freshWithAgents();
    migrateChainGroups(settings, undefined);
    const g1 = settings.chainGroups[0];
    const g2 = addChainGroup(settings, { name: '朋友圈' });
    const g3 = addChainGroup(settings, { name: '短视频' });
    assert.equal(resolveGroup(settings.chainGroups, g2.id)?.id, g2.id);
    toggleChainGroup(settings, g2.id, false);
    assert.equal(resolveGroup(settings.chainGroups, g2.id)?.id, g1.id); // g2 停用 → 首个启用
    toggleChainGroup(settings, g1.id, false);
    toggleChainGroup(settings, g3.id, false);
    assert.equal(resolveGroup(settings.chainGroups, '')?.id, g1.id); // 全停用 → 第一项
});

test('groupNodes keeps group order and filters disabled or dangling nodes', () => {
    const settings = freshWithAgents();
    const [a1, a2, a3] = settings.agents;
    const group = addChainGroup(settings, { name: '写作组', agentIds: [a3.id, a1.id, 'ghost', a2.id] });
    toggleAgent(settings, a2.id, false);
    const nodes = groupNodes(group, settings.agents);
    assert.deepEqual(nodes.map(a => a.id), [a3.id, a1.id]);
});

test('group add / update / duplicate / remove keep active group valid', () => {
    const settings = freshWithAgents();
    migrateChainGroups(settings, undefined);
    const created = addChainGroup(settings, { name: '公众号', description: '图文' });
    assert.ok(created.id.startsWith('group_'));

    const updated = updateChainGroup(settings, created.id, { name: '公众号推文' });
    assert.equal(updated?.name, '公众号推文');

    const copy = duplicateChainGroup(settings, created.id);
    assert.equal(copy?.name, '公众号推文 副本');
    assert.notEqual(copy?.id, created.id);

    settings.activeChainGroup = created.id;
    assert.equal(removeChainGroup(settings, created.id), true);
    assert.notEqual(settings.activeChainGroup, created.id);
    assert.ok(settings.chainGroups.some(g => g.id === copy?.id));
});

test('toggle and move chain groups update state and order', () => {
    const settings = freshWithAgents();
    migrateChainGroups(settings, undefined);
    const g1 = settings.chainGroups[0];
    const g2 = addChainGroup(settings, { name: '朋友圈' });
    toggleChainGroup(settings, g2.id, false);
    assert.deepEqual(settings.chainGroups.filter(g => g.enabled).map(g => g.id), [g1.id]);

    moveChainGroup(settings, g1.id, 1);
    assert.equal(settings.chainGroups[0].id, g2.id);
    assert.equal(settings.chainGroups[1].id, g1.id);
    moveChainGroup(settings, settings.chainGroups[0].id, -1);
    assert.equal(settings.chainGroups[0].id, g2.id);
});

test('chain node add dedupes, remove and move update order', () => {
    const settings = freshWithAgents();
    const [a1, a2, a3] = settings.agents;
    const group = addChainGroup(settings, { name: '编排', agentIds: [a1.id] });

    addChainNode(settings, group.id, a2.id);
    addChainNode(settings, group.id, a2.id); // 重复添加被忽略
    assert.deepEqual(group.agentIds, [a1.id, a2.id]);

    moveChainNode(settings, group.id, 0, 1);
    assert.deepEqual(group.agentIds, [a2.id, a1.id]);

    removeChainNode(settings, group.id, 0);
    assert.deepEqual(group.agentIds, [a1.id]);

    addChainNode(settings, group.id, a3.id);
    moveChainNode(settings, group.id, 1, -1);
    assert.deepEqual(group.agentIds, [a3.id, a1.id]);
});
