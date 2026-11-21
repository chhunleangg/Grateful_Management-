import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { ROLE_CODES, ROLE_DEFAULT_PERMISSIONS, ROLE_LABEL } from '@gs/shared';
import { db, pool } from './client';
import { roles } from './schema';
import { quotationsToEnglish } from './quotationEnglish';
import { ensureQuotationSetup } from './quotationServices';

const here = path.dirname(fileURLToPath(import.meta.url));
// Works from src/db (tsx) and from dist (bundled): look for the drizzle folder upwards.
const candidates = [
  path.resolve(here, '../../drizzle'),
  path.resolve(here, '../drizzle'),
  path.resolve(process.cwd(), 'drizzle'),
];

async function main() {
  const fs = await import('node:fs');
  const migrationsFolder = candidates.find((p) =>
    fs.existsSync(path.join(p, 'meta', '_journal.json')),
  );
  if (!migrationsFolder)
    throw new Error(`Migrations folder not found (looked in ${candidates.join(', ')})`);
  await migrate(db, { migrationsFolder });
  // eslint-disable-next-line no-console
  console.log(`✔ Migrations applied from ${migrationsFolder}`);
  // Roles added in code (e.g. Customs Broker) get their row with default permissions. Done
  // after migrating: a new role_code value can't be used inside the migration that adds it.
  const added = await db
    .insert(roles)
    .values(
      ROLE_CODES.map((code) => ({
        code,
        name: ROLE_LABEL[code],
        permissions: [...ROLE_DEFAULT_PERMISSIONS[code]],
      })),
    )
    .onConflictDoNothing()
    .returning({ code: roles.code });
  // eslint-disable-next-line no-console
  if (added.length) console.log(`✔ Added roles: ${added.map((r) => r.code).join(', ')}`);
  // Shipments whose clearance is an Exception (set by hand) take the Exception status too.
  // After migrating for the same reason: 0061 adds that shipment_status value.
  const flagged = await db.execute(
    sql`UPDATE shipments SET status = 'EXCEPTION'
         WHERE clearance_status = 'EXCEPTION' AND status <> 'EXCEPTION'`,
  );
  // eslint-disable-next-line no-console
  if (flagged.rowCount) console.log(`✔ ${flagged.rowCount} shipment(s) set to Exception`);
  // Quotations in English only, their notes as extra charges (the old text is kept in
  // quotation_text_backup). Only touches what still needs it.
  const q = await quotationsToEnglish(db);
  if (q.templates || q.quotes || q.lines)
    // eslint-disable-next-line no-console
    console.log(
      `✔ Quotations in English: ${q.templates} service(s), ${q.lines} rate row(s), ${q.quotes} quotation(s), ${q.charges} extra charge(s)`,
    );
  // Quotation setup (charges, services, rates) from the old port tables, where still empty.
  const setup = await ensureQuotationSetup(db);
  if (setup.charges || setup.lanes || setup.rates)
    // eslint-disable-next-line no-console
    console.log(
      `✔ Quotation setup: ${setup.charges} charge(s), ${setup.lanes} service(s), ${setup.rates} rate(s)`,
    );
  await pool.end();
}

main().catch(async (err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  await pool.end();
  process.exit(1);
});
