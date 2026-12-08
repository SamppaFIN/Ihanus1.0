// Kohtelias HTTP-haku: yksi pyyntö kerrallaan, tauko pyyntöjen välillä, yksi uusinta 429/5xx:n jälkeen.
const UA_BOT = 'Mozilla/5.0 (compatible; Ihanus1.0; +https://github.com/SamppaFIN/Ihanus1.0)';
const UA_DESKTOP = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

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

/**
 * Haku curlilla: jotkin sivut (Transfermarkt) torjuvat Noden TLS-sormenjäljen (403), vaikka curl pääsee läpi.
 * Samat kohteliaisuussäännöt kuin getText: tauko ennen pyyntöä, virhe jos vastaus ei ole 200.
 */
export async function getTextCurl(url: string, opt: { delayMs?: number } = {}): Promise<string> {
  await sleep(opt.delayMs ?? 1500);
  const { stdout } = await execFileAsync('curl', ['-sS', '-L', '-m', '45', '--compressed', '-A', UA_DESKTOP, '-H', 'accept-language: en', '-w', '\n%{http_code}', url], { maxBuffer: 32 * 1024 * 1024 });
  const i = stdout.lastIndexOf('\n');
  const code = Number(stdout.slice(i + 1));
  if (code !== 200) throw new Error(`HTTP ${code} ${url}`);
  return stdout.slice(0, i);
}

/**
 * Sivu oikealla selaimella: läpäisee JS-haasteen, jonka Transfermarkt antaa (HTTP 202) konesalien IP-osoitteille eli GitHub Actionsille.
 * Käyttää koneen Chromea (Actionsin ubuntu-latestissa valmiina), muuten Playwrightin omaa Chromiumia.
 */
export async function getTextBrowser(url: string, opt: { waitFor?: string; delayMs?: number } = {}): Promise<string> {
  await sleep(opt.delayMs ?? 1500);
  const { chromium } = await import('playwright');
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  for (const channel of ['chrome', undefined] as const) {
    try {
      browser = await chromium.launch({ headless: true, ...(channel ? { channel } : {}) });
      break;
    } catch {
      /* kokeillaan seuraavaa */
    }
  }
  if (!browser) throw new Error(`selainta ei löytynyt (${url})`);
  try {
    const ctx = await browser.newContext({ userAgent: UA_DESKTOP, locale: 'en-GB' });
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    if (opt.waitFor) await page.waitForSelector(opt.waitFor, { timeout: 40_000 });
    return await page.content();
  } finally {
    await browser.close();
  }
}
