// -*- coding: utf-8 -*-
/**
 * 🏛️ VERITAS ZERO-KNOWLEDGE PRIOR ART VERIFIER (`AGLS-432-Phi` via WASM32)
 * =========================================================================
 * Автономный верификатор `PRIOR_ART_MANIFEST.json` без единого внешнего npm-пакета.
 * Запуск: `node wasm/verify_manifest.mjs`
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadAvalonSabWasm } from "./avalon_sab_wasm.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

/**
 * Сериализует JSON побайтово идентично Python `json.dumps(..., ensure_ascii=False, sort_keys=True)`:
 * - отсортированные ключи объектов;
 * - разделители `", "` и `": "`;
 * - сохранение `.0` для float-поля `resonance_hz` (`432.0`).
 */
function canonicalPythonJson(value, keyHint = "") {
  if (value === null) {
    return "null";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new RangeError(`Non-finite numeric value in manifest for ${keyHint}`);
    }
    if (keyHint === "resonance_hz" && Number.isInteger(value)) {
      return value.toFixed(1);
    }
    return String(value);
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map((item) => canonicalPythonJson(item)).join(", ") + "]";
  }
  if (typeof value === "object") {
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort();
    const parts = keys.map((k) => `${JSON.stringify(k)}: ${canonicalPythonJson(value[k], k)}`);
    return "{" + parts.join(", ") + "}";
  }
  throw new TypeError(`Unsupported JSON value type: ${typeof value}`);
}

async function main() {
  const manifestPath = path.join(ROOT_DIR, "PRIOR_ART_MANIFEST.json");
  const wasmPath = path.join(__dirname, "avalon_sab_fast.wasm");
  const mjsPath = path.join(__dirname, "avalon_sab_wasm.mjs");

  const rawText = fs.readFileSync(manifestPath, "utf8");
  const manifest = JSON.parse(rawText);

  if (manifest.manifest_type !== "OMNISAVALON_ZERO_KNOWLEDGE_PRIOR_ART") {
    throw new Error(`Unexpected manifest_type: ${manifest.manifest_type}`);
  }
  if (manifest.primary_seal_standard !== "AGLS-432-Phi") {
    throw new Error(`Unexpected seal standard: ${manifest.primary_seal_standard}`);
  }
  if (manifest.source_code_disclosed !== false) {
    throw new Error("Expected source_code_disclosed to be false");
  }
  if (!Array.isArray(manifest.artifacts) || manifest.artifacts_count !== manifest.artifacts.length) {
    throw new Error("Artifact count mismatch in manifest");
  }

  const sab = await loadAvalonSabWasm(fs.readFileSync(wasmPath));
  if (sab.abiVersion() < 43202) {
    throw new Error(`Unexpected WASM ABI version: ${sab.abiVersion()}`);
  }

  const expectedRoot = String(manifest.manifest_root_agls_hex || "").trim().toLowerCase();
  const bodyWithoutRoot = { ...manifest };
  delete bodyWithoutRoot.manifest_root_agls_hex;

  const canonical = canonicalPythonJson(bodyWithoutRoot);
  const actualRoot = sab.agls432PhiHex(canonical);
  if (actualRoot !== expectedRoot) {
    throw new Error(
      `Root AGLS-432-Phi mismatch: expected=${expectedRoot}, actual=${actualRoot}`,
    );
  }

  // Контрольная сверка публично приложенных WASM/MJS файлов из манифеста
  const bundledChecks = [
    { logical: "avalon.os/core/native/avalon_sab_fast.wasm", file: wasmPath },
    { logical: "avalon.os/core/native/avalon_sab_wasm.mjs", file: mjsPath },
  ];
  for (const chk of bundledChecks) {
    const entry = manifest.artifacts.find((a) => a.artifact_path === chk.logical);
    if (!entry) {
      throw new Error(`Missing manifest artifact entry: ${chk.logical}`);
    }
    const rawBytes = fs.readFileSync(chk.file);
    if (rawBytes.length !== entry.size_bytes) {
      throw new Error(`Size mismatch for ${chk.logical}: ${rawBytes.length} vs ${entry.size_bytes}`);
    }
    const actualHex = sab.agls432PhiHex(rawBytes);
    if (actualHex !== entry.agls_432_phi_hex) {
      throw new Error(`Seal mismatch for ${chk.logical}: ${actualHex} vs ${entry.agls_432_phi_hex}`);
    }
  }

  console.log(`Creator: ${manifest.creator}`);
  console.log(`Recorded UTC: ${manifest.recorded_utc} (${manifest.resonance_hz} Hz)`);
  console.log(`Artifacts anchored (ZK): ${manifest.artifacts_count}`);
  console.log(`Root AGLS-432-Phi: ${actualRoot}`);
  console.log("VERITAS_PRIOR_ART_MANIFEST_OK");
}

main().catch((err) => {
  console.error("VERITAS_PRIOR_ART_VERIFY_FAILED:", err);
  process.exit(1);
});
