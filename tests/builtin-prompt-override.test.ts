import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveBuiltinPrompt, BUILTIN_PROMPTS } from '../src/types';

test('builtin prompt override is preferred over the built-in default', () => {
    const prompt = resolveBuiltinPrompt('summarize', { summarize: { prompt: 'custom override' } }, BUILTIN_PROMPTS);
    assert.equal(prompt, 'custom override');
});

test('falls back to the built-in prompt when there is no override', () => {
    const prompt = resolveBuiltinPrompt('summarize', {}, BUILTIN_PROMPTS);
    assert.notEqual(prompt, 'custom override');
    assert.equal(prompt, BUILTIN_PROMPTS.summarize);
});

test('falls back to the summary default for an unknown action', () => {
    const prompt = resolveBuiltinPrompt('unknown', undefined, BUILTIN_PROMPTS);
    assert.equal(prompt, BUILTIN_PROMPTS.summarize);
});
