import { blake3 } from "@noble/hashes/blake3.js";
import { readdir, readFile, mkdir, rm } from "node:fs/promises";
import { extname, join } from "node:path";

const dist = "app/dist";
const out = "out/cf";
const limit = 1_400_000;
const scriptPath = "`/accounts/${accountId}/workers/scripts/tenor`";
const jsonHeaders = '{ "Content-Type": "application/json" }';

async function* assetPaths(directory: string): AsyncGenerator<string> {
  const entries = await readdir(join(dist, directory), { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* assetPaths(path);
    else if (entry.isFile() && !path.endsWith(".map")) yield path;
  }
}

async function* assets() {
  for await (const path of assetPaths("")) {
    const file = join(dist, path);
    const bytes = await readFile(file);
    const base64 = bytes.toString("base64");
    // Wrangler hashes the base64 text followed by the extension without its dot.
    const hash = Buffer.from(blake3(Buffer.from(base64 + extname(path).slice(1))))
      .toString("hex")
      .slice(0, 32);
    yield { path: "/" + path, hash, size: bytes.length, base64, type: Bun.file(file).type };
  }
}

async function write(name: string, source: string) {
  const size = Buffer.byteLength(source);
  if (size >= limit) throw new Error(`${name} is ${size} bytes, exceeding the payload limit`);
  const path = join(out, name);
  await Bun.write(path, source, { createPath: true });
  console.log(`${path} ${size} bytes`);
}

async function session() {
  const manifest: Record<string, { hash: string; size: number }> = {};
  for await (const { path, hash, size } of assets()) manifest[path] = { hash, size };
  if (!manifest["/index.html"])
    throw new Error("Build app/dist before generating a session payload");
  await write(
    "1-session.js",
    `async () => {
  const { result: { jwt, buckets = [] } } = await cloudflare.request({
    method: "POST",
    path: ${scriptPath} + "/assets-upload-session",
    headers: ${jsonHeaders},
    body: ${JSON.stringify(JSON.stringify({ manifest }))},
  });
  return { jwt, buckets };
}
`,
  );
}

function uploadSource(jwt: string, parts: string[]) {
  return `async () => {
  const form = new FormData();
${parts.join("")}  const response = await fetch(\`https://api.cloudflare.com/client/v4/accounts/\${accountId}/workers/assets/upload?base64=true\`, {
    method: "POST",
    headers: { Authorization: ${JSON.stringify("Bearer " + jwt)} },
    body: form,
  });
  const { success, result, errors } = await response.json();
  if (!response.ok || !success)
    throw new Error("Asset upload failed (" + response.status + "): " + JSON.stringify(errors));
  return { jwt: result.jwt ?? null, uploaded: [...form.keys()].length };
}
`;
}

async function upload(file: string) {
  const { jwt, buckets }: { jwt: unknown; buckets: unknown } = await Bun.file(file).json();
  if (
    typeof jwt !== "string" ||
    !jwt ||
    !Array.isArray(buckets) ||
    !buckets.every(
      (bucket) =>
        Array.isArray(bucket) &&
        bucket.every((hash) => typeof hash === "string" && /^[a-f0-9]{32}$/.test(hash)),
    )
  ) {
    throw new Error("Expected a session result with jwt and buckets");
  }

  const needed = new Set<string>(buckets.flat());
  const assetParts = new Map<string, string>();
  if (needed.size) {
    for await (const { hash, base64, type } of assets()) {
      if (needed.has(hash)) {
        assetParts.set(
          hash,
          `  form.append("${hash}", new Blob(["${base64}"], { type: ${JSON.stringify(type)} }), "${hash}");\n`,
        );
      }
    }
  }

  const payloads: string[] = [];
  const overhead = Buffer.byteLength(uploadSource(jwt, []));
  for (const bucket of buckets) {
    let parts: string[] = [];
    let size = overhead;
    for (const hash of bucket) {
      const part = assetParts.get(hash);
      if (!part)
        throw new Error(`Missing asset ${hash} in app/dist. Generate a session for this build.`);
      const partSize = Buffer.byteLength(part);
      if (overhead + partSize >= limit)
        throw new Error(`Asset ${hash} cannot fit in one upload payload`);
      if (size + partSize >= limit) {
        payloads.push(uploadSource(jwt, parts));
        parts = [];
        size = overhead;
      }
      parts.push(part);
      size += partSize;
    }
    if (parts.length) payloads.push(uploadSource(jwt, parts));
  }

  await mkdir(out, { recursive: true });
  for (const name of await readdir(out)) {
    if (/^2-upload-\d+\.js$/.test(name)) await rm(join(out, name));
  }
  for (const [index, source] of payloads.entries()) await write(`2-upload-${index + 1}.js`, source);
  if (!payloads.length)
    console.log("No uploads needed. Use the session JWT to generate the deploy payload.");
}

async function deploy(jwt: string) {
  const metadata = {
    compatibility_date: "2026-06-01",
    assets: { jwt, config: { not_found_handling: "single-page-application" } },
    bindings: [],
  };
  await write(
    "3-deploy.js",
    `async () => {
  const path = ${scriptPath};
  const body = new FormData();
  body.set("metadata", ${JSON.stringify(JSON.stringify(metadata))});
  const { result: script } = await cloudflare.request({ method: "PUT", path, body });
  const { result: subdomain } = await cloudflare.request({
    method: "POST",
    path: path + "/subdomain",
    headers: ${jsonHeaders},
    body: JSON.stringify({ enabled: false, previews_enabled: false }),
  });
  const { result: schedules } = await cloudflare.request({
    method: "PUT",
    path: path + "/schedules",
    headers: ${jsonHeaders},
    body: "[]",
  });
  const { result: domain } = await cloudflare.request({
    method: "PUT",
    path: \`/accounts/\${accountId}/workers/domains\`,
    headers: ${jsonHeaders},
    body: JSON.stringify({
      hostname: "tenor.antarktier.com",
      service: "tenor",
      zone_id: "b2e7987b6be2dbfb7ff0d0d8953e8d9d",
      environment: "production",
    }),
  });
  return { script, subdomain, schedules, domain };
}
`,
  );
}

const [command = "session", argument, ...extra] = Bun.argv.slice(2);
if (extra.length) throw new Error("Too many arguments");
if (command === "session" && argument === undefined) await session();
else if (command === "upload" && argument) await upload(argument);
else if (command === "deploy" && argument) await deploy(argument);
else
  throw new Error(
    "Usage: bun scripts/cf-payload.ts [session | upload <session-result.json> | deploy <completion-jwt>]",
  );
