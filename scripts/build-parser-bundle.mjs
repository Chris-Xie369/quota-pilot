import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, "..");
const entryPoint = resolve(rootDir, "extension/parsers/index.js");
const outfile = resolve(rootDir, "desktop/src-tauri/resources/parsers-bundle.js");

mkdirSync(dirname(outfile), { recursive: true });

await build({
  entryPoints: [entryPoint],
  bundle: true,
  format: "iife",
  globalName: "__QP_PARSERS__",
  target: "es2020",
  minify: true,
  outfile,
  footer: {
    js: "globalThis.__QP_PARSERS__=__QP_PARSERS__;true;",
  },
});

console.log(`Built parser bundle: ${outfile}`);
