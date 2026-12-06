// What this computer can take, and how a film is rendered on it. A render costs about 1.7 GB whatever
// the settings (the bundler, Chrome, the encoder) and some 150 MB more for every frame drawn at the
// same time. So the big savings are elsewhere: one render at a time, no forgotten Remotion Studio, and
// a warning when the Mac is already swapping. The number of frames at a time follows the memory.
import { execFileSync } from "node:child_process";
import { statfsSync } from "node:fs";
import os from "node:os";
import { loadConfig } from "./config.mjs";

const MAC = process.platform === "darwin";
const sysctl = (name) => {
  try {
    return execFileSync("sysctl", ["-n", name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};

let fixed = null; // what never changes while the app runs
function hardware() {
  if (fixed) return fixed;
  const cores = os.cpus().length;
  fixed = {
    chip: (MAC ? sysctl("machdep.cpu.brand_string") : "") || os.cpus()[0]?.model || "",
    ramGb: Math.round(os.totalmem() / 2 ** 30),
    cores,
    // Apple silicon: the fast cores. The efficiency cores add little to a render.
    fastCores: (MAC ? Number(sysctl("hw.perflevel0.physicalcpu")) : 0) || cores,
  };
  return fixed;
}

let cached = null;
/** The machine right now (kept for five seconds): memory pressure 1 normal, 2 strained, 4 critical. */
export function machine() {
  if (cached && Date.now() - cached.at < 5000) return cached;
  const m = { ...hardware(), pressure: 1, swapUsedGb: 0, freeGb: null, at: Date.now() };
  if (MAC) {
    m.pressure = Number(sysctl("kern.memorystatus_vm_pressure_level")) || 1;
    const used = sysctl("vm.swapusage").match(/used = ([\d.]+)M/);
    m.swapUsedGb = used ? Math.round(Number(used[1]) / 102.4) / 10 : 0;
  }
  try {
    const fs = statfsSync(loadConfig().filmsPath);
    m.freeGb = Math.round((fs.bavail * fs.bsize) / 1e8) / 10;
  } catch {
    /* the films folder does not exist yet */
  }
  return (cached = m);
}

/**
 * How a film is rendered on this machine: { concurrency, lowMemory, notes[] }.
 * Measured on a MacBook with an M4 (4 fast cores) and 16 GB, in 1080p, while the Mac was swapping:
 *   900 frames: 4 at a time 47 s · 2 at a time 58–66 s · 6 at a time 75 s
 *   450 frames, peak memory: 1 at a time 1.7 GB (39 s) · 2: 1.9 GB (26 s) · 4: 2.1 GB (26 s) ·
 *   4 with --disallow-parallel-encoding 2.0 GB (27 s)
 * More than the fast cores is slower. Two at a time is close to four and saves a quarter of a
 * gigabyte, which matters with 8 GB. Low-memory mode (draw first, encode afterwards) saves little,
 * so it is kept for when the memory is critically short.
 */
export function renderPlan(m = machine()) {
  const byMemory = m.ramGb <= 8 ? 2 : m.ramGb <= 12 ? 3 : m.ramGb <= 16 ? 4 : m.ramGb <= 32 ? 6 : 8;
  let concurrency = Math.max(1, Math.min(byMemory, m.fastCores));
  let lowMemory = false;
  const notes = [];
  if (m.pressure >= 4) {
    concurrency = Math.max(1, Math.floor(concurrency / 2));
    lowMemory = true;
    notes.push("Minnet är nästan slut. Filmen görs i sparläge, alltså långsammare, så att datorn inte låser sig. Stäng program du inte använder först om du kan.");
  } else if (m.pressure >= 2) {
    notes.push("Minnet är ansträngt just nu. Stäng program du inte använder, så går det fortare.");
  }
  if (m.freeGb != null && m.freeGb < 8) notes.push(`Det är bara ${String(m.freeGb).replace(".", ",")} GB ledigt på disken. En färdig film behöver några gigabyte medan den görs.`);
  return { concurrency, lowMemory, notes };
}

/** The plan as environment for render.sh. */
export const renderEnv = (plan = renderPlan()) => ({ CONCURRENCY: String(plan.concurrency), LOW_MEMORY: plan.lowMemory ? "1" : "" });
/** … and as flags for a direct `remotion render`. */
export const renderFlags = (plan = renderPlan()) => [`--concurrency=${plan.concurrency}`, ...(plan.lowMemory ? ["--disallow-parallel-encoding"] : [])];
