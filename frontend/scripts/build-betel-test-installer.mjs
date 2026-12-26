import { readFileSync, writeFileSync } from "node:fs";
const base = new URL("../../backend/supabase/",import.meta.url);
const migration = readFileSync(new URL("migrations/024_betel_checkout_pruebas.sql",base),"utf8");
const seed = readFileSync(new URL("betel-pruebas/seed_betel_pruebas.sql",base),"utf8");
// A single transaction rolls back DDL too if the expected Betel store or seed
// prerequisites are missing. Never concatenate schema_completo into this bundle.
const combined = "-- Betel Pruebas · Instalador incremental para la base ACTUAL de Betel\n" +
  "-- Revisar betel-pruebas/betel_checkout_preflight.sql y disponer de respaldo antes de instalar.\n" +
  migration.replace(/\nCOMMIT;\s*$/,"\n") +
  seed.replace(/^BEGIN;\s*/,"");
writeFileSync(new URL("betel-pruebas/INSTALAR_BETEL_PRUEBAS.sql",base),combined);
console.log("Instalador preparado. La instalacion se ejecuta desde el SQL Editor de Betel.");
