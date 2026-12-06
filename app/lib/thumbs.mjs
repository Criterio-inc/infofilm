// Small pictures for lists and galleries. A film's illustration is 2400 pixels wide and a few hundred
// kilobytes: decoded, a page of them costs the browser hundreds of megabytes. A thumbnail is made once
// with ffmpeg, kept in ~/.infofilm/cache/thumbs and served from there.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { HOME_DIR, toolEnv } from "./config.mjs";

const DIR = path.join(HOME_DIR, "cache", "thumbs");
export const WIDTHS = [240, 480, 960];
const making = new Map(); // cache file → promise, so one picture is made once
let active = 0;
const queue = [];

// at most two ffmpeg at a time: a first visit to the film list must not take the whole machine
const slot = () =>
  new Promise((resolve) => {
    const go = () => ((active += 1), resolve());
    active < 2 ? go() : queue.push(go);
  });
const release = () => {
  active -= 1;
  queue.shift()?.();
};

/** The cached thumbnail of a picture, `w` pixels wide; made first when it does not exist or the picture changed. */
export async function thumb(file, w) {
  const width = WIDTHS.includes(Number(w)) ? Number(w) : 480;
  const st = statSync(file);
  const key = createHash("sha1").update(`${file}|${Math.round(st.mtimeMs)}|${st.size}|${width}`).digest("hex");
  const out = path.join(DIR, `${key}.jpg`);
  if (existsSync(out)) return out;
  if (!making.has(out)) {
    making.set(
      out,
      (async () => {
        await slot();
        try {
          mkdirSync(DIR, { recursive: true });
          const tmp = `${out}.${process.pid}.tmp.jpg`;
          const code = await new Promise((resolve) => {
            // never wider than the picture itself
            const child = spawn("ffmpeg", ["-v", "error", "-y", "-i", file, "-vf", `scale='min(${width},iw)':-2`, "-frames:v", "1", "-q:v", "5", tmp], { env: toolEnv(), stdio: "ignore" });
            child.on("error", () => resolve(127));
            child.on("close", (c) => resolve(c ?? 1));
          });
          if (code !== 0 || !existsSync(tmp)) {
            rmSync(tmp, { force: true });
            throw Object.assign(new Error("kunde inte göra en miniatyr"), { status: 500 });
          }
          renameSync(tmp, out);
          return out;
        } finally {
          release();
          making.delete(out);
        }
      })(),
    );
  }
  return making.get(out);
}

/** Thumbnails nobody has asked for in two months are removed (run once when the app starts). */
export function pruneThumbs(days = 60) {
  if (!existsSync(DIR)) return 0;
  const limit = Date.now() - days * 864e5;
  let n = 0;
  for (const f of readdirSync(DIR)) {
    const p = path.join(DIR, f);
    try {
      if (statSync(p).atimeMs < limit && statSync(p).mtimeMs < limit) (rmSync(p, { force: true }), (n += 1));
    } catch {
      /* gone already */
    }
  }
  return n;
}

export function thumbsSize() {
  if (!existsSync(DIR)) return 0;
  return readdirSync(DIR).reduce((n, f) => n + statSync(path.join(DIR, f)).size, 0);
}
