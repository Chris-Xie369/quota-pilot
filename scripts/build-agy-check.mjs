import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const out = "desktop/src-tauri/target/release/examples";
const template = await readFile("scripts/agy-check.html", "utf8");
const bundle = await build({
  entryPoints: ["scripts/agy-check-page.ts"],
  platform: "browser", bundle: true, minify: true, write: false,
});
await mkdir(out, { recursive: true });
await writeFile(`${out}/agy-compare.html`, template.replace("/* BUNDLE */", () => bundle.outputFiles[0].text));
