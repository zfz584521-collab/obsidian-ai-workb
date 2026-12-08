import assert from 'node:assert/strict';
import test from 'node:test';
import { CustomPromptsService } from '../src/services/custom-prompts';
import { CustomPrompt } from '../src/types';

const makePrompt = (id: string, category: string): CustomPrompt => ({
    id,
    name: id,
    description: '',
    prompt: '',
    outputMode: 'append',
    category,
    enabled: true,
    createdAt: 0,
    updatedAt: 0
});

test('reorderCategory reorders only prompts in that category and keeps others in place', () => {
    const prompts = [makePrompt('a', 'basic'), makePrompt('b', 'basic'), makePrompt('c', 'video'), makePrompt('d', 'basic')];
    const service = new CustomPromptsService({ prompts });

    service.reorderCategory('basic', ['d', 'a', 'b']);

    assert.deepEqual(service.getAll().map(p => p.id), ['c', 'd', 'a', 'b']);
});

test('reorderCategory keeps unlisted prompts at the end of the category', () => {
    const prompts = [makePrompt('a', 'basic'), makePrompt('b', 'basic'), makePrompt('c', 'basic')];
    const service = new CustomPromptsService({ prompts });

    service.reorderCategory('basic', ['c']);

    assert.deepEqual(service.getAll().map(p => p.id), ['c', 'a', 'b']);
});

test('reorderCategory leaves other categories untouched', () => {
    const prompts = [makePrompt('a', 'basic'), makePrompt('x', 'video'), makePrompt('b', 'basic'), makePrompt('y', 'video')];
    const service = new CustomPromptsService({ prompts });

    service.reorderCategory('basic', ['b', 'a']);

    assert.deepEqual(service.getAll().filter(p => p.category === 'video').map(p => p.id), ['x', 'y']);
});
