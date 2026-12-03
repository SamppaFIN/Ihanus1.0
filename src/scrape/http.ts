// Kohtelias HTTP-haku: yksi pyyntö kerrallaan, tauko pyyntöjen välillä, yksi uusinta 429/5xx:n jälkeen.
const UA_BOT = 'Mozilla/5.0 (compatible; Ihanus1.0; +https://github.com/SamppaFIN/Ihanus1.0)';
const UA_DESKTOP = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface GetOptions {
  desktop?: boolean;
  headers?: Record<string, string>;
  delayMs?: number;
}

export async function getText(url: string, opt: GetOptions = {}): Promise<string> {
  const headers = { 'user-agent': opt.desktop ? UA_DESKTOP : UA_BOT, 'accept-language': 'en', ...opt.headers };
  await sleep(opt.delayMs ?? 1200);
  let res = await fetch(url, { headers });
  // 429/5xx: kolme uusintaa kasvavilla tauoilla (BetExplorer rajoittaa tiheää hakua)
  for (const wait of [6000, 15000, 30000]) {
    if (res.status !== 429 && res.status < 500) break;
    await sleep(wait);
    res = await fetch(url, { headers });
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.text();
}
