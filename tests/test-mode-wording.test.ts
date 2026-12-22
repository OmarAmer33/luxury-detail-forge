// One name for one thing. Account calls it "test mode", so every screen and
// every sentence the assistant says does too. "The test list" stays in code
// comments only, where it names the setting itself.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

describe("test mode has one name", () => {
  test("no words that can reach a screen or the assistant say 'test list'", () => {
    const found: string[] = [];
    for (const f of files(join(import.meta.dir, "../src"))) {
      // Block and line comments are for us; everything else may be read by him.
      const code = readFileSync(f, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "")
        .replace(/\s\/\/ .*$/gm, "");
      code.split("\n").forEach((line) => {
        if (/test list/i.test(line)) found.push(`${f}: ${line.trim()}`);
      });
    }
    expect(found).toEqual([]);
  });
});
