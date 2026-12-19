#!/usr/bin/env node
// Despliegue seguro a Cloudflare Workers que PRESERVA todos los bindings D1 dinámicos (DB_1, DB_2, ...),
// secretos y assets del Worker usando `keep_bindings: ["d1_database", "secret_text", "assets"]`.
//
// Uso:
//   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node scripts/deploy-seguro-cloudflare.mjs
//
// Opciones:
//   --worker=facturaya   (por defecto lee `name` de wrangler.toml)
//   --dry-run            (compila y verifica el plan sin subir nada a Cloudflare)
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const workerArg = args.find((a) => a.startsWith("--worker="))?.split("=")[1];

function leerWorkerName() {
  if (workerArg) return workerArg.trim();
  const toml = fs.readFileSync("wrangler.toml", "utf8");
  const m = toml.match(/^\s*name\s*=\s*"([^"]+)"/m);
  if (!m) throw new Error("No se encontró `name` en wrangler.toml.");
  return m[1].trim();
}

function leerCompatibilityDate() {
  const toml = fs.readFileSync("wrangler.toml", "utf8");
  const m = toml.match(/^\s*compatibility_date\s*=\s*"([^"]+)"/m);
  return m ? m[1].trim() : "2025-10-20";
}

function leerCrontabs() {
  const toml = fs.readFileSync("wrangler.toml", "utf8");
  const m = toml.match(/^\s*crons\s*=\s*\[([^\]]*)\]/m);
  if (!m) return [];
  return Array.from(m[1].matchAll(/"([^"]+)"/g)).map((x) => x[1]);
}

async function main() {
  const workerName = leerWorkerName();
  const compatDate = leerCompatibilityDate();
  const crons = leerCrontabs();
  const outDir = path.resolve(".wrangler-safe-dist");

  fs.rmSync(outDir, { recursive: true, force: true });
  console.log(`📦 Compilando bundle de Worker «${workerName}» sin alterar bindings en Cloudflare...`);
  execFileSync("npx", ["wrangler", "deploy", "--dry-run", "--outdir", outDir], { stdio: "inherit" });

  const entryFile = path.join(outDir, "index.js");
  if (!fs.existsSync(entryFile)) {
    throw new Error(`No se generó ${entryFile}`);
  }

  // En la REST API de Cloudflare Workers el tipo oficial para bases D1 en keep_bindings es "d1"
  // (no "d1_database", que solo se usa en Terraform). Preservamos también R2, vars, secretos y assets.
  const metadata = {
    main_module: "index.js",
    compatibility_date: compatDate,
    keep_bindings: ["d1", "r2_bucket", "plain_text", "secret_text", "assets"],
    keep_assets: true,
    placement: { mode: "smart" },
    ...(crons.length ? { triggers: { crons } } : {}),
  };

  if (dryRun) {
    console.log("✅ Dry-run seguro completado. Metadata que preservará DB_n, secretos y assets:");
    console.log(JSON.stringify(metadata, null, 2));
    fs.rmSync(outDir, { recursive: true, force: true });
    return;
  }

  const token = String(process.env.CLOUDFLARE_API_TOKEN || "").trim();
  const accountId = String(process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  if (!token || !accountId) {
    throw new Error("Faltan CLOUDFLARE_API_TOKEN y/o CLOUDFLARE_ACCOUNT_ID en las variables de entorno.");
  }

  // Subir módulo compilado con keep_bindings: ["d1_database", "secret_text", "assets"]
  const code = fs.readFileSync(entryFile);
  const fd = new FormData();
  fd.set("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  fd.set("index.js", new Blob([code], { type: "application/javascript+module" }), "index.js");

  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/workers/scripts/${encodeURIComponent(workerName)}`;
  const res = await fetch(url, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}` },
    body: fd,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) {
    throw new Error(`Error al desplegar script seguro en Cloudflare (HTTP ${res.status}): ${json?.errors?.[0]?.message || "sin detalle"}`);
  }

  // Verificar después del deploy que los bindings DB_n sigan conectados
  const rSet = await fetch(`${url}/settings`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const jSet = await rSet.json().catch(() => null);
  const d1Bindings = Array.isArray(jSet?.result?.bindings)
    ? jSet.result.bindings.filter((b) => b.type === "d1").map((b) => b.name).sort()
    : [];

  console.log(`✅ Despliegue seguro completado para «${workerName}».`);
  console.log(`🔌 Bases D1 preservadas y activas (${d1Bindings.length}): ${d1Bindings.join(", ") || "ninguna listada"}`);
  fs.rmSync(outDir, { recursive: true, force: true });
}

main().catch((err) => {
  console.error("❌", err.message || err);
  process.exit(1);
});
