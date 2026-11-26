import { blake3 } from "@noble/hashes/blake3.js";
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("asset upload sends the upload JWT and checks the Cloudflare response", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "tenor-cf-"));
  try {
    const base64 = Buffer.from("test asset").toString("base64");
    const hash = Buffer.from(blake3(Buffer.from(base64 + "html"))).toString("hex").slice(0, 32);
    await Bun.write(join(cwd, "app/dist/index.html"), "test asset");
    await Bun.write(join(cwd, "session.json"), JSON.stringify({ jwt: "upload", buckets: [[hash]] }));
    const generator = Bun.spawnSync(
      [process.execPath, join(import.meta.dir, "cf-payload.ts"), "upload", "session.json"],
      { cwd },
    );
    expect(generator.stderr.toString()).toBe("");
    expect(generator.exitCode).toBe(0);

    const source = await Bun.file(join(cwd, "out/cf/2-upload-1.js")).text();
    const load = new Function("accountId", "fetch", `return (${source});`);
    const upload = (status: number, body: object) =>
      load("test-account", async (url: string, init: RequestInit) => {
        expect(url).toBe(
          "https://api.cloudflare.com/client/v4/accounts/test-account/workers/assets/upload?base64=true",
        );
        expect(init.method).toBe("POST");
        expect(new Headers(init.headers).get("Authorization")).toBe("Bearer upload");
        expect(await ((init.body as FormData).get(hash) as File).text()).toBe(base64);
        return Response.json(body, { status });
      })();

    expect(await upload(200, { success: true, result: { jwt: "complete" } })).toEqual({
      jwt: "complete",
      uploaded: 1,
    });
    expect(await upload(200, { success: true, result: {} })).toEqual({ jwt: null, uploaded: 1 });
    await expect(upload(401, { success: true, result: {} })).rejects.toThrow("Asset upload failed");
    await expect(upload(200, { success: false, errors: [] })).rejects.toThrow("Asset upload failed");
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
