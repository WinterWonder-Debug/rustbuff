import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const [dir, version, baseUrl] = process.argv.slice(2);
if (!dir || !version || !baseUrl) {
  console.error("usage: node scripts/build-release-manifest.mjs <assets-dir> <version> <base-url>");
  process.exit(1);
}

const platforms = [
  ["windows-x86_64", "rustbuff-windows-x64-setup.exe"],
  ["windows-aarch64", "rustbuff-windows-arm64-setup.exe"],
  ["darwin-aarch64", "rustbuff-macos-arm64.app.tar.gz"],
  ["darwin-x86_64", "rustbuff-macos-intel.app.tar.gz"],
  ["linux-x86_64", "rustbuff-linux-x64.AppImage"],
];

const entries = {};
for (const [key, file] of platforms) {
  const asset = path.join(dir, file);
  const sig = `${asset}.sig`;
  if (!fs.existsSync(asset)) {
    throw new Error(`Missing updater asset: ${file}`);
  }
  if (!fs.existsSync(sig)) {
    throw new Error(`Missing updater signature: ${file}.sig`);
  }
  const signature = fs.readFileSync(sig, "utf8").trim();
  if (!signature) {
    throw new Error(`Empty updater signature: ${file}.sig`);
  }
  entries[key] = {
    signature,
    url: `${baseUrl.replace(/\/+$/, "")}/${encodeURIComponent(file)}`,
  };
}

const cleanVersion = version.replace(/^v/, "");
const manifest = {
  version: cleanVersion,
  notes: `Rustbuff ${cleanVersion}`,
  pub_date: new Date().toISOString(),
  platforms: entries,
};
fs.writeFileSync(path.join(dir, "latest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

const generated = new Set(["latest.json", "SHA256SUMS.txt"]);
const lines = [];
for (const name of fs.readdirSync(dir).sort()) {
  if (generated.has(name)) {
    continue;
  }
  const file = path.join(dir, name);
  if (!fs.statSync(file).isFile()) {
    continue;
  }
  const hash = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  lines.push(`${hash}  ${name}`);
}
fs.writeFileSync(path.join(dir, "SHA256SUMS.txt"), `${lines.join("\n")}\n`);

console.log(`Wrote latest.json (${cleanVersion}) and SHA256SUMS.txt (${lines.length} files).`);
