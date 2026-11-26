import { blake3 } from "@noble/hashes/blake3.js";
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("asset upload sends the upload JWT and checks the Cloudflare response", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "tenor-cf-"));
  try {
    const base64 = Buffer.from("test asset").toString("base64");
    const hash = Buffer.from(blake3(Buffer.from(base64 + "html")))
      .toString("hex")
      .slice(0, 32);
    await Bun.write(join(cwd, "app/dist/index.html"), "test asset");
    await Bun.write(
      join(cwd, "session.json"),
      JSON.stringify({ jwt: "upload", buckets: [[hash]] }),
    );
    const generator = Bun.spawnSync(
      [process.execPath, join(import.meta.dir, "cf-payload.ts"), "upload", "session.json"],
      { cwd },
    );
    expect(generator.stderr.toString()).toBe("");
    expect(generator.exitCode).toBe(0);

    const source = await Bun.file(join(cwd, "out/cf/2-upload-1.js")).text();
    const load = new Function("accountId", "fetch", `return (${source});`);
    const upload = (status: number, body: object | string) =>
      load("test-account", async (url: string, init: RequestInit) => {
        expect(url).toBe(
          "https://api.cloudflare.com/client/v4/accounts/test-account/workers/assets/upload?base64=true",
        );
        expect(init.method).toBe("POST");
        expect(new Headers(init.headers).get("Authorization")).toBe("Bearer upload");
        expect(await ((init.body as FormData).get(hash) as File).text()).toBe(base64);
        return typeof body === "string"
          ? new Response(body, { status })
          : Response.json(body, { status });
      })();

    expect(await upload(200, { success: true, result: { jwt: "complete" } })).toEqual({
      jwt: "complete",
      uploaded: 1,
    });
    expect(await upload(200, { success: true, result: {} })).toEqual({ jwt: null, uploaded: 1 });
    expect(await upload(401, "Unauthorized")).toEqual({ error: "401Unauthorized" });
    expect(await upload(200, { success: false, errors: [] })).toHaveProperty("error");
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("self-contained payloads partition assets and use a fresh session for uploads and deploy", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "tenor-cf-"));
  try {
    const files = {
      "index.html": "x".repeat(5_000),
      "other.js": "other",
      "a-large.js": "x".repeat(972_000),
    };
    const manifest = Object.fromEntries(
      Object.entries(files).map(([name, content]) => {
        const base64 = Buffer.from(content).toString("base64");
        const hash = Buffer.from(blake3(Buffer.from(base64 + name.split(".").at(-1))))
          .toString("hex")
          .slice(0, 32);
        return ["/" + name, { hash, size: content.length }];
      }),
    );
    const { hash: index } = manifest["/index.html"]!;
    const { hash: other } = manifest["/other.js"]!;
    const { hash: large } = manifest["/a-large.js"]!;
    for (const [name, content] of Object.entries(files))
      await Bun.write(join(cwd, "app/dist", name), content);
    for (const command of ["chunks", "final"]) {
      const generator = Bun.spawnSync(
        [process.execPath, join(import.meta.dir, "cf-payload.ts"), command],
        { cwd },
      );
      expect(generator.stderr.toString()).toBe("");
      expect(generator.exitCode).toBe(0);
    }

    const scriptPath = "/accounts/test/workers/scripts/tenor";
    const sessionPath = scriptPath + "/assets-upload-session";
    const run = async (
      name: string,
      request: (options: { method: string; path: string; body: string | FormData }) => unknown,
      fetch?: (url: string, options: RequestInit) => Promise<Response>,
    ) => {
      const file = Bun.file(join(cwd, "out/cf", name));
      expect(file.size).toBeLessThan(1_300_000);
      const source = await file.text();
      return new Function("accountId", "cloudflare", "fetch", `return (${source})();`)(
        "test",
        { request },
        fetch,
      );
    };
    const session =
      (buckets: string[][]) =>
      ({ method, path, body }: { method: string; path: string; body: string | FormData }) => {
        expect(method).toBe("POST");
        expect(path).toBe(sessionPath);
        expect(JSON.parse(body as string)).toEqual({ manifest });
        return { result: { jwt: "fresh", buckets } };
      };
    const uploaded: string[][] = [];
    expect(
      await run("c-2.js", session([[index, large], [other], ["missing"]]), async (url, options) => {
        expect(url).toBe(
          "https://api.cloudflare.com/client/v4/accounts/test/workers/assets/upload?base64=true",
        );
        expect(new Headers(options.headers).get("Authorization")).toBe("Bearer fresh");
        uploaded.push([...(options.body as FormData).keys()]);
        return Response.json({ result: { jwt: uploaded.length === 2 ? "complete" : null } });
      }),
    ).toEqual({ uploaded: 2, remaining: 2, completionJwt: "complete" });
    expect(uploaded).toEqual([[index], [other]]);
    expect(
      await run(
        "c-1.js",
        session([[large]]),
        async () => new Response("Unauthorized", { status: 401 }),
      ),
    ).toEqual({ error: "401Unauthorized" });
    expect(await run("c-1.js", session([]))).toEqual({ done: true, jwt: "fresh" });
    expect(await run("c-final.js", session([[large]]))).toEqual({
      error: "Assets still missing",
      remaining: 1,
    });

    const paths: string[] = [];
    expect(
      await run("c-final.js", (request) => {
        paths.push(request.path);
        if (request.path === sessionPath) return session([])(request);
        if (request.path === scriptPath) {
          expect(JSON.parse((request.body as FormData).get("metadata") as string).assets.jwt).toBe(
            "fresh",
          );
        }
        return { result: null };
      }),
    ).toEqual({ script: null, subdomain: null, schedules: null, domain: null });
    expect(paths).toEqual([
      sessionPath,
      scriptPath,
      scriptPath + "/subdomain",
      scriptPath + "/schedules",
      "/accounts/test/workers/domains",
    ]);

    expect(await run("c-final.js", () => new Response("Unauthorized", { status: 401 }))).toEqual({
      error: "401Unauthorized",
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
