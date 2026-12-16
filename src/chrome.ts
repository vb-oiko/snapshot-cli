// Attach mode: psnap drives a real Chrome that the user started (and signed
// into by hand) instead of launching Playwright's bundled Chromium. A browser
// launched by Playwright carries automation flags and a throwaway profile, so
// Google refuses sign-in and serves captchas; a Chrome started normally with a
// debugging port and a persistent profile does not have that problem.

import path from "node:path";
import { paths } from "./paths";

export const DEFAULT_CDP_PORT = 9222;

const CHROME_PATHS: Record<string, string> = {
  darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  linux: "google-chrome",
  win32: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
};

// Chrome refuses remote debugging on the default profile, so attach mode uses
// a dedicated one that persists between sessions.
export const CHROME_PROFILE_DIR = path.join(paths.root, "chrome-profile");

export function cdpUrlForPort(port: number): string {
  return `http://127.0.0.1:${port}`;
}

export function resolveCdpUrl(
  env: NodeJS.ProcessEnv,
  config: { cdpUrl?: string },
): string | undefined {
  const fromEnv = env.PSNAP_CDP_URL?.trim();
  if (fromEnv) return fromEnv;
  const fromConfig = config.cdpUrl?.trim();
  return fromConfig || undefined;
}

export function defaultChromePath(platform: NodeJS.Platform): string {
  const found = CHROME_PATHS[platform];
  if (!found) throw new Error(`no default Chrome path for ${platform}`);
  return found;
}

export function chromeLaunchArgs(port: number, profileDir: string): string[] {
  return [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
  ];
}

export function isCdpEndpoint(endpoint: string): boolean {
  return /^https?:\/\//.test(endpoint);
}

export async function isCdpReachable(cdpUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${cdpUrl}/json/version`);
    return res.ok;
  } catch {
    return false;
  }
}
