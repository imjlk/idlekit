import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "fs";
import { resolve } from "path";

const root = resolve(import.meta.dir, "..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

// The graph server is the pinned local bin over stdio, never a URL, npx, or a tsc/tsx stand-in.
const COMMAND = "node_modules/.bin/ttsc-graph";
const WINDOWS_COMMAND = `${COMMAND}.exe`;
const ARGS = ["--cwd", ".", "--tsconfig", "tsconfig.graph.json"];
const FORBIDDEN = /:\/\/|(?:^|[\s/\\])(?:npx|bunx|tsx|tsc)(?:\.exe|\.cmd)?(?:\s|$)/;

type Server = Record<string, unknown>;

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

function expectLocalServer(file: string, servers: Record<string, Server> | undefined): void {
  expect({ file, servers: Object.keys(servers ?? {}) }).toEqual({ file, servers: ["ttsc-graph"] });
  const server = servers!["ttsc-graph"]!;
  expect({ file, command: server.command, args: server.args }).toEqual({ file, command: COMMAND, args: ARGS });
  for (const key of ["url", "type", "transport", "headers"]) expect({ file, key, value: server[key] }).toEqual({ file, key, value: undefined });
  expect({ file, forbidden: strings(server).filter((value) => FORBIDDEN.test(value)) }).toEqual({ file, forbidden: [] });
}

describe("agent client config examples", () => {
  it("points the Claude Code example at the local ttsc-graph bin and names its Windows .exe", () => {
    const example = JSON.parse(read(".mcp.json.example")) as { windowsCommand?: string; mcpServers?: Record<string, Server> };
    expectLocalServer(".mcp.json.example", example.mcpServers);
    expect(example.windowsCommand).toBe(WINDOWS_COMMAND);
  });

  it("points the Codex example at the local ttsc-graph bin and names its Windows .exe", () => {
    const text = read(".codex/config.toml.example");
    const example = Bun.TOML.parse(text) as { mcp_servers?: Record<string, Server> };
    expectLocalServer(".codex/config.toml.example", example.mcp_servers);
    expect(example.mcp_servers!["ttsc-graph"]!.cwd).toBe(".");
    expect(text).toContain(`# Windows command: ${WINDOWS_COMMAND}\n`);
  });

  it("names a graph project and launcher that exist", () => {
    expect(existsSync(resolve(root, "tsconfig.graph.json"))).toBeTrue();
    expect(read("tools/graph-query.ts")).toContain('installedCompilerBin(root, "ttsc-graph")');
  });

  it("rejects remote, npx, and compiler stand-ins", () => {
    for (const value of ["https://graph.example/mcp", "npx", "npx ttsc-graph", "node_modules/.bin/tsc", "tsx", "C:\\bin\\tsc.exe"]) {
      expect({ value, forbidden: FORBIDDEN.test(value) }).toEqual({ value, forbidden: true });
    }
    for (const value of [COMMAND, WINDOWS_COMMAND, "tsconfig.graph.json", "--tsconfig", "."]) {
      expect({ value, forbidden: FORBIDDEN.test(value) }).toEqual({ value, forbidden: false });
    }
  });
});
