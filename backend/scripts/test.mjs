import { build } from "esbuild";
import { readdirSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import "./build-server.mjs";
const files = readdirSync("tests").filter((f) => f.endsWith(".test.ts"));
mkdirSync("storage/test-build", { recursive: true });
const outputs = [];
for (const file of files) {
  const output = `storage/test-build/${file.replace(".ts", ".mjs")}`;
  await build({
    entryPoints: [`tests/${file}`],
    outfile: output,
    bundle: true,
    packages: "external",
    format: "esm",
    platform: "node",
    target: "node22",
  });
  outputs.push(output);
}
const result = spawnSync(
  process.execPath,
  ["--test", "--test-concurrency=1", ...outputs],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      TEMP: `${process.cwd()}/storage/tmp`,
      TMP: `${process.cwd()}/storage/tmp`,
    },
  },
);
process.exit(result.status ?? 1);
