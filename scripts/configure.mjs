import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { parseEnv } from "node:util";

// Shell variables override the local .env file, which also supports CI builds.
const root = new URL("../", import.meta.url);
const envFile = new URL(".env", root);
const env = {
  ...(existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {}),
  ...process.env,
};

const fields = {
  WORKER_NAME: /^[a-z0-9][a-z0-9-]{0,62}$/,
  D1_DATABASE_NAME: /^[A-Za-z0-9][A-Za-z0-9_-]*$/,
  D1_DATABASE_ID: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
};
for (const [key, pattern] of Object.entries(fields)) {
  if (!env[key] || !pattern.test(env[key])) {
    console.error(`Set a valid ${key} in .env or the shell environment. See .env.example.`);
    process.exit(1);
  }
}

const template = readFileSync(new URL("wrangler.toml", root), "utf8");
const config = template
  .replace(/^name\s*=.*$/m, `name = ${JSON.stringify(env.WORKER_NAME)}`)
  .replace(/^database_name\s*=.*$/m, `database_name = ${JSON.stringify(env.D1_DATABASE_NAME)}`)
  .replace(/^database_id\s*=.*$/m, `database_id = ${JSON.stringify(env.D1_DATABASE_ID)}`);
writeFileSync(new URL("wrangler.local.toml", root), config);
console.log("Generated wrangler.local.toml from wrangler.toml and environment settings.");
