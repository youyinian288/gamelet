import { sha256Hex } from '@gamelet/shared';

export const REVENUE_TERMS_V1_VERSION = 'v1.0';
export const REVENUE_TERMS_V1_SHARE = 0.7;

export const REVENUE_TERMS_V1_TEXT = `Gamelet (oncebench.com) Developer Distribution & Revenue Share Terms (v1.0)

1. Ownership & Copyright:
The developer retains 100% copyright and intellectual property ownership of the submitted game bundle.

2. Non-Exclusive Hosting & Distribution License:
By submitting a bundle to Gamelet, the developer grants Gamelet a non-exclusive, worldwide, royalty-free license to host, cache, display metadata/cover artwork, and serve the game inside isolated web sandboxes on oncebench.com.

3. Revenue Share (70% / 30%):
During Phase 1 (launch period), Gamelet displays zero advertisements to players. If and when platform-hosted advertising is enabled in future phases, net advertising revenue attributed to the game will be shared 70% to the developer and 30% to Gamelet.

4. Compliance, Offline Integrity & Takedown Rights:
Games must remain 100% offline self-contained, free of external tracking/network calls, and compliant with applicable laws and intellectual property rights. Gamelet reserves the right to reject, suspend, or delist any version that violates platform constraints or valid takedown requests.`;

export interface RevenueTermsInfo {
  version: string;
  developerShare: number;
  text: string;
  termsSha256: string;
}

export async function getRevenueTerms(version = REVENUE_TERMS_V1_VERSION): Promise<RevenueTermsInfo> {
  if (version !== REVENUE_TERMS_V1_VERSION) {
    throw new Error(`Unsupported terms version: ${version}`);
  }
  return {
    version: REVENUE_TERMS_V1_VERSION,
    developerShare: REVENUE_TERMS_V1_SHARE,
    text: REVENUE_TERMS_V1_TEXT,
    termsSha256: await sha256Hex(REVENUE_TERMS_V1_TEXT),
  };
}
