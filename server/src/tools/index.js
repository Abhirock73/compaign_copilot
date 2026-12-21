// The ONLY way tools are run. Every call (success, blocked or error) is written to tool_call_logs.
import { tools, toolDefinitions } from './definitions.js';
import { ToolBlocked, ToolError } from './errors.js';
import { sanitize, sanitizeText } from './sanitize.js';

export { toolDefinitions };

function writeLog(db, auth, userMessage, toolName, input, summary, status) {
  db.prepare(
    `INSERT INTO tool_call_logs (brand_id, admin_id, user_message, tool_name, sanitized_input_json, result_summary_json, status)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    auth.brandId, auth.adminId, sanitizeText(userMessage), toolName,
    JSON.stringify(sanitize(input ?? {})), JSON.stringify(sanitize(summary ?? {})), status
  );
}

// Returns { status: 'success' | 'blocked' | 'error', result }. Never throws for tool failures.
export function executeTool({ db, auth, userMessage }, toolName, args = {}) {
  const tool = Object.hasOwn(tools, toolName) ? tools[toolName] : null;
  let status, result, summary;

  if (!tool) {
    status = 'error'; result = { error: 'Unknown tool' }; summary = result;
  } else {
    try {
      ({ result, summary } = tool.run(db, auth, args));
      status = 'success';
    } catch (err) {
      if (err instanceof ToolBlocked) status = 'blocked';
      else status = 'error';
      // Only our own errors carry safe messages; anything else becomes a generic one (no stacks, no PII).
      const message = err instanceof ToolBlocked || err instanceof ToolError ? err.message : 'Internal error';
      result = { error: message }; summary = { error: message };
    }
  }
  writeLog(db, auth, userMessage, toolName, args, summary, status);
  return { status, result };
}
