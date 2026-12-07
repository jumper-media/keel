// Puts the phone app's page on the relay, signed, so the iPhone and Android apps take a fix to
// the page from a relay deploy instead of from the App Store.
//
// The app checks `/app/manifest.json` at launch, accepts it only with a valid signature from the
// key whose public half is compiled into the app (`mobile/src-tauri/src/page.rs`), downloads
// the files it names by their SHA-256 and checks each, and shows them from the next launch. So
// the relay delivers the page but cannot write it: a page the relay made up, or an older signed
// one replayed, is refused, and the app keeps the page it has.
//
// `seq` orders pages (newer replaces older, never the reverse) and `native` is the native
// interface the page needs: an app older than that keeps its own page until it is updated.
//
// The private key is `~/.oya/phone-page.pem` (or `OYA_PAGE_KEY`), made once with
// `node phone/publish-app.mjs --new-key`.
import { createHash, createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const keyPath = process.env.OYA_PAGE_KEY ?? join(homedir(), ".oya", "phone-page.pem");

if (process.argv.includes("--new-key")) {
  if (existsSync(keyPath)) throw new Error(`${keyPath} exists already; a new key would strand every installed app.`);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  mkdirSync(dirname(keyPath), { recursive: true });
  writeFileSync(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  const raw = publicKey.export({ type: "spki", format: "der" }).subarray(-32);
  console.log(`wrote ${keyPath}. The app's KEY in mobile/src-tauri/src/page.rs:\n[${[...raw].join(", ")}]`);
  process.exit(0);
}

const dist = join(here, "..", "..", "mobile", "dist");
const out = join(here, "..", "public", "app");
const native = Number(/const NATIVE: u32 = (\d+);/.exec(readFileSync(join(here, "..", "..", "mobile", "src-tauri", "src", "page.rs"), "utf8"))[1]);
const key = createPrivateKey(readFileSync(keyPath));

execFileSync("node", [join(here, "build.mjs"), "--app"], { stdio: "inherit" });
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "files"), { recursive: true });
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const files = {};
for (const file of walk(dist)) {
  if (file.endsWith("manifest.json")) continue;
  const bytes = readFileSync(file);
  const sha = createHash("sha256").update(bytes).digest("hex");
  files[relative(dist, file).replaceAll("\\", "/")] = sha;
  writeFileSync(join(out, "files", sha), bytes);
}
const manifest = Buffer.from(JSON.stringify({ seq: Date.now(), native, files }));
writeFileSync(join(out, "manifest.json"), manifest);
writeFileSync(join(out, "manifest.sig"), sign(null, manifest, key).toString("base64"));
console.log(`phone app page: ${Object.keys(files).length} files, signed, needs native ${native}`);
