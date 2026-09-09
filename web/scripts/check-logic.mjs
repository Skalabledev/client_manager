// Checks the client-side logic in src/lib/derive.ts against whatever the API
// currently holds.
//
// This is the part of the frontend most likely to break silently: the
// backend has no ORDER BY and only equality filters, so ordering, reminder
// due-date bucketing and the "clients à relancer" rule are all computed
// here. A wrong result renders as a plausible-looking dashboard rather than
// an error, which is exactly what a test is for.
//
//   node scripts/check-logic.mjs        (needs the API running on :3000)
//
// Node's type stripping doesn't do bundler-style extensionless resolution,
// so the modules are copied to a temp dir with their specifiers rewritten.
// The code under test is otherwise byte-identical to what ships.

import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const API = process.env.API ?? "http://127.0.0.1:3000";

const dir = await mkdtemp(join(tmpdir(), "cm-logic-"));
for (const name of ["format.ts", "derive.ts", "types.ts"]) {
  await cp(join("src/lib", name), join(dir, name));
}
const derivePath = join(dir, "derive.ts");
await writeFile(
  derivePath,
  (await readFile(derivePath, "utf8"))
    .replace(/from "\.\/format"/g, 'from "./format.ts"')
    .replace(/from "\.\/types"/g, 'from "./types.ts"'),
);

const { bucketReminders, byOccurredDesc, clientsToRelance, summariseByStage } =
  await import(join(dir, "derive.ts"));
const { daysBetween, formatDate, fromDateInput, toDateInput } = await import(
  join(dir, "format.ts")
);

const get = async (path) => {
  const res = await fetch(`${API}${path}`);
  if (!res.ok) {
    console.error(
      `API ${path} -> ${res.status}. L'API tourne-t-elle sur :3000 ?`,
    );
    process.exit(2);
  }
  return res.json();
};

const now = Math.floor(Date.now() / 1000);
const { clients } = await get("/clients?limit=500&offset=0&deleted=0");
const { pipeline_stages: stages } = await get(
  "/pipeline-stages?limit=500&offset=0",
);
const { timeline_entrys: timeline } = await get(
  "/timeline-entries?limit=500&offset=0",
);
const { reminders } = await get("/reminders?limit=500&offset=0");

let failed = 0;
const check = (label, ok, detail = "") => {
  console.log(
    `  ${ok ? "ok  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`,
  );
  if (!ok) failed++;
};

console.log("\nordre");
const sorted = byOccurredDesc(timeline);
check(
  "historique trié du plus récent au plus ancien",
  sorted.every((e, i) => i === 0 || sorted[i - 1].occurred_at >= e.occurred_at),
  `${sorted.length} entrées`,
);

console.log("\nrappels");
const b = bucketReminders(reminders, now);
const pending = reminders.filter((r) => r.state !== "done");
check(
  "chaque rappel en cours tombe dans exactement un groupe",
  b.overdue.length + b.today.length + b.week.length + b.later.length ===
    pending.length,
  `retard=${b.overdue.length} auj=${b.today.length} semaine=${b.week.length} après=${b.later.length}`,
);
check(
  "les retards sont bien dans le passé",
  b.overdue.every((r) => r.due_at < now),
);
check(
  "« plus tard » est au-delà de 7 jours",
  b.later.every((r) => r.due_at > now + 7 * 86400),
);
check(
  "aucun rappel terminé n'est affiché",
  [...b.overdue, ...b.today, ...b.week, ...b.later].every(
    (r) => r.state !== "done",
  ),
);

console.log("\npipeline");
const cols = summariseByStage(clients, stages);
check(
  "colonnes ordonnées par position",
  cols.every(
    (c, i) => i === 0 || cols[i - 1].stage.position <= c.stage.position,
  ),
  cols.map((c) => `${c.stage.name}:${c.clients.length}`).join(" "),
);
check(
  "chaque client actif apparaît dans une seule colonne",
  cols.reduce((n, c) => n + c.clients.length, 0) === clients.length,
  `${clients.length} clients`,
);

console.log("\nclients à relancer");
const r30 = clientsToRelance(clients, timeline, 30, now);
check(
  "tous au-delà du seuil",
  r30.every((x) => x.days >= 30),
  r30.map((x) => `${x.client.name}(${x.days}j)`).join(" ") || "aucun",
);
check(
  "triés du plus négligé au moins",
  r30.every((x, i) => i === 0 || r30[i - 1].days >= x.days),
);
check(
  "les clients perdus sont exclus",
  r30.every((x) => x.client.state !== "lost"),
);
check(
  "un seuil de 0 renvoie tous les clients non perdus",
  clientsToRelance(clients, timeline, 0, now).length ===
    clients.filter((c) => c.state !== "lost").length,
);

console.log("\ndates");
check(
  "aller-retour epoch → champ date → epoch garde le même jour",
  formatDate(fromDateInput(toDateInput(now))) === formatDate(now),
  `${toDateInput(now)}`,
);
check(
  "daysBetween compte des jours entiers",
  daysBetween(now - 3 * 86400, now) === 3,
);

console.log(
  failed === 0
    ? "\ntoutes les vérifications passent\n"
    : `\n${failed} échec(s)\n`,
);
process.exit(failed === 0 ? 0 : 1);
