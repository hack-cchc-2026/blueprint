const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateText, tool } = require('ai');
const { z } = require('zod');
const { createAppModel } = require('../api/dist/ai/openai-model');

test('Luna uses supported chat parameters without changing other models', async (t) => {
  const previous = process.env.OPENAI_MODEL;
  t.after(() => {
    if (previous === undefined) delete process.env.OPENAI_MODEL;
    else process.env.OPENAI_MODEL = previous;
  });
  delete process.env.OPENAI_MODEL;
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    requests.push(JSON.parse(init.body));
    return Response.json({ choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }] });
  });
  const request = () => ({ model: createAppModel('test').model, prompt: 'test', temperature: 0, maxTokens: 64 });
  await generateText(request());
  await generateText({ ...request(), tools: { lookup: tool({ parameters: z.object({}) }) } });
  process.env.OPENAI_MODEL = 'gpt-4o-mini';
  await generateText(request());

  const [plain, withTools, other] = requests;
  assert.equal(plain.model, 'gpt-6-luna');
  assert.equal(plain.temperature, undefined);
  assert.equal(plain.reasoning_effort, undefined);
  assert.equal(withTools.reasoning_effort, 'none');
  assert.equal(withTools.max_completion_tokens, 64);
  assert.equal(withTools.max_tokens, undefined);
  assert.equal(other.max_tokens, 64);
  assert.equal(other.temperature, 0);
});
