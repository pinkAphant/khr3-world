import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

test("library build emits the JavaScript entrypoint declared by package.json", () => {
  const entry = path.resolve(process.cwd(), "dist/index.js");
  assert.equal(existsSync(entry), true, `${entry} is missing after the library build`);
});

test("package allowlist excludes the web application's bundled assets", () => {
  const pkg = JSON.parse(readFileSync(path.resolve(process.cwd(), "package.json"), "utf8")) as { files: string[] };
  assert.equal(pkg.files.includes("dist"), false);
  assert.ok(pkg.files.includes("dist/index.js"));
  assert.ok(pkg.files.includes("dist/**/*.d.ts"));
});
