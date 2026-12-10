// Edits made by hand in the app: a scene's title and narration in the script, and a picture's
// description in art/shots.json. Claude proposes, the user has the last word.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { runAction } from "./actions.mjs";
import { runningJob } from "./jobs.mjs";
import { logLine, projectDir } from "./projects.mjs";

const err = (msg, status = 400) => Object.assign(new Error(msg), { status });
const free = (id) => {
  const busy = runningJob(id);
  if (busy) throw err(`"${busy.title}" körs i filmen: vänta tills det är klart`, 409);
};

/** What the user typed, as narration paragraphs: one line each, nothing that the script's format
 * would read as a heading, a direction or a comment. */
function paragraphs(text) {
  return String(text ?? "")
    .replace(/\r/g, "")
    .replace(/<!--[^]*?-->/g, "")
    .replace(/<!--|-->/g, "")
    .split(/\n+/)
    .map((l) => l.replace(/^[\s#>]+/, "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/**
 * Replace one scene's narration (and its card title) in the script. The scene's heading, its
 * comments (title, facts, notes) and its "> visual:" direction stay as they are. Scenes are found
 * the way tools/script_parse.py finds them. Returns { changed }.
 */
export function editScript(src, sceneId, { title, text }) {
  const lines = src.split("\n");
  const head = (l) => l.match(/^## (S\d+[a-z]?)\s*·\s*(.+)$/);
  let start = -1, end = lines.length, inComment = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (inComment) {
      inComment = !l.includes("-->");
      continue;
    }
    if (l.trimStart().startsWith("<!--")) {
      inComment = !l.includes("-->");
      continue;
    }
    if (start >= 0 && (/^# /.test(l) || head(l))) {
      end = i;
      break;
    }
    if (head(l)?.[1] === sceneId) start = i;
  }
  if (start < 0) throw err(`scenen ${sceneId} finns inte i manuset`, 404);

  // the scene's block: keep the comments and the directions, drop the old narration
  const keep = [], was = [];
  inComment = false;
  for (const l of lines.slice(start + 1, end)) {
    if (inComment) {
      keep.push(l);
      inComment = !l.includes("-->");
    } else if (l.trimStart().startsWith("<!--")) {
      keep.push(l);
      inComment = !l.includes("-->");
    } else if (l.startsWith(">")) keep.push(l);
    else if (l.trim()) was.push(l.replace(/<!--.*?-->/g, "").trim());
  }
  const now = paragraphs(text);
  const titleAt = keep.findIndex((l) => /^\s*<!--\s*title:.*-->/.test(l));
  const oldTitle = titleAt >= 0 ? keep[titleAt].replace(/^\s*<!--\s*title:(.*?)-->.*$/, "$1").trim() : "";
  const t = title === undefined ? oldTitle : String(title).replace(/<!--|-->/g, "").replace(/\s+/g, " ").trim() || oldTitle;
  if (t !== oldTitle) {
    if (titleAt >= 0) keep[titleAt] = `<!-- title: ${t} -->`;
    else keep.unshift(`<!-- title: ${t} -->`);
  }
  const block = [lines[start], ...keep, "", ...now.flatMap((p) => [p, ""])];
  const out = [...lines.slice(0, start), ...block, ...lines.slice(end)].join("\n");
  return { text: out.endsWith("\n") ? out : out + "\n", changed: t !== oldTitle || now.join("\n") !== was.filter(Boolean).join("\n") };
}

/** Save a scene the user edited, then rebuild the timeline so that the film follows the script. */
export function saveScene(id, b) {
  const dir = projectDir(id);
  free(id);
  if (!/^S\d+[a-z]?$/.test(String(b.scene || ""))) throw err("ogiltig scen");
  const film = JSON.parse(readFileSync(path.join(dir, "film.json"), "utf8"));
  const file = path.join(dir, film.script || "script/script.md");
  if (!existsSync(file)) throw err("filmen har inget manus än", 404);
  const res = editScript(readFileSync(file, "utf8"), b.scene, { title: b.title, text: b.text });
  if (!res.changed) return { changed: false, job: null };
  writeFileSync(file, res.text);
  logLine(id, `manuset ändrat för hand i appen: ${b.scene}`);
  return { changed: true, job: runAction(id, "build") };
}

/** Save a picture's description (the film's own shots only: film-Sxx). A picture taken from the
 * document keeps its place: it has no description to change. */
export function saveShot(id, b) {
  const dir = projectDir(id);
  free(id);
  const sid = String(b.shot || "");
  if (!/^film-S\d+[a-z]?$/.test(sid)) throw err("ogiltig bild");
  const prompt = String(b.prompt ?? "").replace(/\s+/g, " ").trim();
  if (!prompt) throw err("Beskrivningen är tom. Skriv vad bilden ska visa.");
  if (prompt.length > 4000) throw err("Beskrivningen är för lång (högst 4 000 tecken).");
  const f = path.join(dir, "art/shots.json");
  const shots = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : [];
  let shot = shots.find((x) => x.id === sid);
  if (shot?.source) throw err("Scenen har en bild ur dokumentet. Välj Ny bild från Gemini först om du vill beskriva en ny.");
  if (shot?.prompt === prompt) return { changed: false };
  if (shot) shot.prompt = prompt;
  else shots.push((shot = { id: sid, prompt }));
  writeFileSync(f, JSON.stringify(shots, null, 2) + "\n");
  logLine(id, `bildbeskrivning ändrad för hand i appen: ${sid}`);
  return { changed: true };
}
