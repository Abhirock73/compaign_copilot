// Scripted fake LLM for tests: no network, no API key.
// steps = array of either a turn object { text, toolCalls } or a function (messages) => turn.
// Each call to chat() returns the next step.
export function createScriptedProvider(steps) {
  let i = 0;
  return {
    calls: 0,
    async chat({ messages }) {
      this.calls++;
      const step = steps[Math.min(i++, steps.length - 1)];
      const turn = typeof step === 'function' ? step(messages) : step;
      return { text: turn.text ?? '', toolCalls: turn.toolCalls ?? [] };
    },
  };
}
