const assert = require("assert");
const { spawnSync } = require("child_process");
const path = require("path");

const script = path.join(__dirname, "..", "prisma", "seed.js");
const result = spawnSync(process.execPath, [script], {
  cwd: path.join(__dirname, ".."),
  encoding: "utf8",
  env: {
    ...process.env,
    NODE_ENV: "production",
    SEED_SUPERADMIN_PASSWORD: "",
  },
});

assert.notStrictEqual(result.status, 0, "production seeding must reject a missing bootstrap password");
assert.match(
  `${result.stdout}\n${result.stderr}`,
  /Production seeding requires SEED_SUPERADMIN_PASSWORD/,
  "production seed should explain how to configure a safe bootstrap password"
);
console.log("Production seed safety test passed");
