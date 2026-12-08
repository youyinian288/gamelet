#!/usr/bin/env node
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  ReceiptSchema,
  validateZipBundle,
  verifyReceiptSignature,
} from '@gamelet/shared';
import { validateDirectoryBundle } from '@gamelet/shared/node';
import {
  loadAuthConfig,
  pollGithubAuth,
  startEmailAuth,
  startGithubAuth,
  verifyEmailAuth,
} from './auth.js';
import { prepareGameBundle } from './prepare.js';
import { publishGameBundle } from './publish.js';

function parseArgs(argv: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i += 1;
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

const DEFAULT_API = process.env.GAMELET_API_URL ?? 'https://api.oncebench.com';

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const cmd = positional[0];

  if (!cmd || cmd === 'help' || flags.help) {
    console.log(`Gamelet CLI (oncebench.com)
Usage:
  gamelet prepare <sourceDir> [--out <outDir>] [--cover <imgPath>] [--no-capture]
  gamelet validate <dirOrZip> [--require-sw]
  gamelet auth [--method github|email] [--email <addr>] [--code <6digit>] [--device-code <code>] [--api <url>]
  gamelet publish <bundleDir> [--zip <zipPath>] [--accept-terms v1.0] [--receipt-out <path>] [--api <url>]
  gamelet verify-receipt <receipt.json> --pubkey <spkiBase64>`);
    return;
  }

  if (cmd === 'prepare') {
    const sourceDir = positional[1] ?? '.';
    const outDir = typeof flags.out === 'string' ? flags.out : resolve(sourceDir, 'dist-submit');
    const result = await prepareGameBundle({
      sourceDir,
      outDir,
      coverSourcePath: typeof flags.cover === 'string' ? flags.cover : undefined,
      captureCover: flags['no-capture'] ? false : true,
    });
    console.log(JSON.stringify(result, null, 2));
    if (!result.validation.valid) process.exitCode = 1;
    return;
  }

  if (cmd === 'validate') {
    const target = resolve(positional[1] ?? '.');
    const info = await stat(target);
    const requireSwAssets = Boolean(flags['require-sw']);
    const result = info.isDirectory()
      ? await validateDirectoryBundle(target, { requireSwAssets })
      : await validateZipBundle(new Uint8Array(await readFile(target)), { requireSwAssets });
    console.log(JSON.stringify(result, null, 2));
    if (!result.valid) process.exitCode = 1;
    return;
  }

  if (cmd === 'auth') {
    const api = typeof flags.api === 'string' ? flags.api : DEFAULT_API;
    const method = typeof flags.method === 'string' ? flags.method : 'github';
    if (method === 'email') {
      const email = typeof flags.email === 'string' ? flags.email : '';
      if (!email) throw new Error('--email is required for email auth');
      if (typeof flags.code === 'string') {
        const stored = await verifyEmailAuth(api, email, flags.code);
        console.log(JSON.stringify({ authenticated: true, developer: stored.developer }, null, 2));
      } else {
        const sent = await startEmailAuth(api, email);
        console.log(JSON.stringify(sent, null, 2));
      }
      return;
    }

    if (typeof flags['device-code'] === 'string') {
      const polled = await pollGithubAuth(api, flags['device-code']);
      console.log(JSON.stringify(polled, null, 2));
    } else {
      const started = await startGithubAuth(api);
      console.log(JSON.stringify(started, null, 2));
    }
    return;
  }

  if (cmd === 'publish') {
    const bundleDir = positional[1] ?? 'dist-submit';
    const auth = await loadAuthConfig();
    const api = typeof flags.api === 'string' ? flags.api : auth?.apiBaseUrl ?? DEFAULT_API;
    const token = process.env.GAMELET_TOKEN ?? auth?.token;
    if (!token) throw new Error('Not authenticated. Run `gamelet auth` first or set GAMELET_TOKEN.');
    const terms = typeof flags['accept-terms'] === 'string' ? flags['accept-terms'] : 'v1.0';
    const res = await publishGameBundle({
      bundleDir,
      zipPath: typeof flags.zip === 'string' ? flags.zip : undefined,
      apiBaseUrl: api,
      token,
      acceptTermsVersion: terms,
      receiptOutPath: typeof flags['receipt-out'] === 'string' ? flags['receipt-out'] : undefined,
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'verify-receipt') {
    const receiptPath = resolve(positional[1] ?? '.platform-receipt.json');
    const pubkey = typeof flags.pubkey === 'string' ? flags.pubkey : '';
    if (!pubkey) throw new Error('--pubkey <spkiBase64> is required');
    const receipt = ReceiptSchema.parse(JSON.parse(await readFile(receiptPath, 'utf8')));
    const ok = await verifyReceiptSignature(receipt, pubkey);
    console.log(JSON.stringify({ valid: ok, receipt_id: receipt.receipt_id }));
    if (!ok) process.exitCode = 1;
    return;
  }

  throw new Error(`Unknown command: ${cmd}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
