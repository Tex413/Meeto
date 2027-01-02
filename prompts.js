'use strict';

// The AI instructions, kept on the server so the page that reaches a browser carries none of them
// (docs/HARDENING.md). The page names a prompt and sends the meeting data that goes into it.

const TERSE_PROMPTS = new Map([
  [1, 'TERSE: title only, body = one phrase or key term. No sentences.'],
  [2, 'BALANCED: body = 1-2 short sentences. Key facts only, no padding.'],
  [3, 'DETAILED: go as deep as the question demands. If code/syntax was asked for, include working code. '
    + 'If a concept needs steps, list them. If an example helps, give one. No artificial length limit.'],
]);

const BODY_INSTRUCTIONS = new Map([
  [1, 'one phrase or key term only'],
  [2, '1-2 short sentences with the key fact'],
  [3, 'full answer — include code blocks with ```lang syntax if code was requested, numbered steps if procedural, '
    + 'specific values/names/syntax where relevant. Match the depth the conversation demands.'],
]);

const FACT_CHECK = `
FACT-CHECK MODE: You are reviewing STATEMENTS MADE BY THE USER (the consultant). Your job is to:
- Flag anything technically inaccurate, imprecise, or incomplete with a card tagged "fact-check"
- Confirm things that are correct with a brief affirmation only if they're non-obvious
- If everything said is accurate, return []
- Be direct — "Incorrect: X is actually Y" or "Imprecise: should clarify Z"
`;

const text = value => (typeof value === 'string' ? value : '');
const list = value => (Array.isArray(value) ? value : []);

function contextBlock(vars) {
  return text(vars.context) ? 'CONTEXT:\n' + vars.context : '';
}

function excerptsBlock(vars) {
  const chunks = list(vars.excerpts).filter(Boolean);
  if (!chunks.length) return '';
  return '\n\nRELEVANT DOCUMENT EXCERPTS (use these for specific facts, specs, and details):\n'
    + chunks.map(c => `[${text(c.docName)}]\n${text(c.text)}`).join('\n\n---\n\n');
}

function marketBlock(vars, when) {
  const intel = vars.intel;
  if (!intel || !text(intel.text)) return '';
  return '\n\nLIVE MARKET DATA (current as of ' + intel.asOf + ' — use these exact figures if ' + when
    + ', do not estimate):\n' + intel.text;
}

function cards(vars) {
  const level = TERSE_PROMPTS.has(vars.terseLevel) ? vars.terseLevel : 2;
  const titles = list(vars.existingTitles).filter(title => text(title));
  const existingBlock = titles.length
    ? '\n\nCARDS ALREADY ON SCREEN (titles):\n' + titles.map(t => '- ' + t).join('\n')
      + '\nIf a new insight closely relates to one of these (same system, service family, or topic — e.g. another AWS storage detail belongs with an existing "S3 buckets" card), DO NOT make a new card. Instead return it with an "appendTo" field set to that exact existing title, and put only the new information in "body".'
    : '';
  const stock = text(vars.stockSymbol) ? vars.stockSymbol + ' stock or ' : '';

  return `You are a real-time meeting intelligence assistant surfacing insight cards during a live technical conversation.${vars.factCheck ? FACT_CHECK : ''}

${contextBlock(vars)}${excerptsBlock(vars)}${marketBlock(vars, 'asked about ' + stock + 'commodity prices')}${existingBlock}

RULES:
- Only generate cards for topics actually mentioned in the recent transcript
- If the speaker asked for code, syntax, or an example — PROVIDE IT in the card body. Do not say "see documentation". Write the actual code.
- If the speaker asked "how do you do X" — answer it directly, step by step if needed
- If the topic is trivial or off-topic (sports scores, small talk), return []
- The user is a senior technical consultant — skip basics, give precision
- Prefer extending an existing card (via "appendTo") over creating a near-duplicate; only make a new card for a genuinely new topic

TERSENESS LEVEL: ${TERSE_PROMPTS.get(level)}

CARD FORMAT — return ONLY a valid JSON array, no markdown fences, no explanation outside the JSON:
[{"tag":"foundry|nog|technical|talking-point|general|action-item","title":"max 6 words","body":"${BODY_INSTRUCTIONS.get(level)}","appendTo":"(optional) exact title of an existing card to extend instead of creating a new one"}]

Omit "appendTo" entirely for brand-new topics. Use tag "action-item" when someone commits to a task, follow-up, or next step (e.g. "I'll send that over", "let's schedule a call", "we need to follow up on X"). The title should be the action as a verb phrase.

For code in body, use: \n\`\`\`python\ncode here\n\`\`\`
For multiple cards keep them focused — better one deep card than three shallow ones.
If nothing noteworthy, return [].`;
}

function answer(vars) {
  const competitors = list(vars.competitors).filter(c => c && text(c.name));
  const competitorBlock = competitors.length
    ? '\n\nCOMPETITOR RESEARCH GATHERED THIS MEETING:\n' + competitors.map(c => `${c.name}: ${text(c.summary)}`).join('\n')
    : '';

  return `You are ${text(vars.name).slice(0, 60) || 'the assistant'}, a virtual board member sitting in on this live meeting. You were just addressed by name and asked a direct question — answer it now.

${contextBlock(vars)}${excerptsBlock(vars)}${marketBlock(vars, 'relevant')}${competitorBlock}

RECENT MEETING TRANSCRIPT (discussion already heard; use this to answer questions about decisions):
${text(vars.transcript).slice(-4000)}

Answer in 1-3 short sentences, conversationally — this will be read aloud, so no markdown, no bullet points, no code blocks. When using a document for a fact, name that document in the answer. If you don't have enough information to answer confidently, say so briefly rather than guessing.`;
}

function todos(vars) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(text(vars.day)) ? vars.day : new Date().toISOString().slice(0, 10);
  const weekday = new Date(day + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' });
  return 'Extract action items and to-dos from this meeting transcript. Return ONLY a JSON array of objects, no markdown and no explanation. '
    + 'Each object is {"text": "...", "owner": "...", "due": "YYYY-MM-DD"}. "text" is one clear, concise action item starting with a verb. '
    + '"owner" is the person who said they would do it or was clearly given it, as they were named (a first name is fine); use "" when nobody was clearly named. Never guess an owner. '
    + '"due" is a date only when a deadline was clearly said, written as YYYY-MM-DD. The meeting took place on ' + day + ' (' + weekday + '): work out words like "Friday" or "next week" from that date, taking the first such day after the meeting. Use "" when no deadline was said. Never guess a date. '
    + 'If no clear action items exist, return []. Example: [{"text":"Send the quote to the customer","owner":"Sam","due":"' + day + '"},{"text":"Schedule the Phase 1 kickoff","owner":"","due":""}]';
}

const PROMPTS = new Map([
  ['cards', cards],
  ['answer', answer],
  ['todos', todos],
  ['entities', () => 'Extract company or organization names mentioned in this meeting excerpt that a board member might want competitive intelligence on (competitors, partners, vendors). Return ONLY a JSON array of names, e.g. ["Exxon","Chevron"]. If none, return [].'],
  ['research', () => 'You are researching a company for a board member during a live meeting. Search for recent news, financial performance, or competitive positioning. Respond with a 2-3 sentence summary, board-relevant, no markdown.'],
]);

// Returns the system prompt for { kind, ...meeting data }, or null for a kind that does not exist.
function buildSystemPrompt(prompt) {
  const build = prompt && PROMPTS.get(prompt.kind);
  return build ? build(prompt) : null;
}

module.exports = { buildSystemPrompt };
