// What the tests' `env` holds: the service's own bindings, and the migrations to apply.
import type { D1Migration } from "cloudflare:test";
import type { Env as AccountEnv } from "../src/env";

declare global {
  namespace Cloudflare {
    interface Env extends AccountEnv {
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
