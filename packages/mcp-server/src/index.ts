#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createGameletMcpServer } from './server.js';

const server = createGameletMcpServer();
const transport = new StdioServerTransport();
await server.connect(transport);
