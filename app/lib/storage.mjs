// What Infofilm keeps on the disk, and what can go: the video tools every film carries (shared
// between films with skills/infofilm/scripts/share_tools.sh) and the work files of finished films.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, statfsSync } from "node:fs";
import path from "node:path";
import { HOME_DIR, SKILL_DIR, loadConfig, toolEnv } from "./config.mjs";
import { runningJob, setProgress, startJob, summary as jobSummary } from "./jobs.mjs";
import { listProjects } from "./projects.mjs";
import { thumbsSize } from "./thumbs.mjs";

export const STORAGE_JOB = "_lagring"; // the key of the job that swaps the films' tools
const STORE = path.join(HOME_DIR, "verktyg");
const PREVIEW = path.join(HOME_DIR, "preview"); // the test film behind the profiles' test stills
const SHARE = path.join(SKILL_DIR, "scripts/share_tools.sh");
const MAC = process.platform === "darwin";

/** The size on disk of some paths, in bytes (`skip`: a folder name left out). Missing paths count as nothing. */
const du = (paths, skip) =>
  new Promise((resolve) => {
    const have = paths.filter((p) => existsSync(p));
    if (!have.length) return resolve(0);
    const args = ["-sk", ...(skip ? (MAC ? ["-I", skip] : [`--exclude=${skip}`]) : []), ...have];
    execFile("du", args, { maxBuffer: 1e6 }, (_err, out) => resolve(String(out || "").split("\n").reduce((n, l) => n + (Number(l.split("\t")[0]) || 0), 0) * 1024));
  });

const deps = (f) => {
  try {
    const p = JSON.parse(readFileSync(f, "utf8"));
    return JSON.stringify([p.dependencies || {}, p.devDependencies || {}]);
  } catch {
    return "";
  }
};

/** shared: a clone of the shared copy · own: its own copy of the same tools · other: its own, different tools · none */
function toolState(dir) {
  const nm = path.join(dir, "video/node_modules");
  if (!existsSync(nm)) return "none";
  if (existsSync(path.join(nm, ".infofilm-shared"))) return "shared";
  return deps(path.join(dir, "video/package.json")) === deps(path.join(SKILL_DIR, "template/video/package.json")) ? "own" : "other";
}

/** What a finished film no longer needs: review stills, temp files, a render that was cut short, webpack's cache. All of it is made again, free, when asked for. */
function workFiles(dir) {
  const out = path.join(dir, "out");
  const names = existsSync(out) ? readdirSync(out) : [];
  return [
    ...names.filter((n) => /^stills(-|$)/.test(n) || n === "tmp" || n.endsWith(".raw.mp4")).map((n) => path.join(out, n)),
    path.join(dir, "video/node_modules/.cache"),
  ].filter((p) => existsSync(p));
}

let cache = null;
/** The storage panel's numbers (kept for a minute: du walks every film). */
export async function storage(fresh = false) {
  const job = runningJob(STORAGE_JOB);
  if (cache && !fresh && !job && Date.now() - cache.at < 60000) return { ...cache.data, running: null };
  const films = [];
  for (const p of listProjects()) {
    const dir = path.join(loadConfig().filmsPath, p.id);
    const tools = toolState(dir);
    const finished = p.steps?.current === "done";
    films.push({
      id: p.id,
      title: p.title,
      tools,
      finished,
      busy: Boolean(runningJob(p.id)),
      bytes: await du([dir], "node_modules"),
      toolBytes: tools === "own" || tools === "other" ? await du([path.join(dir, "video/node_modules")]) : 0,
      workBytes: finished ? await du(workFiles(dir)) : 0,
    });
  }
  const previewTools = existsSync(PREVIEW) ? toolState(PREVIEW) : "none";
  let freeGb = null;
  try {
    const fs = statfsSync(loadConfig().filmsPath);
    freeGb = Math.round((fs.bavail * fs.bsize) / 1e8) / 10;
  } catch {
    /* no films folder yet */
  }
  const data = {
    films,
    filmBytes: films.reduce((n, f) => n + f.bytes, 0),
    shared: films.filter((f) => f.tools === "shared").length,
    own: films.filter((f) => f.tools === "own").length,
    previewOwn: previewTools === "own", // the app's own test film has a copy too
    ownBytes: films.filter((f) => f.tools === "own").reduce((n, f) => n + f.toolBytes, 0) + (previewTools === "own" ? await du([path.join(PREVIEW, "video/node_modules")]) : 0),
    otherBytes: films.filter((f) => f.tools === "other").reduce((n, f) => n + f.toolBytes, 0),
    storeBytes: await du([STORE]),
    workBytes: films.reduce((n, f) => n + f.workBytes, 0),
    workFilms: films.filter((f) => f.workBytes > 0).length,
    thumbBytes: thumbsSize(),
    freeGb,
    canShare: MAC,
  };
  cache = { at: Date.now(), data };
  return { ...data, running: job ? jobSummary(job) : null };
}

const freeBytes = () => {
  try {
    const fs = statfsSync(HOME_DIR);
    return fs.bavail * fs.bsize;
  } catch {
    return 0;
  }
};

/** Give every film that has its own copy of the tools a clone of the shared copy. One film at a time; a film
 * with a job running is left for next time, and a film that does not typecheck afterwards gets its own back. */
export function shareTools() {
  const root = loadConfig().filmsPath;
  const dirs = listProjects()
    .filter((p) => !runningJob(p.id) && toolState(path.join(root, p.id)) === "own")
    .map((p) => ({ name: p.title, dir: path.join(root, p.id) }));
  if (existsSync(PREVIEW) && toolState(PREVIEW) === "own" && !runningJob("preview")) dirs.push({ name: "Provfilmen för profilernas provbilder", dir: PREVIEW });
  if (!dirs.length) throw Object.assign(new Error("Alla filmer delar redan verktyg"), { status: 400 });
  const before = freeBytes();
  let n = 0;
  const steps = dirs.map((d) => ({
    label: d.name,
    cmd: "bash",
    // a film that cannot take the shared copy keeps its own: the others still get theirs
    args: ["-c", 'bash "$0" "$1" || true', SHARE, d.dir],
    cwd: SKILL_DIR,
    env: toolEnv(),
    keepProgress: true,
    parse: (l, job) => {
      if (/^tools: (shared|already|the film|this film|could not)/.test(l)) setProgress(job, { done: (n += 1), total: dirs.length, label: `film ${n} av ${dirs.length}` });
      return l.replace(/^tools: /, "");
    },
  }));
  const job = startJob(STORAGE_JOB, "Dela verktygen mellan filmerna", steps, {
    onDone: (j) => {
      cache = null;
      const freed = freeBytes() - before;
      j.data.freed = freed;
      // deleted files that a local Time Machine snapshot still holds are released when the snapshot expires (within a day)
      j.lines.push({ t: Date.now(), kind: "step", line: freed > 5e8 ? `Klart: ${(freed / 1e9).toFixed(1).replace(".", ",")} GB mer ledigt på disken` : "Klart. Det lediga utrymmet syns när macOS har släppt de gamla kopiorna, oftast inom ett dygn." });
    },
  });
  setProgress(job, { done: 0, total: dirs.length, label: `film 0 av ${dirs.length}` });
  return job;
}

/** Remove the work files of the finished films. Returns how much went. */
export async function cleanWork() {
  const root = loadConfig().filmsPath;
  let bytes = 0, films = 0;
  for (const p of listProjects()) {
    if (p.steps?.current !== "done" || runningJob(p.id)) continue;
    const paths = workFiles(path.join(root, p.id));
    if (!paths.length) continue;
    bytes += await du(paths);
    films += 1;
    for (const f of paths) rmSync(f, { recursive: true, force: true });
  }
  cache = null;
  return { bytes, films };
}
