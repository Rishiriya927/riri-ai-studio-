import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { fileURLToPath } from "node:url";

test("owner credential and MFA contracts accept trusted async implementations and reject unsafe shapes", () => {
  const fixture = fileURLToPath(new URL("./fixtures/owner-auth-contracts.typecheck.ts", import.meta.url));
  const configPath = ts.findConfigFile(new URL("..", import.meta.url).pathname, ts.sys.fileExists, "tsconfig.json");
  assert.ok(configPath, "RiRi 6.0 TypeScript configuration must exist");
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  assert.equal(config.error, undefined);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, new URL("..", import.meta.url).pathname);
  const program = ts.createProgram({
    rootNames: [...parsed.fileNames, fixture],
    options: { ...parsed.options, noEmit: true },
  });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  assert.deepEqual(
    diagnostics.map(item => ts.flattenDiagnosticMessageText(item.messageText, "\n")),
    [],
    "authentication contract type fixture should compile without unexpected diagnostics",
  );
});
