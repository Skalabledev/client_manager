// Prints an APP_PASSWORD_HASH value for a password read from stdin.
// Uses only node:crypto so provision.sh can run it on a server that has no
// node_modules installed.
//
//   echo -n 'my password' | node scripts/hash-password.mjs

import { randomBytes, scryptSync } from "node:crypto";

const password = await new Promise((resolve) => {
  let buf = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => (buf += c));
  process.stdin.on("end", () => resolve(buf.replace(/\r?\n$/, "")));
});

if (!password) {
  console.error("no password on stdin");
  process.exit(1);
}

const salt = randomBytes(16);
const key = scryptSync(password, salt, 32);
process.stdout.write(
  `scrypt:${salt.toString("base64")}:${key.toString("base64")}\n`,
);
