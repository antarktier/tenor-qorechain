import { api } from "./api";
import { collect } from "./collector";
import { config } from "./config";
import { d1Store, type D1 } from "./store";

interface Env {
  DB: D1;
}
const settings = (env: Env) =>
  config(
    Object.fromEntries(Object.entries(env).filter(([, v]) => typeof v === "string")) as Record<
      string,
      string
    >,
  );

export default {
  fetch(request: Request, env: Env) {
    return api(d1Store(env.DB), settings(env))(request);
  },
  async scheduled(_event: unknown, env: Env) {
    await collect(d1Store(env.DB), settings(env));
  },
};
