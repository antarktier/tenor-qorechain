import { blake3 } from "@noble/hashes/blake3.js";
import { readdir, readFile, mkdir, rm } from "node:fs/promises";
import { extname, join } from "node:path";

const dist = "app/dist";
const out = "out/cf";
const limit = 1_400_000;
const chunkLimit = 1_300_000;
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

async function write(name: string, source: string, maxSize = limit) {
  const size = Buffer.byteLength(source);
  if (size >= maxSize) throw new Error(`${name} is ${size} bytes, exceeding the payload limit`);
  const path = join(out, name);
  await Bun.write(path, source, { createPath: true });
  console.log(`${path} ${size} bytes`);
}

async function buildManifest(files: AsyncIterable<{ path: string; hash: string; size: number }>) {
  const manifest: Record<string, { hash: string; size: number }> = {};
  for await (const { path, hash, size } of files) manifest[path] = { hash, size };
  if (!manifest["/index.html"])
    throw new Error("Build app/dist before generating a session payload");
  return manifest;
}

const responseSource = `  async function readResult(response) {
    const status = response?.status ?? "";
    const text = typeof response === "string" ? response :
      typeof response?.text === "function" ? await response.text() : JSON.stringify(response);
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return { error: status + (text ?? "").slice(0, 200) };
    }
    if (response?.ok === false || status >= 400 || data?.success === false || typeof data !== "object" || data === null || !("result" in data))
      return { error: status + text.slice(0, 200) };
    return { result: data.result };
  }
`;

const requestSource = `${responseSource}  async function request(options) {
    try {
      return await readResult(await cloudflare.request(options));
    } catch (error) {
      return { error: String(error).slice(0, 200) };
    }
  }
`;

function sessionSource(manifest: Awaited<ReturnType<typeof buildManifest>>) {
  return `  const session = await request({
    method: "POST",
    path: ${scriptPath} + "/assets-upload-session",
    headers: ${jsonHeaders},
    body: ${JSON.stringify(JSON.stringify({ manifest }))},
  });
  if ("error" in session) return session;
  const { jwt, buckets = [] } = session.result ?? {};
  if (typeof jwt !== "string" || !jwt || !Array.isArray(buckets) ||
      !buckets.every(bucket => Array.isArray(bucket) && bucket.every(hash => typeof hash === "string")))
    return { error: "Invalid asset upload session" };
`;
}

async function session() {
  const manifest = await buildManifest(assets());
  await write(
    "1-session.js",
    `async () => {
${requestSource}${sessionSource(manifest)}  return { jwt, buckets };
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
${responseSource}  const upload = await readResult(response);
  if ("error" in upload) return upload;
  const { result } = upload;
  return { jwt: result?.jwt ?? null, uploaded: [...form.keys()].length };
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

function deploySource() {
  const metadata = {
    compatibility_date: "2026-06-01",
    assets: { config: { not_found_handling: "single-page-application" } },
    bindings: [],
  };
  return `  const metadata = ${JSON.stringify(metadata)};
  metadata.assets.jwt = jwt;
  const path = ${scriptPath};
  const body = new FormData();
  body.set("metadata", JSON.stringify(metadata));
  const script = await request({ method: "PUT", path, body });
  if ("error" in script) return script;
  const subdomain = await request({
    method: "POST",
    path: path + "/subdomain",
    headers: ${jsonHeaders},
    body: JSON.stringify({ enabled: false, previews_enabled: false }),
  });
  if ("error" in subdomain) return subdomain;
  const schedules = await request({
    method: "PUT",
    path: path + "/schedules",
    headers: ${jsonHeaders},
    body: "[]",
  });
  if ("error" in schedules) return schedules;
  const domain = await request({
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
  if ("error" in domain) return domain;
  return { script: script.result, subdomain: subdomain.result, schedules: schedules.result, domain: domain.result };
`;
}

async function deploy(jwt: string) {
  await write(
    "3-deploy.js",
    `async () => {
${requestSource}  const jwt = ${JSON.stringify(jwt)};
${deploySource()}}
`,
  );
}

async function final() {
  const manifest = await buildManifest(assets());
  await write(
    "c-final.js",
    `async () => {
${requestSource}${sessionSource(manifest)}  if (buckets.length) return { error: "Assets still missing", remaining: buckets.flat().length };
${deploySource()}}
`,
    chunkLimit,
  );
}

function chunkSource(manifest: Awaited<ReturnType<typeof buildManifest>>, parts: string[]) {
  return `async () => {
${requestSource}${sessionSource(manifest)}  if (!buckets.length) return { done: true, jwt };
  const assets = {
${parts.join("")}  };
  let uploaded = 0;
  let remaining = 0;
  let completionJwt = null;
  for (const bucket of buckets) {
    const form = new FormData();
    let count = 0;
    for (const hash of bucket) {
      if (!Object.hasOwn(assets, hash)) {
        remaining++;
        continue;
      }
      const [base64, type] = assets[hash];
      form.append(hash, new Blob([base64], { type }), hash);
      count++;
    }
    if (!count) continue;
    const response = await fetch(\`https://api.cloudflare.com/client/v4/accounts/\${accountId}/workers/assets/upload?base64=true\`, {
      method: "POST",
      headers: { Authorization: "Bearer " + jwt },
      body: form,
    });
    const upload = await readResult(response);
    if ("error" in upload) return upload;
    uploaded += count;
    completionJwt = upload.result?.jwt ?? null;
  }
  return { uploaded, remaining, completionJwt };
}
`;
}

async function chunks() {
  const manifest = await buildManifest(assets());
  const overhead = Buffer.byteLength(chunkSource(manifest, []));
  const payloads: string[] = [];
  const seen = new Set<string>();
  let parts: string[] = [];
  let size = overhead;
  for await (const { hash, base64, type } of assets()) {
    if (seen.has(hash)) continue;
    seen.add(hash);
    const part = `    "${hash}": ${JSON.stringify([base64, type])},\n`;
    const partSize = Buffer.byteLength(part);
    if (overhead + partSize >= chunkLimit)
      throw new Error(`Asset ${hash} cannot fit in one chunk payload`);
    if (size + partSize >= chunkLimit) {
      payloads.push(chunkSource(manifest, parts));
      parts = [];
      size = overhead;
    }
    parts.push(part);
    size += partSize;
  }
  if (parts.length) payloads.push(chunkSource(manifest, parts));

  await mkdir(out, { recursive: true });
  for (const name of await readdir(out)) {
    if (/^c-\d+\.js$/.test(name)) await rm(join(out, name));
  }
  for (const [index, source] of payloads.entries())
    await write(`c-${index + 1}.js`, source, chunkLimit);
}

const [command = "session", argument, ...extra] = Bun.argv.slice(2);
if (extra.length) throw new Error("Too many arguments");
if (command === "session" && argument === undefined) await session();
else if (command === "chunks" && argument === undefined) await chunks();
else if (command === "final" && argument === undefined) await final();
else if (command === "upload" && argument) await upload(argument);
else if (command === "deploy" && argument) await deploy(argument);
else
  throw new Error(
    "Usage: bun scripts/cf-payload.ts [chunks | final | session | upload <session-result.json> | deploy <completion-jwt>]",
  );
