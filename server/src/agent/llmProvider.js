// Thin adapter for any OpenAI-style "chat completions" API with function calling.
// Groq and Gemini both expose this format, so one adapter covers all three:
//   LLM_PROVIDER=groq                -> https://api.groq.com/openai/v1
//   LLM_PROVIDER=gemini              -> https://generativelanguage.googleapis.com/v1beta/openai
//   LLM_PROVIDER=openai-compatible   -> LLM_BASE_URL (e.g. https://api.openai.com/v1)
const BASE_URLS = {
  groq: 'https://api.groq.com/openai/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
};

function toWireMessages(system, messages) {
  const wire = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'tool') {
      wire.push({ role: 'tool', tool_call_id: m.toolCallId, content: m.content });
    } else if (m.role === 'assistant' && m.toolCalls?.length) {
      wire.push({
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls.map((c) => ({
          id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) },
        })),
      });
    } else {
      wire.push({ role: m.role, content: m.content });
    }
  }
  return wire;
}

export function createProvider({ provider, apiKey, model, baseUrl }) {
  const url = BASE_URLS[provider] ?? (provider === 'openai-compatible' ? baseUrl : null);
  if (!url) throw new Error('LLM_PROVIDER must be gemini, groq, or openai-compatible (with LLM_BASE_URL)');
  if (!apiKey || !model) throw new Error('LLM_API_KEY and LLM_MODEL are required');

  return {
    async chat({ system, messages, tools }) {
      const res = await fetch(`${url.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: toWireMessages(system, messages),
          tools: tools.map((t) => ({ type: 'function', function: t })),
          tool_choice: 'auto',
        }),
        signal: AbortSignal.timeout(30000),
      });
      // Never include the response body or key in errors (could echo the prompt).
      if (!res.ok) throw new Error(`LLM request failed with status ${res.status}`);

      const msg = (await res.json()).choices?.[0]?.message ?? {};
      const toolCalls = (msg.tool_calls ?? []).map((c, i) => {
        let args = {};
        try { args = JSON.parse(c.function?.arguments || '{}'); } catch { /* bad JSON -> no args, tool will reject */ }
        return { id: c.id || `call_${i}`, name: c.function?.name, args };
      });
      return { text: msg.content ?? '', toolCalls };
    },
  };
}
