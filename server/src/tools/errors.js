// Tools throw these with messages that are safe to show to the LLM and the admin.
export class ToolBlocked extends Error {} // a safety rule said no
export class ToolError extends Error {}   // bad input / not found
