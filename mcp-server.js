#!/usr/bin/env node
// MCP server exposing MinutesBoss's local recording control (see /api/local/* in server.js) as MCP
// tools, so Claude and other MCP clients can start/stop a meeting recording on this machine
// without going through the Stream Deck plugin. Runs over stdio, spawned by the MCP client -
// see README for how to point Claude Desktop/Code at this.
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');

const MINUTESBOSS_BASE_URL = (process.env.MINUTESBOSS_BASE_URL || 'http://127.0.0.1:7432').replace(/\/$/, '');
// Must match the server's LOCAL_CONTROL_TOKEN when the server has one.
const LOCAL_CONTROL_TOKEN = process.env.LOCAL_CONTROL_TOKEN || '';

async function postLocal(path) {
  const headers = LOCAL_CONTROL_TOKEN ? { Authorization: `Bearer ${LOCAL_CONTROL_TOKEN}` } : {};
  const res = await fetch(`${MINUTESBOSS_BASE_URL}${path}`, { method: 'POST', headers });
  if (!res.ok) {
    throw new Error(`MinutesBoss responded ${res.status} ${res.statusText} for ${path}`);
  }
  return res.json();
}

function toolResult(text) {
  return { content: [{ type: 'text', text }] };
}

function toolError(err) {
  return { content: [{ type: 'text', text: `Failed to reach MinutesBoss at ${MINUTESBOSS_BASE_URL}: ${err.message}` }], isError: true };
}

const server = new McpServer({ name: 'minutesboss', version: '1.0.0' });

server.registerTool(
  'start_meeting_recording',
  {
    title: 'Start meeting recording',
    description: 'Asks the MinutesBoss app already open on this machine to start transcribing. It cannot give '
      + 'meeting consent: without a consent record the app only opens the prompt and captures nothing.',
  },
  async () => {
    try {
      await postLocal('/api/local/start-recording');
      return toolResult('Start requested. Capture begins only if consent is recorded for this meeting on screen.');
    } catch (err) {
      return toolError(err);
    }
  }
);

server.registerTool(
  'stop_meeting_recording',
  {
    title: 'Stop meeting recording',
    description: 'Stops recording/transcribing in the MinutesBoss desktop app already open on this machine.',
  },
  async () => {
    try {
      await postLocal('/api/local/stop-recording');
      return toolResult('MinutesBoss recording stopped.');
    } catch (err) {
      return toolError(err);
    }
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch(err => {
  console.error('MCP server failed to start:', err);
  process.exit(1);
});
