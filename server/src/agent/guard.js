// Code-level guard: vague audience requests get a clarifying question and NEVER reach the LLM or any tool.
// This does not depend on the system prompt being obeyed.
const VAGUE_AUDIENCE = [
  /\b(the|our|my)\s+usual\b/i,                       // "the usual people", "our usual crowd"
  /\busual\s+(people|crowd|group|folks|suspects|audience|list|bunch|ones)\b/i,
  /\bregulars?\b/i,                                  // "our regulars"
  /\bsame\s+(people|crowd|group|folks|audience|list|ones)\b/i,
  /\b(everyone|everybody|people)\s+(like|as)\s+(last time|before|usual)\b/i,
  /\blike\s+last\s+time\b/i,
];

export const CLARIFYING_QUESTION =
  'Which audience do you mean? I don\'t want to guess who "the usual people" are. ' +
  'Tell me the event and a filter, for example "everyone who attended last week\'s webinar but has not left a review" ' +
  'or "the people who did leave a review".';

export function isAmbiguousAudience(message) {
  return VAGUE_AUDIENCE.some((re) => re.test(message));
}
