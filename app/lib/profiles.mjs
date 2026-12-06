// Client profiles in the app: read, edit, upload material, let Claude build one, render test stills.
// Edits always go to the user's own profiles folder (~/Kundprofiler by default): a built-in profile
// from the skill is copied there first, so the repo stays clean and `git pull` never clashes.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { claudeStep } from "./claude.mjs";
import { HOME_DIR, SKILL_DIR, loadConfig, toolEnv } from "./config.mjs";
import { lockJob, runningJob, startJob, unlockJob } from "./jobs.mjs";
import { SAFE_ID, defaultLoop, designLinks, filmPictures, listProfiles, listProjects, musicLoops } from "./projects.mjs";
import { toTrash } from "./trash.mjs";

const PREVIEW = path.join(HOME_DIR, "preview");
const readJson = (f, fb = null) => {
  try {
    return JSON.parse(readFileSync(f, "utf8"));
  } catch {
    return fb;
  }
};
/** cuts.json for writing: {} when absent, an error when present but unreadable (never drop its entries). */
const cutsFor = (f) => {
  if (!existsSync(f)) return {};
  try {
    return JSON.parse(readFileSync(f, "utf8"));
  } catch {
    throw err(`${f} går inte att läsa: rätta eller ta bort filen först`, 500);
  }
};
const readText = (f) => (existsSync(f) ? readFileSync(f, "utf8") : "");
const writeJson = (f, o) => writeFileSync(f, JSON.stringify(o, null, 2) + "\n");
const err = (msg, status = 400) => Object.assign(new Error(msg), { status });

export const ownRoot = () => loadConfig().profilesPath;
export const jobKey = (id) => `kund:${id}`;

function find(id) {
  if (!SAFE_ID.test(id || "") && !/^_[A-Za-z0-9._-]+$/.test(id || "")) throw err("ogiltig profil");
  const p = listProfiles().find((x) => x.id === id);
  if (!p) throw err(`hittar ingen profil "${id}"`, 404);
  return { ...p, own: path.dirname(p.dir) === ownRoot() };
}

/** The profile's folder, copied into the own profiles folder first when it is a built-in one. */
export function writableDir(id) {
  const p = find(id);
  if (p.own) return p.dir;
  const dst = path.join(ownRoot(), id);
  mkdirSync(ownRoot(), { recursive: true });
  cpSync(p.dir, dst, { recursive: true });
  return dst;
}

function files(dir, sub) {
  const d = path.join(dir, sub);
  if (!existsSync(d)) return [];
  return readdirSync(d)
    .filter((f) => !f.startsWith(".") && statSync(path.join(d, f)).isFile())
    .map((f) => ({ name: f, path: `${sub}/${f}`, size: statSync(path.join(d, f)).size }));
}

const PICTURE = /\.(jpe?g|png|webp)$/i;
const enc = encodeURIComponent;
// three pictures spread over a film: the first, the middle and the last
const spread = (xs) => (xs.length <= 3 ? xs : [xs[0], xs[Math.floor(xs.length / 2)], xs[xs.length - 1]]);

/** The pictures that show what a film in this profile looks like: the profile's own examples/ folder, the
 * built-in profile's when an own copy has none, else pictures from the newest film made in the profile.
 * Each is { thumb, src }: `thumb` takes ?w=240|480|960, `src` is the picture itself. */
export function examplesOf(p, films = filmPictures()) {
  for (const dir of [p.dir, path.join(SKILL_DIR, "profiles", p.id)]) {
    const d = path.join(dir, "examples");
    if (!existsSync(d)) continue;
    const list = readdirSync(d).filter((f) => PICTURE.test(f) && !f.startsWith(".")).sort();
    if (!list.length) continue;
    return {
      from: null,
      stored: dir === p.dir,
      list: list.slice(0, 6).map((f) => {
        const v = Math.round(statSync(path.join(d, f)).mtimeMs);
        return { file: `examples/${f}`, thumb: `/thumb/p/${enc(p.id)}/examples/${enc(f)}?v=${v}`, src: `/pfiles/${enc(p.id)}/examples/${enc(f)}?v=${v}` };
      }),
    };
  }
  const film = films.find((f) => f.profile === p.id && f.images.length);
  if (!film) return { from: null, stored: false, list: [] };
  return {
    from: { id: film.id, title: film.title },
    stored: false,
    list: spread(film.images).map((f) => ({ file: null, thumb: `/thumb/f/${enc(film.id)}/video/public/img/${enc(f)}`, src: `/files/${enc(film.id)}/video/public/img/${enc(f)}` })),
  };
}

/** Every profile as the gallery shows it: what it is, what it suits and what a film in it looks like. */
export function gallery() {
  const films = filmPictures();
  return listProfiles().map(({ dir, ...p }) => ({ ...p, examples: examplesOf({ ...p, dir }, films), films: films.filter((f) => f.profile === p.id).length }));
}

/** Three pictures from the newest film made in the profile become its examples (1280 pixels wide). */
export function examplesFromFilm(id) {
  const p = find(id);
  const film = filmPictures().find((f) => f.profile === id && f.images.length);
  if (!film) throw err("det finns ingen film med bilder i den här profilen än", 404);
  const dst = path.join(writableDir(id), "examples");
  mkdirSync(dst, { recursive: true });
  for (const f of readdirSync(dst)) if (PICTURE.test(f)) rmSync(path.join(dst, f), { force: true });
  spread(film.images).forEach((f, i) => {
    const src = path.join(loadConfig().filmsPath, film.id, "video/public/img", f);
    const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-i", src, "-vf", "scale='min(1280,iw)':-2", "-q:v", "4", path.join(dst, `${i + 1}.jpg`)], { env: toolEnv() });
    if (r.status !== 0) cpSync(src, path.join(dst, `${i + 1}.jpg`));
  });
  return { film: film.title, own: p.own };
}

export function readProfile(id) {
  const p = find(id);
  const d = p.dir;
  const prof = readJson(path.join(d, "profile.json"), {});
  const app = readJson(path.join(d, ".infofilm-app.json"), {});
  const formats = prof.formats || ["16:9", "1:1"];
  const stills = {};
  for (const fmt of formats) {
    const rel = `out/stills-${fmt.replace(":", "x")}/review`;
    const dir = path.join(PREVIEW, rel);
    if (readText(path.join(PREVIEW, ".profile")).trim() === id && existsSync(dir))
      stills[fmt] = readdirSync(dir).filter((f) => f.endsWith("_review.jpg")).sort().map((f) => ({ path: `${rel}/${f}`, mtime: statSync(path.join(dir, f)).mtimeMs }));
  }
  return {
    id,
    own: p.own,
    dir: d,
    profile: prof,
    style: readJson(path.join(d, "style.json"), {}),
    design: readJson(path.join(d, "design.json"), {}),
    voice: readJson(path.join(d, "voice.json"), null),
    notes: readText(path.join(d, "NOTES.md")),
    links: readText(path.join(d, "material/LINKS.md")),
    material: files(d, "material").filter((f) => f.name !== "LINKS.md"),
    fonts: files(d, "fonts").filter((f) => /\.(woff2?|ttf|otf)$/i.test(f.name)),
    images: files(d, "img"),
    examples: examplesOf(p),
    films: filmPictures().filter((f) => f.profile === id).length,
    about: prof.about || p.about || "",
    loops: musicLoops(path.join(d, "music"), { profile: true }).map((m) => ({ ...m, path: `music/${m.file}` })),
    loop: defaultLoop(prof, musicLoops(path.join(d, "music"), { profile: true })),
    stills,
    claudeSession: app.claudeSession || null,
    claudeLast: app.claudeLast || null,
  };
}

// a font file's weight from its name: "BrandSans-SemiBold.woff2" → 600
const WEIGHTS = [[/hairline|thin/i, 100], [/extra-?light|ultra-?light/i, 200], [/light/i, 300], [/medium/i, 500], [/semi-?bold|demi-?bold/i, 600], [/extra-?bold|ultra-?bold/i, 800], [/black|heavy/i, 900], [/bold/i, 700]];
export const fontWeight = (name) => WEIGHTS.find(([re]) => re.test(name))?.[1] ?? 400;

/** The client's own font files (fonts/*.woff2|woff|ttf|otf, not the Google folder) wired into every role that
 * uses its own files (google: false), with a weight from each name; a weight set earlier is kept. */
function wireFonts(d) {
  const f = path.join(d, "profile.json");
  const prof = readJson(f, {});
  const own = files(d, "fonts").filter((x) => /\.(woff2?|ttf|otf)$/i.test(x.name));
  let changed = false;
  for (const role of ["display", "ui"]) {
    const spec = prof.fonts?.[role];
    if (!spec || spec.google !== false) continue;
    const before = JSON.stringify(spec.files || []);
    spec.files = own.map((x) => ({ file: x.path, weight: (spec.files || []).find((e) => e.file === x.path)?.weight ?? fontWeight(x.name) }));
    if (JSON.stringify(spec.files) !== before) changed = true;
  }
  if (changed) writeJson(f, prof);
  return changed;
}

/** Save what the profile page edits. Each part is optional; only what is sent changes. */
export function saveProfile(id, b) {
  const d = writableDir(id);
  let fontsChanged = false;
  if (b.profile) {
    const f = path.join(d, "profile.json");
    const cur = readJson(f, {});
    const before = JSON.stringify(cur.fonts || {});
    const next = { ...cur };
    for (const k of ["name", "kicker", "language", "locale", "formats", "motion", "backdrop", "filmLook", "ground"]) if (k in b.profile) next[k] = b.profile[k];
    for (const k of ["palette", "card", "plate", "endCard"]) if (b.profile[k]) next[k] = { ...(cur[k] || {}), ...b.profile[k] };
    if ("logo" in b.profile) next.logo = b.profile.logo;
    if ("designSystems" in b.profile) next.designSystems = designLinks(b.profile.designSystems, cur.designSystems);
    if (b.profile.fonts) {
      next.fonts = { ...(cur.fonts || {}) };
      for (const [role, spec] of Object.entries(b.profile.fonts)) next.fonts[role] = { ...(cur.fonts?.[role] || {}), ...spec };
    }
    // the placeholder note goes once the profile has been edited by hand or by Claude
    if (/PLACEHOLDER/i.test(next._doc || "")) next._doc = "Client profile. See profiles/README.md in the infofilm skill.";
    if (typeof b.profile.about === "string") next.about = b.profile.about.trim().slice(0, 240);
    // only a real change is written, and a new "about" line alone keeps the file's date: the films
    // made in the profile compare dates to know whether its look has changed
    const look = (o) => JSON.stringify({ ...o, about: undefined });
    if (JSON.stringify(next) !== JSON.stringify(cur)) {
      const st = existsSync(f) ? statSync(f) : null;
      writeJson(f, next);
      if (st && look(next) === look(cur)) utimesSync(f, st.atime, st.mtime);
    }
    fontsChanged = JSON.stringify(next.fonts || {}) !== before;
  }
  // a role switched to the client's own files gets the uploaded files
  if (b.profile?.fonts) wireFonts(d);
  if (b.style) {
    const f = path.join(d, "style.json");
    writeJson(f, { ...readJson(f, {}), ...b.style });
  }
  if (b.design) {
    const f = path.join(d, "design.json");
    writeJson(f, { model: "eleven_ttv_v3", ...readJson(f, {}), ...b.design });
  }
  if (b.voice !== undefined) {
    const f = path.join(d, "voice.json");
    if (b.voice && b.voice.voice_id) writeJson(f, { ...readJson(f, {}), ...b.voice });
    else rmSync(f, { force: true });
  }
  if (b.music) {
    // the default loop ("" = no music in new films) and the loops' names
    const f = path.join(d, "profile.json");
    const cur = readJson(f, {});
    if ("loop" in b.music) writeJson(f, { ...cur, music: { ...(cur.music || {}), bed: b.music.loop || null } });
    // the loops' names, when the profile has loops (a new profile has no music folder yet)
    const cf = path.join(d, "music/cuts.json");
    if (b.music.labels && Object.keys(b.music.labels).length && existsSync(cf)) {
      const cuts = cutsFor(cf);
      for (const [k, label] of Object.entries(b.music.labels)) if (cuts[k]) cuts[k].label = String(label).slice(0, 40) || k;
      writeJson(cf, cuts);
    }
  }
  if (typeof b.notes === "string") writeFileSync(path.join(d, "NOTES.md"), b.notes);
  if (typeof b.links === "string") {
    mkdirSync(path.join(d, "material"), { recursive: true });
    writeFileSync(path.join(d, "material/LINKS.md"), b.links);
  }
  return { fontsChanged };
}

const KINDS = { material: "material", logo: ".", font: "fonts", image: "img", music: "music", example: "examples" };

/** A file from the page (base64). Logos land next to profile.json, fonts in fonts/, the rest in material/. */
export function upload(id, { kind, name, data }) {
  if (!KINDS[kind]) throw err("okänd filtyp");
  const safe = String(name || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+/, "");
  if (!safe) throw err("filen saknar namn");
  if (kind === "logo" && !/\.(svg|png)$/i.test(safe)) throw err("loggan ska vara SVG eller PNG");
  if (kind === "font" && !/\.(woff2|woff|ttf|otf)$/i.test(safe)) throw err("typsnitt ska vara woff2, woff, ttf eller otf");
  if (kind === "music" && !/\.(wav|mp3|m4a|aiff?|flac)$/i.test(safe)) throw err("musiken ska vara WAV, MP3, M4A, AIFF eller FLAC");
  if (kind === "example" && !PICTURE.test(safe)) throw err("exempelbilden ska vara JPG, PNG eller WebP");
  const d = writableDir(id);
  const dir = path.join(d, KINDS[kind]);
  mkdirSync(dir, { recursive: true });
  const fileName = kind === "logo" ? `logo${path.extname(safe).toLowerCase()}` : safe;
  writeFileSync(path.join(dir, fileName), Buffer.from(String(data || ""), "base64"));
  if (kind === "music") {
    // a new background loop: its key is bed-<name>, its label the file's name; films find it in music/suno/
    const cf = path.join(dir, "cuts.json");
    const cuts = cutsFor(cf);
    const stem = path.parse(fileName).name;
    const key = "bed-" + stem.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    cuts[key] = { file: `suno/${fileName}`, label: stem.replace(/[-_]+/g, " ") };
    writeJson(cf, cuts);
  }
  if (kind === "font") wireFonts(d);
  if (kind === "logo") {
    const f = path.join(d, "profile.json");
    const cur = readJson(f, {});
    writeJson(f, { ...cur, logo: { height: 56, ...(cur.logo || {}), file: fileName } });
  }
  return { path: path.posix.join(KINDS[kind], fileName) };
}

export function removeFile(id, rel) {
  if (!/^(material|img|fonts|music|examples)\/[^/]+$/.test(rel || "") || rel.includes("..") || rel === "music/cuts.json") throw err("kan inte ta bort den filen");
  const d = writableDir(id);
  rmSync(path.join(d, rel), { force: true });
  if (rel.startsWith("fonts/")) wireFonts(d);
  if (rel.startsWith("music/")) {
    // the loop goes from cuts.json too, and stops being the default
    const cf = path.join(d, "music/cuts.json");
    if (existsSync(cf)) {
      const cuts = cutsFor(cf);
      for (const [k, c] of Object.entries(cuts)) if (c?.file && path.basename(c.file) === path.basename(rel)) delete cuts[k];
      writeJson(cf, cuts);
    }
  }
}

/** A sender to the wastebasket. Only the user's own profiles: a built-in one lives in the skill. Films made
 * with it keep working (they hold their own copy) but can no longer take profile changes. */
export function deleteProfile(id) {
  const p = find(id);
  if (!p.own) throw err("en inbyggd profil kan inte raderas", 400);
  const busy = runningJob(jobKey(id));
  if (busy) throw err(`"${busy.title}" körs för profilen: avbryt det först`, 409);
  const films = listProjects().filter((x) => x.profile === id).map((x) => x.title);
  const builtin = existsSync(path.join(SKILL_DIR, "profiles", id, "profile.json"));
  const entry = toTrash("avsandare", id, p.dir, p.name);
  return { entry, films, builtin };
}

/** A new profile from _mall, in the own profiles folder. */
export function createProfile(name) {
  const id = String(name || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!id) throw err("ange profilens namn");
  if (listProfiles().some((p) => p.id === id)) throw err(`det finns redan en profil som heter ${id}`, 409);
  mkdirSync(ownRoot(), { recursive: true });
  const job = startJob(jobKey(id), "Ny profil", [
    { label: "Ny profil från _mall", cmd: "bash", args: [path.join(SKILL_DIR, "scripts/new_profile.sh"), id, "--name", String(name)], cwd: SKILL_DIR, env: { INFOFILM_PROFILES: ownRoot() } },
  ]);
  return { id, job };
}

/** Claude builds or adjusts the profile from what is in material/ (and the links). */
export function profileClaude(id, prompt, title) {
  const d = writableDir(id);
  const step = claudeStep(id, d, prompt, { kind: "profile" });
  return startJob(jobKey(id), title || "Claude: profilen", [step], {
    onDone: (j) => {
      const f = path.join(d, ".infofilm-app.json");
      writeJson(f, { ...readJson(f, {}), claudeSession: j.data.session || null, claudeLast: { at: Date.now(), status: j.status, result: j.data.result ?? null } });
    },
  });
}

export const profilePrompt = () => PROFILE_PROMPT.replace("<skill>", SKILL_DIR);
export const syncPrompt = () => SYNC_PROMPT.replace("<skill>", SKILL_DIR);
const PROFILE_PROMPT =
  "Bygg den här profilen från materialet: allt i material/ (grafisk manual, loggor, exempel, presentationer), länkarna i material/LINKS.md och anteckningarna i NOTES.md. Läs skillens profiles/README.md och references/style.md först. Fyll i profile.json (färger per roll, typsnitt, logga, kortform, rörelse, slutkort), style.json (bildstilen för illustrationerna och never-listan), design.json (berättarrösten) och NOTES.md (tonalitet, tilltal, ord, regler). Ta färger, typsnitt och logga ur materialet, gissa aldrig: det som saknas skriver du som en fråga sist i NOTES.md och i ditt svar. Fråga bara om profilens identitet (utseende, tonalitet, regler för alla filmer), aldrig om en enskild film: ämne, stämning, längd, format och godkännanden väljs när filmen görs. Finns det länkar i designSystems i profile.json, läs varje designsystem (eller dess ögonblicksbild i design-systems/) och synka in dess tokens enligt avsnittet ”Design systems” i profiles/README.md. Kontrollera kontrasten (bandText på band, ink på surfaceLight, minst 4,5:1). Kör sedan python3 <skill>/template/tools/fetch_fonts.py . för Google-typsnitten. Avsluta med en kort sammanfattning av profilen och vad du behöver från mig.";

/** The newest change in the skill's template (its code, not node_modules or renders). */
function templateStamp(dir = path.join(SKILL_DIR, "template")) {
  let newest = 0;
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const f = path.join(dir, name);
    const st = statSync(f);
    newest = Math.max(newest, st.isDirectory() ? templateStamp(f) : st.mtimeMs);
  }
  return Math.round(newest);
}

const SYNC_PROMPT =
  "Synka profilens designsystem in i profilen. Läs skillens profiles/README.md, avsnittet \"Design systems\". Läs varje länk i \"designSystems\" i profile.json: med verktyget Artifact (action read) om det är en claude.ai-länk, annars med WebFetch. Spara det du läste som en ögonblicksbild i design-systems/<kortnamn>.md (tokens med värden, typografi, form, bildspråk och tonalitet, och länken och datumet överst) och peka på den med \"file\" på länken. Mappa designsystemets tokens till profilens roller: färger till palette, typsnitt till fonts, hörnradie, kantlinjer och skuggor till card och plate, och bildspråk eller tonalitet till style.json och NOTES.md. Gissa inget: det som inte framgår skriver du som en fråga sist i NOTES.md. Skriv namnet, dagens datum (syncedAt) och ögonblicksbildens sökväg (file) på varje länk i designSystems, och en tabell i NOTES.md under \"Designsystem\" som visar vilken token som blev vilken roll och vad som skiljer mot hur profilen såg ut förut. Kontrollera kontrasten (bandText på band, ink på surfaceLight, minst 4,5:1). Har typsnitten ändrats, kör python3 <skill>/template/tools/fetch_fonts.py . Avsluta med en kort sammanfattning av vad som ändrades.";

const lockPreview = (job) => lockJob("preview", job);
const releasePreview = () => unlockJob("preview");

/** Test stills: one small preview film (made once), switched to this profile, stills per format. */
export function previewProfile(id) {
  const p = find(id);
  const prof = readJson(path.join(p.dir, "profile.json"), {});
  const formats = (prof.formats || ["16:9", "1:1"]).join(",");
  const steps = [];
  if (!existsSync(path.join(p.dir, "fonts/google.json")))
    steps.push({ label: "Typsnitt", cmd: "python3", args: [path.join(SKILL_DIR, "template/tools/fetch_fonts.py"), p.dir], cwd: p.dir });
  // one test film for all profiles: one preview at a time
  const other = runningJob("preview");
  if (other) throw err("testbilder görs redan för en annan profil, vänta tills de är klara", 409);
  // made once, and made again when the skill's template has changed or an earlier attempt broke off
  const stamp = String(templateStamp());
  const stampFile = path.join(PREVIEW, ".template-stamp");
  const broken = !existsSync(path.join(PREVIEW, "video/node_modules")) || readText(stampFile).trim() !== stamp;
  if (existsSync(PREVIEW) && broken) rmSync(PREVIEW, { recursive: true, force: true });
  rmSync(path.join(PREVIEW, ".profile"), { force: true });
  if (!existsSync(path.join(PREVIEW, "film.json")))
    steps.push({ label: "Testfilm (första gången, ca en minut)", cmd: "bash", args: [path.join(SKILL_DIR, "scripts/new_film.sh"), PREVIEW, "--profile", p.dir, "--mode", "klipp", "--format", formats, "--slug", "test", "--title", "Test"], cwd: SKILL_DIR, parse: (l) => (/npm notice/.test(l) ? null : l), after: () => writeFileSync(stampFile, stamp + "\n") });
  steps.push({ label: "Profilen i testfilmen", cmd: "python3", args: [path.join(SKILL_DIR, "scripts/apply_profile.py"), p.dir, PREVIEW, "--formats", formats], cwd: PREVIEW });
  const fmts = formats.split(",");
  for (const fmt of fmts) {
    steps.push({ label: `Tidslinje ${fmt}`, cmd: "python3", args: ["tools/build_timeline.py"], cwd: PREVIEW, env: { FORMAT: fmt } });
    steps.push({
      label: `Testbilder ${fmt}`,
      cmd: "node",
      args: ["tools/review.mjs", "3", "S01-the-year", "S02-the-rule", "S03-end-card"],
      cwd: path.join(PREVIEW, "video"),
      env: { STILLS_DIR: path.join(PREVIEW, "out", `stills-${fmt.replace(":", "x")}`) },
      parse: (l) => (/Detected differing memory|Memory reported|docker run|lower amount/.test(l) ? null : l),
    });
  }
  // the job belongs to the profile (its page shows it) and also holds the shared "preview" lock
  const job = startJob(jobKey(id), "Testbilder", steps, {
    onDone: (j) => {
      releasePreview();
      if (j.status === "done") writeFileSync(path.join(PREVIEW, ".profile"), id + "\n");
    },
  });
  lockPreview(job);
  return job;
}

/** Files the page may show: the profile's logo, images and material, and the preview stills. */
export function profileFile(id, rel) {
  if (rel.startsWith("preview/")) {
    const r = rel.slice("preview/".length);
    if (!/^out\/stills-[^/]+\/review\/[^/]+_review\.jpg$/.test(r)) throw err("inte tillåtet", 403);
    return path.join(PREVIEW, r);
  }
  if (!/^(logo\.(svg|png)|img\/[^/]+|material\/[^/]+|examples\/[^/]+\.(jpe?g|png|webp)|music\/[^/]+\.(wav|mp3|m4a|aiff?|flac))$/i.test(rel) || rel.includes("..")) throw err("inte tillåtet", 403);
  const own = path.join(find(id).dir, rel);
  // an own copy of a built-in profile shows the built-in examples until it gets its own
  if (rel.startsWith("examples/") && !existsSync(own)) return path.join(SKILL_DIR, "profiles", id, rel);
  return own;
}

/** A project's voice → the profile, so the client's next films get the same narrator. */
export function voiceToProfile(projectDir, profileId) {
  const d = writableDir(profileId);
  for (const [src, dst] of [["voice/voice.json", "voice.json"], ["voice/design.json", "design.json"]]) {
    if (existsSync(path.join(projectDir, src))) cpSync(path.join(projectDir, src), path.join(d, dst));
  }
  return d;
}
