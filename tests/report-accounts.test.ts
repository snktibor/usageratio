import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * clients/shared/report-usage-core.sh end to end with accounts: a stand-in
 * ccusage that answers by the CLAUDE_CONFIG_DIR / CODEX_HOME it runs with, and
 * a stub /api/usage that does (or, like an older server, does not) take accounts.
 */

const require = createRequire(import.meta.url);
const { accountHash } = require("../clients/shared/ccusage-providers.cjs") as {
  accountHash: (provider: string, raw: string) => string;
};
const CORE = path.join(__dirname, "../clients/shared/report-usage-core.sh");
const TOKEN = "0123456789abcdef0123456789abcdef";

function hasBash(): boolean {
  try {
    execFileSync("bash", ["-c", "true"]);
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(process.platform === "win32" || !hasBash())(
  "report-usage-core.sh with accounts",
  { timeout: 60_000 },
  () => {
    let scratch: string;
    let home: string;
    let bin: string;
    let config: string;
    let server: Server;
    let url: string;
    let features: string[];
    let reports: Record<string, unknown>[];

    function tool(name: string, script: string) {
      writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    }

    /** A Claude Code config directory logged in to `account`; `used`: it has logs (projects/) already. */
    function claudeLogin(dir: string, account: string, used = true) {
      mkdirSync(used ? path.join(dir, "projects") : dir, { recursive: true });
      writeFileSync(
        path.join(dir, ".claude.json"),
        JSON.stringify({ oauthAccount: { accountUuid: account, organizationUuid: "org", emailAddress: "a@b.c" } }),
      );
    }

    function run(
      env: Record<string, string>,
      args: string[] = [],
    ): Promise<{ code: number; stdout: string; stderr: string }> {
      const fullEnv = {
        HOME: home,
        TMPDIR: scratch,
        PATH: `${bin}:/usr/bin:/bin`,
        USAGERATIO_CONFIG: config,
        USAGERATIO_API_URL: url,
        USAGERATIO_API_TOKEN: TOKEN,
        USAGERATIO_MACHINE_ID: "mac",
        USAGERATIO_GROUP_ID: "Personal",
        USAGERATIO_CCUSAGE: "global",
        USAGERATIO_LOG_FILE: path.join(scratch, "usageratio.log"),
        ...env,
      } as unknown as NodeJS.ProcessEnv;
      return new Promise((resolve) => {
        execFile("bash", [CORE, ...args], { env: fullEnv, timeout: 60_000 }, (error, stdout, stderr) => {
          const logFile = path.join(scratch, "usageratio.log");
          const log = existsSync(logFile) ? readFileSync(logFile, "utf8") : "";
          resolve({ code: error ? Number(error.code ?? 1) : 0, stdout, stderr: `${stderr}${log}` });
        });
      });
    }

    beforeEach(async () => {
      scratch = mkdtempSync(path.join(tmpdir(), "usageratio-accounts-e2e-"));
      home = path.join(scratch, "home");
      bin = path.join(scratch, "tools");
      for (const folder of [home, bin]) mkdirSync(folder);
      // The core prepends Homebrew's folders to PATH: the config file puts the stand-ins back in front.
      config = path.join(scratch, "config");
      writeFileSync(config, `PATH='${bin}':"$PATH"\n`);
      tool("node", `exec "${process.execPath}" "$@"`);
      // Claude usage by the directory it reads, Codex's the same in every run (ccusage reads all agents each time).
      tool(
        "ccusage",
        [
          'case "$1" in blocks) echo \'{"blocks":[]}\'; exit 0;; esac',
          // Like the real one: a Claude config directory without projects/ is refused outright.
          // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion in the stand-in script
          'if [ -n "${CLAUDE_CONFIG_DIR:-}" ] && [ ! -d "$CLAUDE_CONFIG_DIR/projects" ]; then echo "No valid Claude data directories found" >&2; exit 1; fi',
          // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion in the stand-in script
          'case "${CLAUDE_CONFIG_DIR:-default}" in *no-claude-usage*) c=0;; *work*) c=300;; *home*) c=50;; *) c=7;; esac',
          'printf \'{"daily":[{"period":"2026-09-21","agents":[{"agent":"claude","modelsUsed":["claude-opus-5"],"totalTokens":%s},{"agent":"codex","modelsUsed":["gpt-5.5"],"totalTokens":20}]}]}\' "$c"',
        ].join("\n"),
      );
      features = ["accounts"];
      reports = [];
      server = createServer((request, response) => {
        if (request.method === "GET") {
          response.writeHead(200, { "Content-Type": "application/json" }).end(
            JSON.stringify({
              tokenMode: "snapshot",
              ...(features.length > 0 && { features }),
              providers: ["claude"],
              cycle: {
                start: "2026-09-21T00:00:00.000Z",
                sinceDate: "2026-09-21",
                timeZone: "UTC",
              },
            }),
          );
          return;
        }
        let body = "";
        request.on("data", (chunk) => (body += chunk));
        request.on("end", () => {
          reports.push(JSON.parse(body) as Record<string, unknown>);
          response.writeHead(201, { "Content-Type": "application/json" }).end('{"ok":true}');
        });
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/usage`;
    });

    afterEach(async () => {
      await new Promise((resolve) => server.close(resolve));
      rmSync(scratch, { recursive: true, force: true });
    });

    it("reports each config directory's Claude account apart, and Codex once", async () => {
      const work = path.join(home, ".claude-work");
      const personal = path.join(home, ".claude-home");
      claudeLogin(work, "work-1");
      claudeLogin(personal, "home-1");
      const result = await run({ USAGERATIO_CLAUDE_DIRS: `${work},${personal}` });
      expect(result.code, result.stderr).toBe(0);
      expect(reports).toHaveLength(1);
      expect(reports[0]?.providers).toEqual({
        [`claude~${accountHash("claude", "work-1:org")}`]: 300,
        [`claude~${accountHash("claude", "home-1:org")}`]: 50,
        openai: 20,
      });
      // The ledger sits next to the config file.
      expect(existsSync(path.join(scratch, "accounts-state.json"))).toBe(true);
    });

    it("reads a config directory not used yet as no usage, instead of failing the report", async () => {
      const work = path.join(home, ".claude-work");
      const fresh = path.join(home, ".claude-fresh");
      claudeLogin(work, "work-1");
      claudeLogin(fresh, "fresh-1", false);
      const result = await run({ USAGERATIO_CLAUDE_DIRS: `${work},${fresh}` });
      expect(result.code, result.stderr).toBe(0);
      expect(reports[0]?.providers).toEqual({ [`claude~${accountHash("claude", "work-1:org")}`]: 300, openai: 20 });
    });

    it("takes the default directory's login, and keeps nothing on a dry run", async () => {
      claudeLogin(home, "solo-1");
      const result = await run({}, ["--dry-run"]);
      expect(result.code, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout).providers).toEqual({
        [`claude~${accountHash("claude", "solo-1:org")}`]: 7,
        openai: 20,
      });
      expect(existsSync(path.join(scratch, "accounts-state.json"))).toBe(false);
    });

    it("sends no account to a server that does not take them", async () => {
      claudeLogin(home, "solo-1");
      features = [];
      const result = await run({});
      expect(result.code, result.stderr).toBe(0);
      expect(reports[0]?.providers).toEqual({ claude: 7, openai: 20 });
    });

    it("reports without an account where nobody is logged in", async () => {
      const result = await run({});
      expect(result.code, result.stderr).toBe(0);
      expect(reports[0]?.providers).toEqual({ claude: 7, openai: 20 });
    });
  },
);
