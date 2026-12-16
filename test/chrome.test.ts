import { describe, expect, it } from "vitest";
import {
  cdpUrlForPort,
  chromeLaunchArgs,
  defaultChromePath,
  isCdpEndpoint,
  resolveCdpUrl,
} from "../src/chrome";

describe("resolveCdpUrl", () => {
  it("prefers PSNAP_CDP_URL over the config", () => {
    expect(
      resolveCdpUrl(
        { PSNAP_CDP_URL: "http://127.0.0.1:9333" },
        { cdpUrl: "http://127.0.0.1:9222" },
      ),
    ).toBe("http://127.0.0.1:9333");
  });

  it("falls back to the config", () => {
    expect(resolveCdpUrl({}, { cdpUrl: "http://127.0.0.1:9222" })).toBe(
      "http://127.0.0.1:9222",
    );
  });

  it("treats blank values as unset, which keeps launch mode", () => {
    expect(resolveCdpUrl({ PSNAP_CDP_URL: "  " }, { cdpUrl: "" })).toBe(
      undefined,
    );
    expect(resolveCdpUrl({}, {})).toBe(undefined);
  });
});

describe("chromeLaunchArgs", () => {
  it("sets the debugging port and a dedicated profile, no automation flag", () => {
    const args = chromeLaunchArgs(9222, "/tmp/profile");
    expect(args).toContain("--remote-debugging-port=9222");
    expect(args).toContain("--user-data-dir=/tmp/profile");
    expect(args.some((a) => a.includes("enable-automation"))).toBe(false);
  });
});

describe("endpoints", () => {
  it("builds a loopback CDP url", () => {
    expect(cdpUrlForPort(9222)).toBe("http://127.0.0.1:9222");
  });

  it("tells a CDP url from a Playwright websocket endpoint", () => {
    expect(isCdpEndpoint("http://127.0.0.1:9222")).toBe(true);
    expect(isCdpEndpoint("ws://127.0.0.1:9999/abc")).toBe(false);
  });

  it("knows Chrome's macOS path and rejects unknown platforms", () => {
    expect(defaultChromePath("darwin")).toContain("Google Chrome.app");
    expect(() => defaultChromePath("aix")).toThrow();
  });
});
