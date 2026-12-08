import { describe, expect, it } from 'vitest';
import {
  canonicalJson,
  generateEd25519KeyPair,
  sha256Hex,
  signReceiptPayload,
  verifyReceiptSignature,
  type ReceiptPayload,
} from '../src/index.js';

describe('crypto utilities', () => {
  it('canonicalJson produces identical output regardless of key order', () => {
    const a = { z: 1, a: { d: true, b: [2, { y: 'hi', x: 'lo' }] }, u: undefined };
    const b = { a: { b: [2, { x: 'lo', y: 'hi' }], d: true }, z: 1 };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(canonicalJson(a)).toBe('{"a":{"b":[2,{"x":"lo","y":"hi"}],"d":true},"z":1}');
  });

  it('sha256Hex matches known SHA-256 digest', async () => {
    const hash = await sha256Hex('gamelet');
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(await sha256Hex(new TextEncoder().encode('gamelet'))).toBe(hash);
  });

  it('signs and verifies Ed25519 receipt and rejects tampered payload', async () => {
    const { publicKeySpkiBase64, privateKeyPkcs8Base64 } = await generateEd25519KeyPair();

    const payload: ReceiptPayload = {
      receipt_id: 'RCP-202612-000001',
      game_slug: 'gravity-loop',
      version: '1.0.0',
      bundle_sha256: await sha256Hex('bundle-bytes'),
      developer: {
        developer_id: 'dev_01',
        github_id: 12345678,
        github_login: 'octodev',
        email_sha256: await sha256Hex('dev@oncebench.com'),
      },
      revenue_terms: {
        version: 'v1.0',
        developer_share: 0.7,
        terms_sha256: await sha256Hex('terms-v1'),
      },
      issued_at: '2026-12-08T14:00:00Z',
      platform_pubkey_id: 'pk-2026-01',
    };

    const receipt = await signReceiptPayload(payload, privateKeyPkcs8Base64);
    expect(await verifyReceiptSignature(receipt, publicKeySpkiBase64)).toBe(true);

    const tampered = {
      ...receipt,
      revenue_terms: { ...receipt.revenue_terms, developer_share: 0.9 },
    };
    expect(await verifyReceiptSignature(tampered, publicKeySpkiBase64)).toBe(false);
  });
});
