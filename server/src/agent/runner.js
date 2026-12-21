// Tool-call loop. Provider-agnostic: `provider` is any object with
//   async chat({ system, messages, tools }) -> { text, toolCalls: [{ id, name, args }] }
// Real adapters live in llmProvider.js; tests inject a scripted mock (no network, no API key).
import { executeTool, toolDefinitions } from '../tools/index.js';
import { isAmbiguousAudience, CLARIFYING_QUESTION } from './guard.js';

const MAX_STEPS = 6;

function systemPrompt() {
  return [
    'You are Campaign Copilot, an assistant for a brand admin. Today is ' + new Date().toISOString().slice(0, 10) + '.',
    'Use tools for every fact; never invent ids, names or counts.',
    'To find "last week\'s webinar", call listEvents first and pick the event by its date.',
    'Audience filters: "attended but no review" = attended:true, hasReview:false. "left a review" = hasReview:true (and attended:true).',
    'Always call createCampaignDraft with an explicit audience filter. Write a short, friendly subject and message yourself.',
    'A draft is NOT sent. Tell the admin the campaign name, recipient count, and that they must click Approve themselves.',
    'You cannot approve campaigns. Only call sendCampaign if the admin asks to send a campaign that is already approved.',
    'If the audience is unclear, ask a clarifying question instead of guessing.',
    'Do not repeat email addresses or personal notes in your answers.',
  ].join('\n');
}

// history: earlier [{ role: 'user' | 'assistant', content }] turns (plain text only).
export async function runAgent({ db, auth, provider, userMessage, history = [] }) {
  if (isAmbiguousAudience(userMessage)) {
    return { reply: CLARIFYING_QUESTION, toolCalls: [], draftCampaignIds: [], clarification: true };
  }

  const messages = [...history, { role: 'user', content: userMessage }];
  const ctx = { db, auth, userMessage };
  const toolCalls = [];
  const draftCampaignIds = [];

  for (let step = 0; step < MAX_STEPS; step++) {
    const turn = await provider.chat({ system: systemPrompt(), messages, tools: toolDefinitions });

    if (!turn.toolCalls?.length) {
      return { reply: turn.text || 'Done.', toolCalls, draftCampaignIds, clarification: false };
    }

    messages.push({ role: 'assistant', content: turn.text || '', toolCalls: turn.toolCalls });
    for (const call of turn.toolCalls) {
      const { status, result } = executeTool(ctx, call.name, call.args); // always audit-logged
      toolCalls.push({ name: call.name, status });
      if (call.name === 'createCampaignDraft' && status === 'success') draftCampaignIds.push(result.campaignId);
      messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: JSON.stringify(result) });
    }
  }
  return { reply: 'I could not finish that request. Please try rephrasing it.', toolCalls, draftCampaignIds, clarification: false };
}
