import { readFileSync } from "node:fs";
import { compareLocalProbes } from "../src/lib/collector/agy-compare";

// No CLI discovery, login, network, or database. Do not print paths or report data.
function readReport(file: string): unknown {
  try {
    const bytes = readFileSync(file);
    // Windows PowerShell redirection may emit UTF-16LE instead of UTF-8.
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf16le" : "utf8";
    return JSON.parse(bytes.toString(encoding).replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}

const files = process.argv.slice(2);
const split = files.indexOf("--after");
const first = split < 0 ? files : files.slice(0, split);
const later = split < 0 ? undefined : files.slice(split + 1);
const result = compareLocalProbes(first.map(readReport), later?.map(readReport));
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exitCode = 1;
