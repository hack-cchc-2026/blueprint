import { createOpenAI } from '@ai-sdk/openai';

const luna = 'gpt-6-luna';

export function getOpenAIModelName(): string {
  return process.env.OPENAI_MODEL?.trim() || luna;
}

export function createAppModel(apiKey: string, structuredOutputs = false) {
  const modelName = getOpenAIModelName();
  const provider = createOpenAI({
    apiKey,
    baseURL: process.env.OPENAI_BASE_URL?.trim() || undefined,
    // The installed SDK uses legacy Chat Completions parameters for Luna.
    fetch: modelName === luna ? (url, init) => {
      if (typeof init?.body !== 'string') return fetch(url, init);
      const body = JSON.parse(init.body);
      if (body.tools?.length) body.reasoning_effort = 'none';
      else delete body.temperature;
      if (body.max_tokens != null) {
        body.max_completion_tokens = body.max_tokens;
        delete body.max_tokens;
      }
      return fetch(url, { ...init, body: JSON.stringify(body) });
    } : undefined,
  });
  return { modelName, model: provider(modelName, structuredOutputs ? { structuredOutputs: true } : {}) };
}
