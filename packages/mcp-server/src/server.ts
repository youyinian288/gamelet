import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  loadAuthConfig,
  pollGithubAuth,
  prepareGameBundle,
  publishGameBundle,
  startEmailAuth,
  startGithubAuth,
  verifyEmailAuth,
} from '@gamelet/cli';
import { validateZipBundle } from '@gamelet/shared';
import { validateDirectoryBundle } from '@gamelet/shared/node';

const DEFAULT_API = process.env.GAMELET_API_URL ?? 'https://api.oncebench.com';

export function createGameletMcpServer(fetchFn: typeof fetch = fetch): McpServer {
  const server = new McpServer({
    name: 'gamelet-mcp',
    version: '0.1.0',
  });

  server.tool(
    'prepare_game_bundle',
    'Normalize a game directory into Gamelet canonical layout (<slug>/game.json, cover.webp, index.html, sw-assets.json, assets/), inject hardening CSS + GameSDK, capture/resize 1280x800 WebP cover, and build a validated ZIP.',
    {
      sourceDir: z.string().min(1),
      outDir: z.string().min(1),
      captureCover: z.boolean().optional(),
      coverSourcePath: z.string().optional(),
    },
    async ({ sourceDir, outDir, captureCover, coverSourcePath }) => {
      const result = await prepareGameBundle({
        sourceDir,
        outDir,
        captureCover,
        coverSourcePath,
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  server.tool(
    'validate_game_bundle',
    'Run the 5-step Gamelet validation pipeline on a prepared directory or ZIP archive.',
    {
      targetPath: z.string().min(1),
      requireSwAssets: z.boolean().optional(),
    },
    async ({ targetPath, requireSwAssets }) => {
      const resolved = resolve(targetPath);
      const info = await stat(resolved);
      const result = info.isDirectory()
        ? await validateDirectoryBundle(resolved, { requireSwAssets })
        : await validateZipBundle(new Uint8Array(await readFile(resolved)), { requireSwAssets });
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  server.tool(
    'auth_developer',
    'Authenticate a developer via GitHub Device Flow or email OTP fallback and persist credentials locally.',
    {
      method: z.enum(['github', 'email']),
      step: z.enum(['start', 'complete']),
      email: z.string().email().optional(),
      code: z.string().optional(),
      deviceCode: z.string().optional(),
      apiBaseUrl: z.string().url().optional(),
    },
    async ({ method, step, email, code, deviceCode, apiBaseUrl }) => {
      const base = apiBaseUrl ?? DEFAULT_API;
      let payload: unknown;

      if (method === 'email') {
        if (!email) throw new Error('email is required for email authentication');
        if (step === 'start') {
          payload = await startEmailAuth(base, email, fetchFn);
        } else {
          if (!code) throw new Error('code is required to complete email authentication');
          payload = await verifyEmailAuth(base, email, code, fetchFn);
        }
      } else {
        if (step === 'start') {
          payload = await startGithubAuth(base, fetchFn);
        } else {
          if (!deviceCode) throw new Error('deviceCode is required to complete GitHub device flow');
          payload = await pollGithubAuth(base, deviceCode, fetchFn);
        }
      }

      return {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
      };
    },
  );

  server.tool(
    'publish_game',
    'Upload a validated Gamelet bundle, verify the signed Ed25519 receipt, and save .platform-receipt.json outside the submission directory.',
    {
      bundleDir: z.string().min(1),
      acceptTermsVersion: z.string().min(1),
      apiBaseUrl: z.string().url().optional(),
      receiptOutPath: z.string().optional(),
    },
    async ({ bundleDir, acceptTermsVersion, apiBaseUrl, receiptOutPath }) => {
      const auth = await loadAuthConfig();
      const token = process.env.GAMELET_TOKEN ?? auth?.token;
      if (!token) {
        throw new Error('Developer is not authenticated. Run auth_developer first.');
      }
      const base = apiBaseUrl ?? auth?.apiBaseUrl ?? DEFAULT_API;
      const result = await publishGameBundle({
        bundleDir,
        apiBaseUrl: base,
        token,
        acceptTermsVersion,
        receiptOutPath,
        fetchFn,
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  return server;
}
