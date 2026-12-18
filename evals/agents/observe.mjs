// Only the evaluated CLI or MCP server loads this listener. The Claude hook
// and independent final validation must never count as the agent's own check.
import { subscribe } from 'node:diagnostics_channel';
import { appendFileSync } from 'node:fs';

const path = new URL(import.meta.url).searchParams.get('checks');
subscribe('tonto.validateFiles', checked => {
    appendFileSync(path, JSON.stringify(checked) + '\n');
});
