// Infofilm, the page: projects, a new-film guide, one page per film, settings.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const app = $("#app");
let state = null; // /api/state
let stream = null; // the open job stream
let refreshTimer = null;

async function api(path, opts = {}) {
  const res = await fetch(`/api/${path}`, {
    method: opts.body ? "POST" : "GET",
    headers: opts.body ? { "Content-Type": "application/json", "X-Infofilm": "1" } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `fel ${res.status}`);
  return data;
}

/** An in-page dialog (instead of confirm/prompt, which a native app window may not show).
 * Resolves to true/false, or to the typed text (null on cancel) when `input` is given. */
function ask({ title, text = "", ok = "OK", input = null, pay = false }) {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.className = "ask";
    d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>${text ? `<p class="muted">${esc(text)}</p>` : ""}${input != null ? `<input type="text" name="v" value="${esc(input)}">` : ""}
      <div class="row" style="flex-direction:row-reverse;justify-content:flex-start;margin-top:14px"><button value="yes" type="submit" class="${pay ? "pay" : "primary"}">${esc(ok)}</button><button value="no" type="submit">Avbryt</button></div></form>`;
    document.body.appendChild(d);
    d.addEventListener("close", () => {
      const yes = d.returnValue === "yes";
      resolve(input != null ? (yes ? d.querySelector("input").value.trim() || null : null) : yes);
      d.remove();
    });
    d.showModal();
    (d.querySelector("input") || d.querySelector("button[value=yes]")).focus();
  });
}

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove("show"), 3500);
}

const fileUrl = (id, rel, v) => `/files/${encodeURIComponent(id)}/${rel.split("/").map(encodeURIComponent).join("/")}${v ? `?v=${Math.round(v)}` : ""}`;
const swatch = (p = {}) => `<span class="swatch">${[p.band, p.primary, p.accent, p.surface ?? p.surfaceLight, p.backdrop].filter(Boolean).map((c) => `<i style="background:${esc(c)}"></i>`).join("")}</span>`;
/** Just enough Markdown for Claude's answers: paragraphs, lists, **bold**, `code`. */
const md = (t) =>
  esc(t)
    // a heading is a block of its own, also when the text runs on below it
    .replace(/^#{1,4} (.+)$/gm, "\n\n\u0001$1\n\n")
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) =>
      block.startsWith("\u0001")
        ? `<h4>${block.slice(1)}</h4>`
        : /^\s*[-*] /m.test(block)
          ? // a line before the list ("Alternativ:") stays a line of text, not a bullet
            block.split("\n").filter(Boolean).map((l) => (/^\s*[-*] /.test(l) ? `<li>${l.replace(/^\s*[-*] /, "")}</li>` : `<p>${l}</p>`)).join("").replace(/(<li>.*?<\/li>)+/g, (m) => `<ul>${m}</ul>`)
          : `<p>${block.replace(/\n/g, "<br>")}</p>`,
    )
    .join("");
// what "Utgå från ett dokument" takes (the server converts the office formats with LibreOffice)
const DOC_ACCEPT = ".pptx,.ppt,.key,.odp,.pdf,.docx,.doc,.odt,.rtf,.pages,.txt,.md";
const sizeText = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} kB` : `${(n / 1e6).toFixed(1).replace(".", ",")} MB`);
// the pages a scene rests on, as small page pictures (a click makes one big)
const docRefs = (id, refs) =>
  refs?.length ? `<div class="docrefs">${refs.map((r) => (r.img ? `<figure data-zoom><img loading="lazy" src="${fileUrl(id, r.img)}" alt=""><figcaption>${esc(r.label)}</figcaption></figure>` : `<span class="small muted">${esc(r.label)}</span>`)).join("")}</div>` : "";
document.addEventListener("click", (e) => e.target.closest?.("[data-zoom]")?.classList.toggle("zoomed"));
const pageWord = (x) => (x.pages?.length ? `${/\.(pptx?|odp|key)$/i.test(x.doc) ? "bild" : "sida"} ${x.pages.join(", ")}` : "i dokumentet");
const modeName = (m) => (m === "klipp" ? "Klipp" : "Film");
// a film's mood: how it feels within the sender's frame (value, label, what it means)
const MOODS = [
  ["saklig", "Saklig", "lugn och tydlig, fakta i centrum"],
  ["varm", "Varm", "nära, mänsklig och hoppfull"],
  ["inspirerande", "Inspirerande", "framåt, energi och möjligheter"],
  ["lekfull", "Lekfull", "humor, lätthet och överraskning"],
  ["allvarlig", "Allvarlig", "stillsam och respektfull"],
];
const moodLabel = (m) => MOODS.find(([v]) => v === m)?.[1] || m;
const STEP_NAMES = { script: "Manus", voice: "Röst", images: "Bilder", review: "Titta igenom", deliver: "Leverera" };
const ago = (t) => {
  const s = (Date.now() - t) / 1000;
  if (s < 90) return "nyss";
  if (s < 3600) return `${Math.round(s / 60)} min sedan`;
  if (s < 86400) return `${Math.round(s / 3600)} h sedan`;
  return new Date(t).toLocaleDateString("sv-SE");
};

// a point in time as the user says it: "klockan 16:06", with the date when it was not today
const when = (t) => {
  const d = new Date(t);
  const time = d.toLocaleTimeString("sv-SE", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? `klockan ${time}` : `${d.toLocaleDateString("sv-SE")} klockan ${time}`;
};

// ── router ──
async function route() {
  closeStream();
  clearInterval(refreshTimer);
  const h = location.hash.slice(1) || "/";
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("on", a.getAttribute("href") === `#${h}` || (a.dataset.nav === "profiler" && /^\/(profil|kund)/.test(h)) || (a.dataset.nav === "new" && h.startsWith("/new"))));
  try {
    state = await api("state");
    if (h === "/") return await projectsPage();
    if (h === "/new" || h.startsWith("/new?")) return newPage(new URLSearchParams(h.split("?")[1] || "").get("profile"));
    if (h === "/settings") return settingsPage();
    if (h === "/profiler" || h === "/kunder") return await customersPage();
    const k = h.match(/^\/(?:profil|kund)\/([^/]+)$/);
    if (k) return await customerPage(decodeURIComponent(k[1]));
    const m = h.match(/^\/p\/([^/]+)$/);
    if (m) return await projectPage(decodeURIComponent(m[1]));
    app.innerHTML = `<p class="pad">Sidan finns inte. <a href="#/">Till filmerna</a></p>`;
  } catch (e) {
    app.innerHTML = `<div class="panel"><h2>Något gick fel</h2><p class="bad">${esc(e.message)}</p><p><a href="#/">Till filmerna</a></p></div>`;
  }
}
window.addEventListener("hashchange", route);

// ── projects ──
function checksBanner() {
  const missing = state.checks.filter((c) => !c.ok);
  if (!missing.length) return "";
  return `<div class="panel banner small"><b>${missing.length} sak${missing.length > 1 ? "er" : ""} saknas</b> för att allt ska fungera: ${missing.map((c) => esc(c.label)).join(", ")}. <a href="#/settings">Se Inställningar</a></div>`;
}

// how far a running job has come, in words: "43 %, ungefär 9 min kvar"
const etaText = (sec) => (sec == null ? "" : sec < 50 ? "under en minut kvar" : sec < 3600 ? `ungefär ${Math.round(sec / 60)} min kvar` : `ungefär ${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min kvar`);
const pct = (pr) => (pr?.total ? Math.min(100, Math.round((100 * pr.done) / pr.total)) : null);
const progressText = (pr) => (pr ? [pr.label, pct(pr) != null && pr.done < pr.total ? `${pct(pr)} %` : "", pr.done < pr.total ? etaText(pr.eta) : ""].filter(Boolean).join(" · ") : "");

async function projectsPage() {
  const all = await api("projects");
  const pref = JSON.parse(localStorage.getItem("infofilm.list") || "{}");
  const sort = ["changed", "profile", "title"].includes(pref.sort) ? pref.sort : "changed";
  const names = [...new Map(all.map((p) => [p.profile, p.profileName])).entries()].sort((a, b) => a[1].localeCompare(b[1], "sv"));
  const only = names.some(([id]) => id === pref.only) ? pref.only : "";
  const list = all.filter((p) => !only || p.profile === only).sort((a, b) =>
    sort === "title" ? a.title.localeCompare(b.title, "sv") : sort === "profile" ? a.profileName.localeCompare(b.profileName, "sv") || b.modified - a.modified : b.modified - a.modified);
  const steps = (p) => `<div class="steps" title="${p.steps.list.map((s) => s.label).join(" · ")}">${p.steps.list.map((s) => `<span class="${s.done ? "on" : ""}"></span>`).join("")}</div>`;
  const card = (p) => `
        <a class="panel card" href="#/p/${encodeURIComponent(p.id)}">
          <div class="thumb" style="${p.thumb ? `background-image:linear-gradient(transparent 50%,rgba(0,0,0,.55)),url('/thumb/f/${encodeURIComponent(p.id)}/${p.thumb.split("/").map(encodeURIComponent).join("/")}?w=480')` : `background:linear-gradient(135deg,${esc(p.palette.band || "#0b3d5c")},${esc(p.palette.accent || "#1e9bd7")})`}">${esc(p.title)}</div>
          <div class="body">
            <div class="small muted">${esc(p.profileName)} · ${modeName(p.mode)} · ${esc(p.formats.join(" + "))}</div>
            <div style="margin-top:6px">${p.running
              ? `<span class="badge run">${esc(p.running.title)}${pct(p.running.progress) != null ? ` ${pct(p.running.progress)} %` : " …"}</span>`
              : `<span class="badge ${p.stage.key === "done" ? "done" : "next"}">${p.stage.key === "done" ? "Klar" : `Nästa: ${esc(p.waiting || p.stage.label)}`}</span>`}</div>
            ${steps(p)}
            <div class="small muted" style="margin-top:6px">${p.scenes ? `${p.scenes} scener · ${p.seconds} s · ` : ""}ändrad ${ago(p.modified)}</div>
          </div>
        </a>`;
  // sorted by profile, the films stand under their profile's name
  const groups = sort === "profile" ? names.filter(([id]) => list.some((p) => p.profile === id)).map(([id, name]) => `<h2 style="margin:18px 0 10px">${esc(name)}</h2><div class="grid">${list.filter((p) => p.profile === id).map(card).join("")}</div>`).join("") : `<div class="grid">${list.map(card).join("")}</div>`;
  app.innerHTML = `
    <div class="stack">
      <div class="spread"><div><h1>Filmer</h1><p class="muted">${esc(state.config.filmsPath)}</p></div><a class="btn primary" href="#/new">+ Ny film</a></div>
      ${checksBanner()}
      ${all.length > 1 ? `<div class="row small listbar"><label>Visa</label><select id="fonly"><option value="">Alla profiler (${all.length})</option>${names.map(([id, name]) => `<option value="${esc(id)}" ${id === only ? "selected" : ""}>${esc(name)} (${all.filter((p) => p.profile === id).length})</option>`).join("")}</select>
        <label>Sortera efter</label><select id="fsort">${[["changed", "Senast ändrad"], ["profile", "Profil"], ["title", "Titel"]].map(([v, l]) => `<option value="${v}" ${v === sort ? "selected" : ""}>${l}</option>`).join("")}</select></div>` : ""}
      ${all.length ? groups
      : `<div class="panel" style="text-align:center;padding:48px"><h2>Inga filmer än</h2><p class="muted">Välj en profil, ett ämne och ett format, så tar Claude det därifrån.</p><a class="btn primary" href="#/new">+ Skapa din första film</a></div>`}
    </div>`;
  const save = (patch) => {
    localStorage.setItem("infofilm.list", JSON.stringify({ sort, only, ...patch }));
    projectsPage();
  };
  $("#fonly")?.addEventListener("change", (e) => save({ only: e.target.value }));
  $("#fsort")?.addEventListener("change", (e) => save({ sort: e.target.value }));
  clearInterval(refreshTimer);
  // while something runs the list follows it, but not while the user has a menu open
  if (all.some((p) => p.running)) refreshTimer = setInterval(() => ((location.hash.slice(1) === "/" || !location.hash) && !app.querySelector("select:focus") ? projectsPage() : null), 5000);
}

// ── new film: a guide in six steps, one choice at a time ──
const WSTEPS = ["Välj profil", "Välj typ", "Välj format", "Berätta om filmen", "Välj känsla", "Kontrollera och skapa"];
const WSHORT = ["Profil", "Typ", "Format", "Innehåll", "Känsla", "Skapa"];
function newPage(preselect) {
  const profiles = state.profiles.filter((p) => !p.template);
  const start = profiles.find((p) => p.id === preselect) || profiles.find((p) => p.id === "critero") || profiles[0];
  const pick = (list) => list.map((p) => `<label class="pick"><input type="radio" name="profile" value="${esc(p.id)}" ${p.id === start?.id ? "checked" : ""}>${profileCard(p, { tag: "div" })}</label>`).join("");
  const mine = profiles.filter(isMine);
  const house = profiles.filter((p) => !isMine(p));
  app.innerHTML = `
    <form class="wizard" id="newf" novalidate>
      <div class="whead">
        <h1>Ny film</h1>
        <ol class="wbar">${WSHORT.map((t, i) => `<li><button type="button" data-goto="${i}"><span class="n">${i + 1}</span>${t}</button></li>`).join("")}</ol>
      </div>

      <section class="wstep" data-w="0">
        <h2 class="big">1 · Välj profil</h2>
        <p class="muted">Profilen bestämmer hur filmen ser ut och låter: färger, typsnitt, logga, bildstil och berättarröst. Bilderna visar hur en film i profilen ser ut.</p>
        ${mine.length ? `<h3>Mina profiler</h3><div class="grid pgrid">${pick(mine)}</div>` : ""}
        ${house.length ? `<h3>Husstilar</h3><div class="grid pgrid">${pick(house)}</div>` : ""}
        <p class="small muted" style="margin-top:14px">Saknas profilen du vill ha? <a href="#/profiler">Skapa en ny under Profiler</a> och kom tillbaka hit.</p>
      </section>

      <section class="wstep panel" data-w="1" hidden>
        <h2 class="big">2 · Välj typ</h2>
        <p class="muted">Ett kort klipp med ett enda budskap, eller en längre film i flera delar.</p>
        <div class="choice bigchoice">
          <label><input type="radio" name="mode" value="klipp" checked><span><b>Klipp</b><span class="small muted">30 till 90 sekunder. Ett budskap: en krok, en till tre scener och ett slutkort med logga. Passar sociala medier och intranät.</span></span></label>
          <label><input type="radio" name="mode" value="film"><span><b>Film</b><span class="small muted">2 till 15 minuter i delar. Passar utbildning, föredrag och längre förklaringar.</span></span></label>
        </div>
        <label>Hur lång?</label>
        <div class="choice chips4" id="len"></div>
      </section>

      <section class="wstep panel" data-w="2" hidden>
        <h2 class="big">3 · Välj format</h2>
        <p class="muted">Välj ett eller flera. Filmen görs i varje format du väljer, och det första blir huvudformatet. Fler format tar längre tid att göra färdiga.</p>
        <div class="choice bigchoice">
          <label><input type="checkbox" name="formats" value="16:9"><span><i class="fshape" style="aspect-ratio:16/9"></i><b>16:9 liggande</b><span class="small muted">Webb, YouTube, presentationer</span></span></label>
          <label><input type="checkbox" name="formats" value="1:1"><span><i class="fshape" style="aspect-ratio:1/1"></i><b>1:1 kvadrat</b><span class="small muted">LinkedIn, Facebook</span></span></label>
          <label><input type="checkbox" name="formats" value="9:16"><span><i class="fshape" style="aspect-ratio:9/16"></i><b>9:16 stående</b><span class="small muted">Reels, Stories</span></span></label>
        </div>
      </section>

      <section class="wstep panel" data-w="3" hidden>
        <h2 class="big">4 · Berätta om filmen</h2>
        <p class="muted">Det här blir briefen som Claude skriver manuset efter. Titel och ämne räcker, resten gör filmen träffsäkrare.</p>
        <label>Titel</label><input type="text" name="title" placeholder="Budgeten på en minut">
        <label>Ämne <span class="hint">– vad filmen handlar om</span></label><textarea name="topic" placeholder="Hur kommunens budget fördelas och vad som ändras 2027"></textarea>
        <div class="two">
          <div><label>Målgrupp <span class="hint">– vem ska se den?</span></label><input type="text" name="audience" placeholder="Medborgare, chefer, medarbetare …"></div>
          <div><label>Kanal <span class="hint">– var ska den visas?</span></label><select name="channel"><option>LinkedIn</option><option>Webbplats</option><option>Intranät</option><option>Möte / presentation</option><option>YouTube</option><option>Annat</option></select></div>
        </div>
        <label>Syfte <span class="hint">– det tittaren ska ta med sig</span></label><input type="text" name="purpose">
        <label>Underlag <span class="hint">– valfritt: länkar, siffror, källor, vad som måste med eller inte får sägas</span></label><textarea name="notes" rows="2"></textarea>
        <label>Utgå från ett dokument <span class="hint">– valfritt: en presentation, en PDF eller ett Word-dokument som Claude läser och gör filmen av</span></label>
        <input type="file" id="newdocs" multiple accept="${DOC_ACCEPT}">
        <div class="small muted" id="docinfo" style="margin-top:4px">Claude läser varje sida och talaranteckningarna, och föreslår vad filmen ska säga innan manuset skrivs. Keynote och Pages: spara som PDF eller PowerPoint först.</div>
      </section>

      <section class="wstep panel" data-w="4" hidden>
        <h2 class="big">5 · Välj känsla</h2>
        <p class="muted">Profilens utseende och tonalitet ligger fast. Stämningen styr tempo, bilder, musik och tilltal i just den här filmen.</p>
        <div class="choice moods">${MOODS.map(([v, l, d], i) => `<label><input type="radio" name="mood" value="${v}" ${i === 0 ? "checked" : ""}><span><b>${l}</b><span class="small muted">${d}</span></span></label>`).join("")}</div>
        <input type="text" name="moodOwn" placeholder="Eller med egna ord, till exempel ”somrig och lite nostalgisk”" style="margin-top:8px">
        <label>Bakgrundsmusik <span class="hint">– en lugn slinga lågt under rösten, eller ingen</span></label><select name="music" id="musicsel"></select>
        <div class="small muted" id="musicinfo" style="margin-top:4px"></div>
      </section>

      <section class="wstep panel" data-w="5" hidden>
        <h2 class="big">6 · Kontrollera och skapa</h2>
        <p class="muted">Stämmer det här? Manus, stämning och musik går att ändra i filmen efteråt.</p>
        <table class="wsum" id="wsum"></table>
        <details style="margin-top:14px"><summary>Fler val</summary>
          <div class="two">
            <div><label>Slutkortets rad <span class="hint">– texten på sista bilden</span></label><input type="text" name="endLine" id="endline"></div>
            <div><label>Kicker <span class="hint">– valfritt, liten text i titelbandet</span></label><input type="text" name="kicker"></div>
            <div><label>Godkänner filmen <span class="hint">– valfritt</span></label><input type="text" name="approver"></div>
          </div>
          <label>Designsystem <span class="hint">– valfritt: länkar eller mappar för just den här filmen, utöver profilens (en per rad). Claude läser dem före manus, bildprompter och scener.</span></label><textarea name="designSystems" rows="2" placeholder="https://claude.ai/…"></textarea>
        </details>
        <label class="row" style="font-weight:400;margin-top:14px"><input type="checkbox" name="startClaude" checked> <span id="startlbl">Låt Claude börja direkt med research och manus (kostar inget extra utöver ditt Claude-abonnemang)</span></label>
        <div id="newlog" style="margin-top:10px"></div>
      </section>

      <div class="wfoot">
        <button type="button" id="wback">← Tillbaka</button>
        <span class="muted small" id="newstatus"></span>
        <button type="button" class="primary" id="wnext"></button>
        <button type="submit" class="primary" id="wcreate" hidden>Skapa filmen</button>
      </div>
    </form>`;
  const f = $("#newf");
  let step = preselect && start?.id === preselect ? 1 : 0;
  let reached = step;
  let formatsTouched = false;
  const lengths = () => {
    const klipp = val("mode") === "klipp";
    $("#len").innerHTML = (klipp ? ["30 sekunder", "45 sekunder", "60 sekunder", "90 sekunder"] : ["3 minuter", "5 minuter", "8 minuter", "12 minuter"]).map((x, i) => `<label><input type="radio" name="length" value="${x}" ${i === 2 - (klipp ? 0 : 1) ? "checked" : ""}><span><b>${x}</b></span></label>`).join("");
  };
  const val = (n) => String(new FormData(f).get(n) || "");
  const chosen = () => state.profiles.find((x) => x.id === val("profile"));
  const prof = () => {
    const p = chosen();
    const loops = p?.loops || [];
    $("#musicsel").innerHTML = [["none", "Ingen bakgrundsmusik"], ...loops.map((m) => [m.key, `Slingan ${m.label}`])].map(([v, l]) => `<option value="${esc(v)}" ${v === (p?.loop || "none") ? "selected" : ""}>${esc(l)}</option>`).join("");
    $("#musicinfo").textContent = loops.length ? "" : `${p?.name || "Profilen"} har inga musikslingor än. Du kan lägga till musik senare, i filmen eller under Profiler.`;
    // the profile's end-card line and formats as a start; the film may differ
    if (!$("#endline").dataset.touched) $("#endline").value = p?.endLine || "";
    if (!formatsTouched) f.querySelectorAll("input[name=formats]").forEach((c) => (c.checked = (p?.formats || ["16:9", "1:1"]).includes(c.value)));
  };
  $("#endline").addEventListener("input", () => ($("#endline").dataset.touched = "1"));
  // what stops the step from being left, or "" when it is filled in
  const lacks = (i) => {
    if (i === 0 && !chosen()) return "Välj en profil";
    if (i === 2 && !new FormData(f).getAll("formats").length) return "Välj minst ett format";
    if (i === 3 && !val("title").trim()) return "Ge filmen en titel";
    if (i === 3 && !val("topic").trim() && !$("#newdocs").files.length) return "Skriv vad filmen handlar om, eller välj ett dokument";
    return "";
  };
  const summaryRows = () => {
    const fd = new FormData(f);
    const p = chosen();
    const d = [...$("#newdocs").files];
    const mood = String(fd.get("moodOwn") || "").trim() || moodLabel(fd.get("mood"));
    const rows = [
      [0, "Profil", `${swatch(p?.palette)} ${esc(p?.name || "")}`],
      [1, "Typ och längd", `${modeName(fd.get("mode"))}, ${esc(fd.get("length") || "")}`],
      [2, "Format", esc(list(fd.getAll("formats")))],
      [3, "Titel", esc(fd.get("title"))],
      [3, "Ämne", esc(fd.get("topic")) || `<span class="muted">Claude föreslår ämnet ur dokumentet</span>`],
      [3, "Målgrupp", esc(fd.get("audience")) || `<span class="muted">inte angiven</span>`],
      [3, "Syfte", esc(fd.get("purpose")) || `<span class="muted">inte angivet</span>`],
      [3, "Kanal", esc(fd.get("channel"))],
      ...(d.length ? [[3, "Dokument", esc(list(d.map((x) => x.name)))]] : []),
      [4, "Stämning", esc(mood)],
      [4, "Bakgrundsmusik", esc($("#musicsel").selectedOptions[0]?.textContent || "Ingen bakgrundsmusik")],
    ];
    $("#wsum").innerHTML = rows.map(([i, k, v]) => `<tr><th>${k}</th><td>${v}</td><td><button type="button" class="link small" data-goto="${i}">Ändra</button></td></tr>`).join("");
    $("#wsum").querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => go(Number(b.dataset.goto))));
  };
  const go = (i) => {
    // forward only past steps that are filled in
    for (let k = step; k < i; k++) {
      const why = lacks(k);
      if (why) {
        toast(why);
        i = k;
        break;
      }
    }
    step = i;
    reached = Math.max(reached, step);
    f.querySelectorAll(".wstep").forEach((s) => (s.hidden = Number(s.dataset.w) !== step));
    f.querySelectorAll(".wbar button").forEach((b, k) => {
      b.classList.toggle("on", k === step);
      b.classList.toggle("done", k < step || (k <= reached && k !== step));
      b.disabled = k > reached + 1;
    });
    $("#wback").hidden = step === 0;
    $("#wnext").hidden = step === WSTEPS.length - 1;
    $("#wcreate").hidden = step !== WSTEPS.length - 1;
    if (step < WSTEPS.length - 1) $("#wnext").textContent = `Nästa: ${WSTEPS[step + 1]} →`;
    if (step === 0) $("#newstatus").textContent = chosen() ? `Vald profil: ${chosen().name}` : "";
    else $("#newstatus").textContent = "";
    if (step === WSTEPS.length - 1) summaryRows();
    window.scrollTo({ top: 0 });
  };
  f.querySelectorAll(".wbar [data-goto]").forEach((b) => b.addEventListener("click", () => go(Number(b.dataset.goto))));
  $("#wnext").addEventListener("click", () => go(step + 1));
  $("#wback").addEventListener("click", () => go(step - 1));
  const docs = () => [...$("#newdocs").files];
  $("#newdocs").addEventListener("change", () => {
    const d = docs();
    // with a document the topic can come from it, and Claude starts by reading it
    f.elements.topic.placeholder = d.length ? "Valfritt: Claude föreslår ämnet ur dokumentet" : "Hur kommunens budget fördelas och vad som ändras 2027";
    $("#startlbl").textContent = d.length ? "Låt Claude läsa dokumentet direkt och föreslå filmens budskap (kostar inget extra utöver ditt Claude-abonnemang)" : "Låt Claude börja direkt med research och manus (kostar inget extra utöver ditt Claude-abonnemang)";
    $("#docinfo").innerHTML = d.length
      ? `${d.map((x) => `${esc(x.name)} <span class="muted">${sizeText(x.size)}</span>`).join(" · ")}<br>Innehållet skickas till Claude. Filerna ligger kvar i filmens mapp och hamnar aldrig på GitHub.${d.some((x) => /\.(key|pages)$/i.test(x.name)) ? ` <span class="warn">Keynote och Pages går inte alltid att läsa: spara som PDF eller PowerPoint om det strular.</span>` : ""}`
      : "Claude läser varje sida och talaranteckningarna, och föreslår vad filmen ska säga innan manuset skrivs. Keynote och Pages: spara som PDF eller PowerPoint först.";
  });
  f.addEventListener("change", (e) => {
    if (e.target.name === "mode") lengths();
    if (e.target.name === "formats") formatsTouched = true;
    if (e.target.name === "profile") {
      prof();
      $("#newstatus").textContent = `Vald profil: ${chosen()?.name || ""}`;
    }
  });
  lengths();
  prof();
  go(step);
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    // Enter in a text field means "next" until the last step
    if (step < WSTEPS.length - 1) return go(step + 1);
    for (let k = 0; k < WSTEPS.length - 1; k++) if (lacks(k)) return go(k), toast(lacks(k));
    const fd = new FormData(f);
    const b = Object.fromEntries(fd.entries());
    b.formats = fd.getAll("formats");
    b.slug = b.title;
    b.startClaude = fd.has("startClaude");
    if (!b.formats.length) return toast("Välj minst ett format");
    const d = docs();
    if (d.some((x) => x.size > 60e6)) return toast("Ett dokument är för stort (högst 60 MB per fil)");
    // a film from a document: the files go in once the project exists, then Claude reads them (not research)
    const readDoc = d.length > 0 && b.startClaude;
    if (d.length) {
      b.startClaude = false;
      if (!String(b.topic || "").trim()) b.topic = `Det som dokumentet ${list(d.map((x) => x.name))} handlar om`;
    }
    f.querySelector("button[type=submit]").disabled = true;
    $("#wback").disabled = true;
    try {
      const { id, job } = await api("projects", { body: b });
      $("#newstatus").textContent = "Skapar filmen …";
      watchJob(job.id, $("#newlog"), async (status) => {
        if (status === "done" && d.length) {
          const pid = encodeURIComponent(id);
          try {
            for (const x of d) {
              $("#newstatus").textContent = `Laddar upp ${x.name} …`;
              await api(`projects/${pid}/documents`, { body: { name: x.name, data: await fileToBase64(x) } });
            }
            if (readDoc) await api(`projects/${pid}/documents-read`, { body: {} });
          } catch (err) {
            toast(`${err.message}. Lägg till dokumentet i steget Manus.`);
          }
          location.hash = `#/p/${pid}`;
        } else if (status === "done") location.hash = `#/p/${encodeURIComponent(id)}`;
        else {
          $("#newstatus").innerHTML = `Det gick inte, se loggen. Projektet finns ändå: <a href="#/p/${encodeURIComponent(id)}">öppna det</a> och be Claude titta på felet, eller välj en annan titel.`;
          f.querySelector("button[type=submit]").disabled = false;
          $("#wback").disabled = false;
        }
      });
    } catch (err) {
      toast(err.message);
      f.querySelector("button[type=submit]").disabled = false;
      $("#wback").disabled = false;
    }
  });
}

// ── one film: five guided steps, one thing at a time ──
const viewStep = {}; // the step the user looks at, per film (else the next one to do)
const editing = {}; // the scene the user is editing by hand, per film: { scene, title, text }
const shotDraft = {}; // picture descriptions typed but not saved yet, per film: { "film-S01": text }
const STEP_INTRO = {
  script: "Claude tar fram fakta ur källor och skriver manuset utifrån briefen. Du läser och godkänner.",
  voice: "Berättaren läser manuset scen för scen. Du lyssnar innan du går vidare.",
  images: "En illustration per scen i profilens bildstil. Siffror och rubriker ritas ovanpå i filmen, aldrig i bilden.",
  review: "Titta på hela filmen i en snabbversion innan de färdiga filmerna görs.",
  deliver: "De färdiga filmerna i alla format, med jämn ljudnivå och undertexter.",
};
const CHIPS = {
  script: ["Gör manuset kortare", "Enklare språk", "Starkare inledning"],
  voice: ["Skriv siffror och förkortningar så att de läses rätt"],
  images: ["Varmare ljus i bilderna", "Mer lugn yta för diagrammen", "Översätt bildbeskrivningarna till svenska"],
  review: ["Större text", "Lugnare rörelser", "Granska alla scener och rätta det som ser fel ut"],
  deliver: [],
};
// a failed step in one sentence: what happened and what to do
const EXPLAIN = [
  [/invalid_api_key|Invalid API key/i, "Tjänsten godtog inte API-nyckeln. Kontrollera nyckeln under Inställningar."],
  [/output_format_not_allowed/, "ElevenLabs-kontot saknar ljudformatet som begärdes. Prova igen, appen väljer nu ett format som ditt konto har."],
  [/quota_exceeded|insufficient|not enough credits|status_code: 402|\b402\b/i, "Krediterna räcker inte. Fyll på hos tjänsten och prova igen."],
  [/ENOTFOUND|ECONNRESET|getaddrinfo|ConnectError|timed out|Network is unreachable/i, "Appen fick ingen kontakt med tjänsten. Kontrollera internetanslutningen och prova igen."],
  [/No space left/i, "Disken är full. Frigör plats och prova igen."],
  [/fix the cues first/, "Några scener pekar på ord som inte finns i manuset längre. Låt Claude rätta det."],
  [/error TS\d+/, "Scenernas kod har ett fel. Låt Claude rätta det."],
];
const explain = (text) => EXPLAIN.find(([re]) => re.test(text))?.[1] || "Det gick inte. Låt Claude titta på felet, eller öppna de tekniska detaljerna.";

// ── the narrator picker: the user's voices and the Swedish voice library, with previews ──
const SV = {
  gender: { male: "man", female: "kvinna", neutral: "neutral" },
  age: { young: "ung", middle_aged: "medelålders", old: "äldre" },
  use_case: { narrative_story: "berättande", informative_educational: "information", advertisement: "reklam", social_media: "sociala medier", conversational: "samtal", characters_animation: "karaktärer", entertainment_tv: "underhållning" },
};
function voicePicker(box, p, enc, reload, busy) {
  const list = box.querySelector("#vlist");
  const more = box.querySelector("#vmore");
  const filters = box.querySelector(".vfilters");
  let tab = "mine";
  let page = 0;
  const current = box.dataset.current;
  const done = p.scenes.filter((s) => s.narrated && String(s.text || "").trim());
  const meta = (v) => [SV.gender[v.gender], SV.age[v.age], SV.use_case[v.use_case] || ""].filter(Boolean).join(" · ");
  const rowHtml = (v) => `<div class="vrow ${v.voice_id === current ? "on" : ""}">
      <div class="vname"><b>${esc(v.name)}</b> <span class="muted">${esc(meta(v))}</span>${v.description ? `<div class="muted">${esc(v.description)}</div>` : ""}</div>
      ${v.preview_url ? `<audio controls preload="none" src="/api/voices/preview?url=${encodeURIComponent(v.preview_url)}"></audio>` : `<span class="muted">inget prov</span>`}
      ${v.voice_id === current ? `<span class="ok">vald</span>` : `<button type="button" data-vpick="${esc(v.voice_id)}" data-vname="${esc(v.name)}" ${v.public_owner_id ? `data-vowner="${esc(v.public_owner_id)}"` : ""} ${busy ? "disabled" : ""}>Välj</button>`}
    </div>`;
  const wire = () =>
    list.querySelectorAll("[data-vpick]").forEach((b) => b.addEventListener("click", async () => {
      // another voice reads differently: scenes already read are read again (and billed) on the next reading
      const chars = done.reduce((n, s) => n + s.text.length, 0);
      const lib = b.dataset.vowner ? "\n\nRösten läggs till bland dina röster hos ElevenLabs." : "";
      const redo = done.length && p.voice.id ? `\n\nDe ${done.length} inlästa scenerna läses in igen med den nya rösten när du trycker Läs in rösten, ungefär ${kr(chars)} tecken.` : "";
      if (!(await ask({ title: `Välj ${b.dataset.vname}?`, text: `Berättaren i den här filmen blir ${b.dataset.vname}.${redo}${lib}`, ok: "Välj rösten" }))) return;
      b.disabled = true;
      try {
        await api(`projects/${enc}/voice-choose`, { body: { voice_id: b.dataset.vpick, name: b.dataset.vname, ...(b.dataset.vowner ? { public_owner_id: b.dataset.vowner } : {}) } });
        toast(`${b.dataset.vname} är vald`);
        reload();
      } catch (e) {
        toast(e.message);
        b.disabled = false;
      }
    }));
  const load = async (append = false) => {
    if (!append) list.innerHTML = "Laddar röster …";
    try {
      let voices, hasMore = false;
      if (tab === "mine") {
        const r = await api("voices/mine");
        voices = r.voices;
      } else {
        const q = new URLSearchParams({ page: String(page) });
        filters.querySelectorAll("[data-vf]").forEach((el) => el.value && q.set(el.dataset.vf, el.value));
        const r = await api(`voices/library?${q}`);
        voices = r.voices;
        hasMore = r.has_more;
      }
      const html = voices.length ? voices.map(rowHtml).join("") : `<p class="muted">Inga röster matchar. Prova andra filter.</p>`;
      list.innerHTML = append ? list.innerHTML + html : html;
      more.hidden = !hasMore;
      wire();
    } catch (e) {
      list.innerHTML = `<p class="bad">${esc(e.message)}</p>`;
    }
  };
  box.querySelectorAll("[data-vtab]").forEach((b) => b.addEventListener("click", () => {
    box.querySelectorAll("[data-vtab]").forEach((x) => x.classList.toggle("on", x === b));
    tab = b.dataset.vtab;
    filters.hidden = tab !== "lib";
    page = 0;
    load();
  }));
  let typing;
  filters.querySelectorAll("[data-vf]").forEach((el) => el.addEventListener(el.tagName === "INPUT" ? "input" : "change", () => {
    clearTimeout(typing);
    typing = setTimeout(() => ((page = 0), load()), el.tagName === "INPUT" ? 400 : 0);
  }));
  more.addEventListener("click", () => ((page += 1), load(true)));
  // a picker inside a closed "Byt röst" loads when it is opened
  const det = box.closest("details");
  if (det && !det.open) det.addEventListener("toggle", () => det.open && !list.dataset.loaded && ((list.dataset.loaded = "1"), load()), { once: false });
  else load();
}

async function jobText(jobId) {
  const t = await (await fetch(`/api/jobs/${jobId}/stream`)).text();
  return t.split("\n\n").filter((x) => x.startsWith("data: ")).flatMap((x) => {
    const ev = JSON.parse(x.slice(6));
    return ev.type === "hello" ? ev.lines.map((l) => l.line) : [];
  }).join("\n");
}

const stepOf = (title) =>
  /^Uppdatera filmen/.test(title) ? null : /^Röst/.test(title) ? "voice" : /^Bilder|bildprompter/i.test(title) ? "images" : /Snabbversion|Snabbförhandsvisning|Stillbilder|bygg scenerna|granska|Musikprompt|^Musik|^Textning|^Levande kort/i.test(title) ? "review"
  : /^Rendera|^Färdiga filmer/.test(title) ? "deliver" : /research och manus|^Läs dokumentet/i.test(title) ? "script" : null;
const kr = (n) => new Intl.NumberFormat("sv-SE").format(n);
const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} och ${xs[xs.length - 1]}` : xs[0] || "");

async function projectPage(id) {
  const p = await api(`projects/${encodeURIComponent(id)}`);
  const enc = encodeURIComponent(id);
  const busy = Boolean(p.running);
  const cur = p.steps.current === "done" ? "deliver" : p.steps.current;
  const view = viewStep[id] || cur;
  const done = Object.fromEntries(p.steps.list.map((s) => [s.key, s.done]));
  // while Claude's proposal from the document waits for a yes, a wish changes the proposal, not a script
  const docPending = view === "script" && (p.documents?.files || []).length > 0 && (p.demo || !p.scenes.length) && p.documents.proposal && !p.documents.approved && !p.documents.unread;
  const order = p.steps.list.map((s) => s.key);
  const before = order.slice(0, order.indexOf(view)).filter((k) => !done[k]);
  const illus = p.scenes.filter((s) => s.name !== "end-card");
  // the film's own shots: one film-Sxx per illustrated scene (the template's demo shots never count)
  const shotOf = (s) => p.shotList.find((x) => x.id === `film-${s.id}`);
  const shotsReady = illus.length > 0 && illus.every(shotOf);
  const missingIds = illus.filter((s) => !s.img).map((s) => `film-${s.id}`);
  const missingImgs = missingIds.length;
  const unnarrated = p.scenes.filter((s) => !s.narrated && String(s.text || "").trim());
  const chars = unnarrated.reduce((n, s) => n + (s.text || "").length, 0);
  const previewStale = p.preview && p.preview.mtime < p.timelineMtime;
  // what shows the film as it is now: a quick version or a finished film made after the last change
  // (an older server sends no watch: then only a quick version that is not stale counts)
  const watch = p.watch !== undefined ? p.watch : p.preview && !previewStale ? { ...p.preview, kind: "preview" } : null;
  const last = p.jobs[0];
  // a failure shows on the step it belongs to (a question to Claude belongs to every step)
  const failed = !busy && last?.status === "failed" && [view, null].includes(stepOf(last.title)) ? last : null;
  const next = order[order.indexOf(view) + 1];
  const goNext = next ? `<button data-view="${next}">Gå vidare till ${esc(STEP_NAMES[next])} →</button>` : "";

  // the card for the step in view: a title, what it is, the facts, one main action
  const card = { title: "", text: STEP_INTRO[view], facts: [], main: "", more: "", body: "" };
  const pay = (action, label, what, ids) => `<button class="primary" data-pay="${action}" data-what="${esc(what)}" ${ids ? `data-ids="${esc(ids.join(","))}"` : ""} ${busy ? "disabled" : ""}>${esc(label)}</button>`;
  const run = (attrs, label, primary = true) => `<button ${primary ? 'class="primary"' : ""} ${attrs} ${busy ? "disabled" : ""}>${esc(label)}</button>`;

  if (view === "script") {
    // a film made from a document: Claude reads it and proposes the message before there is a script
    const doc = p.documents || { files: [] };
    const hasDoc = doc.files.length > 0;
    const noScript = p.demo || !p.scenes.length;
    const proposal = doc.proposal ? `<div class="answer proposal">${md(doc.proposal)}</div>` : "";
    if (noScript && hasDoc && (doc.unread || !doc.proposal)) {
      card.title = "Låt Claude läsa dokumentet";
      card.text = doc.proposal
        ? "Du har lagt till eller ändrat dokument efter Claudes förslag. Låt Claude läsa allt igen, så att förslaget täcker det."
        : "Claude läser varje sida och talaranteckningarna och föreslår vad filmen ska säga. Du läser förslaget innan manuset skrivs.";
      card.facts = [doc.files.length === 1 ? "Ett dokument" : `${doc.files.length} dokument`, "Tar några minuter", "Ingår i ditt Claude-abonnemang"];
      card.main = run("data-docread", "Läs dokumentet");
      card.body = proposal;
    } else if (noScript && hasDoc && !doc.approved) {
      card.title = "Läs Claudes förslag";
      card.text = `Claude har läst dokumentet (${doc.pages} sidor och bilder) och föreslår budskap och scener. Vill du ändra något, skriv det i rutan nedanför. När förslaget stämmer skriver Claude manuset.`;
      card.main = run("data-docok", "Förslaget stämmer, skriv manuset");
      card.body = proposal;
    } else if (noScript) {
      card.title = "Låt Claude skriva manuset";
      if (hasDoc) card.text = "Claude skriver manuset utifrån förslaget du godkände, med dokumentet som huvudkälla. Fakta som inte står i dokumentet räknas upp, så att du kan ta ställning till dem.";
      card.facts = ["Tar några minuter", "Ingår i ditt Claude-abonnemang"];
      card.main = run('data-preset="script"', "Skriv manuset");
    } else if (!done.script) {
      card.title = "Läs manuset";
      card.text = `${p.scenes.length} scener, ungefär ${p.seconds} sekunder. Läs texten som berättaren ska säga. Ändra själv med Ändra vid scenen, eller be Claude i rutan nedanför.`;
      card.main = run('data-approve="script"', "Manuset är klart");
    } else {
      card.title = "Manuset är godkänt";
      card.text = "Ändrar du manuset nu behöver du godkänna det igen, och scener som redan är inlästa läses in på nytt.";
      card.main = goNext;
    }
    if (p.scenes.length && !p.demo)
      card.body = `${hasDoc && doc.outside ? `<div class="outside"><b>Fakta som inte står i dokumentet</b><p class="small muted" style="margin:4px 0 0">Claude har lagt till det här från andra källor. ${done.script ? "Du godkände det med manuset." : "Godkänner du manuset godkänner du också det. Vill du ta bort något, skriv det i rutan nedanför."}</p><div class="answer">${md(doc.outside)}</div></div>` : ""}
        <div class="scenes">${p.scenes.map((s) => {
          const ed = !busy && editing[id]?.scene === s.id ? editing[id] : null;
          if (ed)
            return `<form class="scene sceneform" data-scene-form="${esc(s.id)}">
              <label>Rubrik på kortet</label><input type="text" name="title" value="${esc(ed.title)}" maxlength="80">
              <label>Det berättaren säger <span class="hint">– en tom rad mellan styckena</span></label><textarea name="text" rows="${Math.min(14, Math.max(4, Math.ceil(ed.text.length / 90) + 1))}">${esc(ed.text)}</textarea>
              ${s.narrated || done.script ? `<p class="small muted" style="margin:6px 0 0">${[done.script && "Du har godkänt manuset och behöver godkänna det igen efter en ändring.", s.narrated && "Scenen är inläst: en ändrad text läses in på nytt i steget Röst, och det kostar krediter."].filter(Boolean).join(" ")}</p>` : ""}
              <div class="row" style="margin-top:10px"><button class="primary">Spara</button><button type="button" data-scene-cancel>Avbryt</button></div>
            </form>`;
          return `<div class="scene"><div class="scene-h"><b>${esc(s.title || s.name)}</b><span class="row" style="gap:12px"><span class="muted small">${s.seconds} s</span><button class="link small" data-scene-edit="${esc(s.id)}" ${busy ? "disabled" : ""}>Ändra</button></span></div>${String(s.text || "").split(/\n+/).filter(Boolean).map((t) => `<p>${esc(t)}</p>`).join("") || `<p class="muted small">Ingen text: kortet visas utan röst.</p>`}${docRefs(id, doc.refs?.[s.id])}</div>`;
        }).join("")}</div>`;
    card.more = p.brief ? `<details><summary>Briefen</summary><div class="log-md">${esc(p.brief)}</div></details>` : "";
    card.more += `<details style="margin-top:8px"><summary>${hasDoc ? `Dokumentet (${doc.files.length === 1 ? "ett" : doc.files.length})` : "Utgå från ett dokument"}</summary>
      <p class="small muted">PowerPoint, PDF, Word eller text. Claude läser varje sida och talaranteckningarna. Innehållet skickas till Claude, och filerna ligger kvar i filmens mapp.</p>
      ${doc.files.map((x) => `<div class="spread small"><span>${esc(x.name)} <span class="muted">${sizeText(x.size)}</span></span><button class="link small" data-docrm="${esc(x.name)}" ${busy ? "disabled" : ""}>Ta bort</button></div>`).join("")}
      <div class="row" style="margin-top:8px"><label class="btn" style="margin:0">Lägg till dokument<input type="file" id="docup" multiple accept="${DOC_ACCEPT}" hidden ${busy ? "disabled" : ""}></label>
        ${hasDoc ? `${run("data-docread", "Läs dokumentet igen", false)}<button class="link small" data-reveal="dokument">Visa i Finder</button>` : ""}</div>
      ${doc.pictures?.length ? `<h3 style="margin:14px 0 4px">Bilder i dokumentet</h3>
        <p class="small muted" style="margin:0 0 8px">Diagram och siffror ritas om i profilens stil. Foton och illustrationer ur dokumentet får bara komma med i filmen om ni äger rätten till dem: kryssa i dem här, så kan du välja dem i steget Bilder.</p>
        <div class="thumbs docthumbs">${doc.pictures.map((x) => `<figure><img loading="lazy" src="${fileUrl(id, x.file)}" alt=""><figcaption>${esc(pageWord(x))} · ${x.width}×${x.height}${x.usedBy.length ? ` · i scen ${esc(x.usedBy.join(", "))}` : ""}<label class="row small" style="font-weight:400;margin:4px 0 0;gap:6px"><input type="checkbox" data-owned="${esc(x.file)}" ${x.owned ? "checked" : ""} ${busy ? "disabled" : ""}> Vi äger rätten</label></figcaption></figure>`).join("")}</div>` : ""}
      ${doc.approved && !noScript ? `<details style="margin-top:8px"><summary>Förslaget du godkände</summary>${proposal}</details>` : ""}
    </details>`;
  }

  if (view === "voice") {
    // the narrator: chosen here, from the user's voices or the Swedish voice library, or designed from takes
    const picker = `<div class="voicepicker" id="voicepicker" data-current="${esc(p.voice.id || "")}">
        <div class="row vtabs"><button type="button" class="on" data-vtab="mine">Dina röster</button><button type="button" data-vtab="lib">Svenska röster i biblioteket</button></div>
        <div class="row vfilters" hidden>
          <select data-vf="gender"><option value="">Alla röster</option><option value="female">Kvinnor</option><option value="male">Män</option></select>
          <select data-vf="age"><option value="">Alla åldrar</option><option value="young">Unga</option><option value="middle_aged">Medelålders</option><option value="old">Äldre</option></select>
          <select data-vf="use_case"><option value="">All användning</option><option value="narrative_story">Berättande</option><option value="informative_educational">Information och utbildning</option><option value="advertisement">Reklam</option><option value="social_media">Sociala medier</option><option value="conversational">Samtal</option><option value="characters_animation">Karaktärer</option></select>
          <input type="text" data-vf="search" placeholder="Sök på engelska, till exempel calm, deep eller warm" style="flex:1;min-width:160px">
        </div>
        <div id="vlist" class="vlist small muted">Laddar röster …</div>
        <div class="row" style="margin-top:8px"><button type="button" id="vmore" hidden>Visa fler</button></div>
      </div>`;
    if (!p.voice.id) {
      card.title = "Välj berättarröst";
      card.text = "Lyssna och välj bland dina röster, eller bland de svenska rösterna i ElevenLabs bibliotek. Att lyssna och välja kostar inget.";
      card.body = picker;
      card.more = `<details style="margin-top:8px" ${p.voice.previews.length ? "open" : ""}><summary>Eller gör egna röstprov utifrån en beskrivning</summary>
        <p class="small muted">${esc(p.voice.design.description || "")}</p>
        ${p.voice.previews.length ? `<div class="stack">${p.voice.previews.map((v) => `<div class="row"><span class="small" style="width:90px">Prov ${esc(v.take)}</span><audio controls preload="none" src="${fileUrl(id, v.src)}" style="flex:1;min-width:180px"></audio><button data-pick="${esc(v.generated_voice_id)}" ${busy ? "disabled" : ""}>Välj</button></div>`).join("")}</div>` : ""}
        <div class="row" style="margin-top:8px">${pay("voice-preview", p.voice.previews.length ? "Gör tre nya prov" : "Gör tre röstprov", "Tre röstprov (ElevenLabs, några hundra tecken)").replace('class="primary"', "")}</div></details>`;
    } else if (unnarrated.length) {
      card.title = "Läs in rösten";
      card.text = `${esc(p.voice.name || "Berättaren")} läser ${unnarrated.length === p.scenes.length ? "manuset" : unnarrated.length === 1 ? "den ändrade scenen" : `${unnarrated.length} ändrade scener`}, scen för scen. Efteråt lyssnar du.`;
      card.facts = [`Kostar ungefär ${kr(chars)} tecken<span data-credit="eleven"></span>`, "Tar ungefär en minut"];
      card.main = pay("narrate", "Läs in rösten", `Berättarröst, ungefär ${kr(chars)} tecken hos ElevenLabs`);
      card.more = `<details style="margin-top:8px"><summary>Byt röst</summary>${picker}</details>`;
    } else {
      card.title = done.voice && cur !== "voice" ? "Rösten är inläst" : "Lyssna på rösten";
      card.text = "Lyssna scen för scen. Låter något fel, skriv vad i rutan nedanför så skriver Claude om texten, och bara den scenen läses in igen.";
      card.body = `<div class="scenes">${p.scenes.filter((s) => s.audio).map((s) => `<div class="scene"><div class="scene-h"><b>${esc(s.title || s.name)}</b></div><audio controls preload="none" src="${fileUrl(id, s.audio)}"></audio><p class="small muted">${esc(s.text)}</p></div>`).join("")}</div>`;
      card.main = goNext;
      card.more = `<button class="link small" data-voice-profile>Spara ${esc(p.voice.name || "rösten")} som ${esc(p.profileName)}s standardröst</button>
        <details style="margin-top:8px"><summary>Byt röst (scenerna läses in igen)</summary>${picker}</details>`;
    }
    card.more += `<details style="margin-top:8px"><summary>Ändra röstbeskrivningen eller klistra in ett Voice ID</summary>
      <form id="voicef" class="stack" style="margin-top:8px">
        <div><label>Beskrivning av berättaren <span class="hint">– på engelska: kön, ålder, klang, tempo, dialekt</span></label><textarea name="description" rows="3">${esc(p.voice.design.description || "")}</textarea></div>
        <div><label>Provtext</label><textarea name="text" rows="2">${esc(p.voice.design.text || "")}</textarea></div>
        <div class="two"><div><label>Färdig röst från ElevenLabs: Voice ID</label><input type="text" name="voice_id" value="${esc(p.voice.id || "")}"></div><div><label>Namn</label><input type="text" name="name" value="${esc(p.voice.name || "")}"></div></div>
        <div class="row"><button ${busy ? "disabled" : ""}>Spara</button></div>
      </form></details>`;
  }

  // a picture's description, open for the user's own words (saved when the field is left)
  const shotBox = (s) => {
    const sh = shotOf(s);
    if (!sh || sh.source) return "";
    const sid = `film-${s.id}`;
    const val = shotDraft[id]?.[sid] ?? sh.prompt ?? "";
    return `<textarea data-shot="${esc(sid)}" rows="${Math.min(10, Math.max(3, Math.ceil(val.length / 95) + 1))}" ${busy ? "disabled" : ""}>${esc(val)}</textarea>`;
  };
  if (view === "images") {
    if (!shotsReady) {
      card.title = "Låt Claude beskriva bilderna";
      card.text = "Claude skriver en bildbeskrivning per scen i profilens bildstil. Du läser dem innan något kostar pengar.";
      card.facts = ["Tar någon minut", "Ingår i ditt Claude-abonnemang"];
      card.main = run('data-preset="shots"', "Beskriv bilderna");
      card.body = `<label style="margin-top:0">Eget underlag <span class="hint">– valfritt: det du vill att bilderna ska visa eller undvika</span></label><textarea id="shotwish" rows="3" placeholder="Till exempel: scen 2 ska visa en reception i ett kommunhus. Inga datorskärmar med text. Samma kvinna i alla bilder." ${busy ? "disabled" : ""}></textarea>`;
    } else if (missingImgs) {
      card.title = `Skapa ${missingImgs === 1 ? "bilden" : `${missingImgs} bilder`}`;
      card.text = "Läs beskrivningarna innan du skapar bilderna. Skriv om dem med egna ord direkt i rutorna, eller be Claude i rutan längst ned. Profilens bildstil läggs till av sig själv.";
      card.facts = [`Kostar ungefär ${(missingImgs * 0.14).toFixed(2).replace(".", ",")} dollar<span data-credit="openrouter"></span>`, "Tar en till två minuter"];
      card.body = `<div class="scenes">${illus.filter((s) => !s.img).map((s) => `<div class="scene"><div class="scene-h"><b>${esc(s.title || s.id)}</b><span class="muted small" data-shot-state="film-${esc(s.id)}"></span></div>${shotBox(s)}</div>`).join("")}</div>`;
      card.main = pay("images", card.title, `${missingImgs} illustrationer (Gemini via OpenRouter, ca 0,14 dollar styck)`, missingIds);
    } else {
      card.title = cur !== "images" ? "Bilderna är klara" : "Titta på bilderna";
      card.text = "En bild per scen. Gör om en bild som inte blev bra. Siffror och text ritas ovanpå i filmen, aldrig i bilden.";
      card.body = `<div class="thumbs big">${illus.map((s) => `<figure><img loading="lazy" src="${fileUrl(id, s.img)}" alt=""><figcaption class="spread"><span>${esc(s.title || s.id)}</span>${shotOf(s)?.source ? `<span class="small muted">ur dokumentet</span>` : `<button class="link small" data-redo="film-${esc(s.id)}" ${busy ? "disabled" : ""}>Gör om</button>`}</figcaption>${shotBox(s) ? `<details class="shotedit" ${shotDraft[id]?.[`film-${s.id}`] !== undefined ? "open" : ""}><summary class="small muted">Beskrivningen <span data-shot-state="film-${esc(s.id)}"></span></summary>${shotBox(s)}<p class="small muted" style="margin:4px 0 0">Ändra texten och tryck på Gör om, så ritas bilden efter din beskrivning.</p></details>` : ""}</figure>`).join("")}</div>`;
      card.main = goNext;
    }
  }

  if (view === "images" && illus.length && p.documents?.pictures?.length) {
    const own = p.documents.pictures.filter((x) => x.owned);
    card.more += own.length
      ? `<details style="margin-top:8px" ${illus.some((s) => shotOf(s)?.source) ? "open" : ""}><summary>Bilder ur dokumentet (${own.length})</summary>
        <p class="small muted">Välj en bild som ni äger rätten till i stället för en ny från Gemini. Den kostar inget.</p>
        <div class="stack">${illus.map((s) => {
          const src = shotOf(s)?.source || "";
          const cur = own.find((x) => x.file === src);
          return `<div class="row docpick">${cur ? `<img src="${fileUrl(id, cur.file)}" alt="">` : `<span class="docpick-empty"></span>`}<span style="flex:1;min-width:140px"><b>${esc(s.title || s.id)}</b></span>
            <select data-usepic="${esc(s.id)}" ${busy ? "disabled" : ""}><option value="">Ny bild från Gemini</option>${own.map((x) => `<option value="${esc(x.file)}" ${x.file === src ? "selected" : ""}>${esc(pageWord(x))}: ${esc(x.file.split("/").pop())}${x.width < 1200 ? " (liten)" : ""}</option>`).join("")}</select></div>`;
        }).join("")}</div></details>`
      : `<p class="small muted" style="margin-top:8px">Dokumentet har ${p.documents.pictures.length === 1 ? "en bild" : `${p.documents.pictures.length} bilder`}. Kryssa i under Manus → Dokumentet vilka ni äger rätten till, så kan du använda dem här i stället för nya bilder.</p>`;
  }

  if (view === "review") {
    if (!p.scenesBuilt) {
      card.title = "Låt Claude bygga scenerna";
      card.text = "Claude bygger scenerna: rubriker, diagram och siffror som dyker upp när berättaren säger dem. Sedan tittar du på en snabbversion.";
      card.facts = ["Tar 5 till 15 minuter", "Ingår i ditt Claude-abonnemang"];
      card.main = run('data-preset="scenes"', "Bygg scenerna");
    } else if (!watch) {
      card.title = p.preview ? "Filmen har ändrats" : "Gör en snabbversion";
      card.text = p.preview
        ? `Snabbversionen du har är gjord ${when(p.preview.mtime)}, före den senaste ändringen (${when(p.timelineMtime)}). Den visar alltså inte ändringen. Gör en ny och titta på den.`
        : "En snabbversion i halv upplösning av hela filmen, med röst och bilder, så att du kan titta på den här.";
      card.facts = ["Tar några minuter", "Kostar inget"];
      card.main = run('data-act="preview"', p.preview ? "Gör en ny snabbversion" : "Gör en snabbversion");
      card.heavy = true;
    } else if (!done.review) {
      card.title = "Titta på filmen";
      card.text = `${watch.kind === "film" ? "Du tittar på den färdiga filmen. Den" : "Snabbversionen"} är gjord ${when(watch.mtime)}, efter den senaste ändringen. Är något fel, skriv det i rutan nedanför. Claude ändrar, och du gör en ny snabbversion. Annars trycker du på Ser bra ut.`;
      card.main = run('data-approve="review"', "Ser bra ut");
    } else {
      card.title = "Filmen är godkänd";
      card.text = `Du godkände filmen ${when(p.approved?.review || watch.mtime)}. Ändrar du något efteråt gör du en ny snabbversion och godkänner igen.`;
      card.main = goNext;
    }
    const ms = p.music || { loops: [], bed: "" }; // an older server sends no music
    card.more = `<label class="small" style="display:flex;align-items:flex-start;font-weight:400;margin:0 0 12px;gap:10px"><input type="checkbox" style="width:auto;margin-top:3px;flex:none" data-captions ${p.film?.captions ? "checked" : ""} ${busy ? "disabled" : ""}> <span><b>Textning i bild</b>: det berättaren säger syns i filmen, för den som tittar utan ljud. Undertextfilen följer med ändå.</span></label>
<label class="small" style="display:flex;align-items:flex-start;font-weight:400;margin:0 0 12px;gap:10px"><input type="checkbox" style="width:auto;margin-top:3px;flex:none" data-livecards ${p.film?.liveCards ? "checked" : ""} ${busy ? "disabled" : ""}> <span><b>Levande kort</b>: bilden i korten fyller rutan och rör sig långsamt, med ljus och damm som i berättarscenerna. Plattorna och fakta ligger kvar.</span></label>
      <div class="row"><label style="margin:0">Bakgrundsmusik</label><select id="bedsel" style="width:auto" ${busy ? "disabled" : ""}>${[["", "Ingen"], ...ms.loops.map((m) => [m.key, /^bed-eget-/.test(m.key) ? m.label : `Slingan ${m.label}`])].map(([v, l]) => `<option value="${esc(v)}" ${v === ms.bed ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
      ${ms.loops.find((m) => m.key === ms.bed && m.src) ? `<audio controls preload="none" src="${fileUrl(id, ms.loops.find((m) => m.key === ms.bed && m.src).src)}" style="flex:1;min-width:200px"></audio>` : ""}
      <label class="btn" style="margin:0">Ladda upp eget ljud<input type="file" id="ownaudio" accept=".wav,.mp3,.m4a,.aif,.aiff,.flac" hidden ${busy ? "disabled" : ""}></label></div>
      <p class="small muted" style="margin:6px 0 0">${ms.loops.length ? "Ett eget ljud gäller bara den här filmen. Musiken ligger lågt under rösten och lite högre i pauserna." : `Profilen har inga slingor än: ladda upp ett eget ljud här, eller lägg till slingor under Profiler → ${esc(p.profileName)} → Musik.`}</p>`;
    // a prompt for Suno, written by Claude from everything the film is: the user makes the music there
    const sp = p.sunoPrompt;
    const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
    const copyField = (label, value, rows = 1) => `<div><div class="spread"><label style="margin:8px 0 4px">${label}</label><button type="button" class="link small" data-copy="${esc(value)}">Kopiera</button></div>${rows > 1 ? `<textarea readonly rows="${rows}">${esc(value)}</textarea>` : `<input type="text" readonly value="${esc(value)}">`}</div>`;
    card.more += `<div class="sunobox">
      <div class="spread"><b>Egen musik från Suno</b>${sp ? `<span class="small muted">skriven ${ago(sp.at)}</span>` : ""}</div>
      <p class="small muted" style="margin:4px 0 8px">Claude skriver en prompt till Suno utifrån manus, brief och profilens tonalitet. Du gör låten i Suno, laddar ner den du gillar och lägger in den med Ladda upp eget ljud ovan.</p>
      <div class="row"><input type="text" id="musicwish" placeholder="Önskemål, valfritt: till exempel lite jazzigt, sommarkänsla, mer stråkar" style="flex:1;min-width:220px" ${busy ? "disabled" : ""}><button data-musicprompt ${busy ? "disabled" : ""}>✦ ${sp ? "Skriv en ny prompt" : "Skriv en Suno-prompt"}</button></div>
      ${sp ? `${sp.why ? `<p class="small" style="margin:10px 0 0">${esc(sp.why)}</p>` : ""}
        ${copyField("Styles", sp.styles, 4)}
        ${copyField("Exclude styles <span class=\"hint\">– under More Options</span>", sp.exclude || "vocals, choir")}
        <div class="two">${copyField("Song Title", sp.title || p.title)}${copyField("Duration <span class=\"hint\">– More Options → Custom</span>", mmss(sp.lengthSeconds || p.seconds + 10))}</div>
        <ol class="small" style="margin:10px 0 0;padding-left:18px"><li>Öppna Suno, välj <b>Create → Advanced</b> och lämna <b>Lyrics</b> tom, då blir låten instrumental.</li><li>Klistra in <b>Styles</b>, <b>Song Title</b> och under <b>More Options</b> <b>Exclude styles</b> och <b>Duration</b>.</li><li>Tryck <b>Create</b>, lyssna och ladda ner tagningen du gillar (WAV eller MP3).</li><li>Tryck <b>Ladda upp eget ljud</b> ovan och välj filen. Gör sedan en ny snabbversion.</li></ol>
        <div class="row" style="margin-top:8px"><a class="btn" href="https://suno.com/create" target="_blank" rel="noopener">Öppna Suno ↗</a></div>` : ""}
    </div>`;
    const refScenes = p.scenes.filter((s) => p.documents?.refs?.[s.id]?.length);
    if (refScenes.length)
      card.more += `<details style="margin-top:8px"><summary>Sidorna i dokumentet som scenerna bygger på</summary><div class="scenes">${refScenes.map((s) => `<div class="scene"><div class="scene-h"><b>${esc(s.title || s.name)}</b></div>${docRefs(id, p.documents.refs[s.id])}</div>`).join("")}</div></details>`;
    // only a film that shows the last change plays on the page; an older quick version is folded away and marked
    if (watch) card.body = `<video id="previewvid" controls preload="metadata" src="${fileUrl(id, watch.path, watch.mtime)}"></video>`;
    else if (p.preview) card.body = `<details><summary class="small muted">Den gamla snabbversionen (gjord ${when(p.preview.mtime)}, visar inte den senaste ändringen)</summary><video controls preload="none" src="${fileUrl(id, p.preview.path, p.preview.mtime)}" style="margin-top:8px;opacity:.75"></video></details>`;
  }

  if (view === "deliver") {
    // only films made after the last change count; older ones stay, marked, below
    const fresh = p.renders.filter((r) => r.mtime >= p.timelineMtime);
    const stale = p.renders.filter((r) => r.mtime < p.timelineMtime);
    const subs = p.subtitles.filter((r) => r.mtime >= p.timelineMtime);
    const fileRow = (r, what = "") => `<div class="spread small"><span><b>${esc(r.name)}</b> <span class="muted">${what || `${(r.size / 1e6).toFixed(1).replace(".", ",")} MB`} · ${ago(r.mtime)}</span></span><button class="link" data-file="out/${esc(r.name)}">Visa i Finder</button></div>`;
    card.title = fresh.length ? "Färdiga filer" : "Gör de färdiga filmerna";
    // what the film really gets: music only when a loop is chosen, the narration in the picture only when that box is ticked
    const bedOn = Boolean(p.music?.bed && p.music.loops.some((m) => m.key === p.music.bed && m.src));
    const capOn = Boolean(p.film?.captions);
    const without = [!bedOn && "utan musik", !capOn && "utan textning i bild"].filter(Boolean);
    card.text = `${esc(p.formats.join(" och "))}, med ${list(["röst", "bilder", bedOn && "musik", capOn && "textning i bild"].filter(Boolean))}.${without.length ? ` Filmen ${fresh.length ? "är" : "blir"} ${without.join(" och ")}. Vill du ha det väljer du det i Titta igenom.` : ""} Ljudnivån jämnas ut, och undertexterna följer med som en egen fil.${fresh.length ? " Har du ändrat något gör du om filmerna." : ""}`;
    card.facts = fresh.length ? [] : [`Tar några minuter${p.formats.length > 1 ? " per format" : ""}`, "Kostar inget"];
    card.main = run('data-act="render"', fresh.length ? "Gör filmerna igen" : "Gör de färdiga filmerna", !fresh.length);
    card.heavy = true;
    card.body = fresh.length
      ? `<div class="stack">${fresh.map((r) => `<div class="file"><video controls preload="metadata" src="${fileUrl(id, "out/" + r.name, r.mtime)}"></video>${fileRow(r)}</div>`).join("")}${subs.map((r) => fileRow(r, "undertexter")).join("")}</div>`
      : "";
    card.more = `${fresh.length ? `<button class="link small" data-reveal="out">Öppna mappen med de färdiga filerna</button>` : ""}
      ${stale.length ? `<details style="margin-top:8px"><summary class="small muted">Äldre filer, gjorda före dina senaste ändringar (${stale.length})</summary><div class="stack" style="margin-top:6px">${stale.map((r) => fileRow(r)).join("")}</div></details>` : ""}`;
  }

  // why the step in view has to wait: what is missing in the first step that is not done, in a sentence
  const lacking = {
    script: p.demo || !p.scenes.length ? "Manuset är inte skrivet än." : "Du har inte godkänt manuset: läs det och tryck på Manuset är klart.",
    voice: !p.voice.id ? "Ingen berättarröst är vald." : "Rösten är inte inläst för alla scener.",
    images: "Alla scener har inte fått sin bild.",
    review: !p.scenesBuilt ? "Scenerna är inte byggda än."
      : watch ? "Du har inte tryckt på Ser bra ut."
      : p.preview ? `Filmen har ändrats sedan snabbversionen gjordes ${when(p.preview.mtime)}. Gör en ny snabbversion, titta på den och tryck på Ser bra ut.`
      : "Det finns ingen snabbversion än. Gör en, titta på den och tryck på Ser bra ut.",
  };
  lacking.deliver = "De färdiga filmerna är inte gjorda sedan den senaste ändringen.";
  // the step in view is not the one the film waits for: say what is next, with a way there
  const allDone = p.steps.current === "done";
  const nextline = view === cur ? ""
    : allDone ? `<div class="panel nextline done"><span><b>Filmen är klar.</b> De färdiga filerna ligger under Leverera.</span><button data-view="deliver">Till de färdiga filerna →</button></div>`
    : `<div class="panel nextline"><span><b>Nästa steg: ${esc(STEP_NAMES[cur])}.</b> ${esc(lacking[cur] || "")}</span><span class="row">${cur === "review" && watch && p.scenesBuilt ? `<button data-approve="review" ${busy ? "disabled" : ""}>Ser bra ut</button>` : ""}<button class="primary" data-view="${cur}">Till ${esc(STEP_NAMES[cur])} →</button></span></div>`;
  const wait = before.length && view !== cur ? `<p class="warn small">Det här steget väntar på att ${esc(STEP_NAMES[cur])} blir klart.</p>` : "";
  // Claude's latest answer shows on the step it was asked on (an older answer without a step shows everywhere)
  const ansStep = p.claudeLast?.step || (p.claudeLast?.title ? stepOf(p.claudeLast.title) : null);
  const answer = !p.claudeLast?.result ? ""
    : !ansStep || ansStep === view ? `<details ${p.claudeLast.at > Date.now() - 3600e3 ? "open" : ""} style="margin-top:12px"><summary>Claudes senaste svar <span class="muted small">${ago(p.claudeLast.at)}</span></summary><div class="answer">${md(p.claudeLast.result)}</div></details>`
    : `<p class="small muted" style="margin:12px 0 0">Claudes senaste svar gällde ${esc(STEP_NAMES[ansStep])}. <button type="button" class="link small" data-view="${ansStep}">Visa det</button></p>`;

  const status = busy
    ? `<div class="working"><div class="row"><span class="spinner"></span><b>${esc(p.running.title)}</b><span class="muted small" id="lastline"></span></div>
        <div id="prog" ${p.running.progress ? "" : "hidden"}><div class="bar"><i style="width:${pct(p.running.progress) ?? 0}%"></i></div><div class="small" id="progtext">${esc(progressText(p.running.progress))}</div></div>
        <details style="margin-top:6px"><summary class="small">Visa vad som händer</summary><div id="console" class="console" style="margin-top:6px"></div></details></div>`
    : failed
      ? `<div class="problem"><b>${esc(failed.title)} gick inte.</b> <span id="why">…</span><div class="row" style="margin-top:8px"><button data-fix="${failed.id}">Låt Claude titta på felet</button><button class="link small" data-job="${failed.id}">Visa detaljer</button></div><div id="faillog"></div></div>`
      : "";

  app.innerHTML = `
    <div class="stack film">
      <div class="spread">
        <div><h1>${esc(p.title)}</h1><div class="muted">${swatch(p.palette)} ${esc(p.profileName)} · ${modeName(p.mode)}${p.film?.mood ? ` · ${esc(moodLabel(p.film.mood))}` : ""} · ${esc(p.formats.join(" och "))}${p.scenes.length ? ` · ${p.scenes.length} scener · ${p.seconds} s` : ""}</div></div>
        <div class="row">${watch ? `<button data-play>▶ Spela ${watch.kind === "film" ? "filmen" : "snabbversionen"}</button>` : ""}<button class="link danger small" data-delete-film ${busy ? "disabled" : ""}>Radera filmen</button></div>
      </div>
      ${nextline}
      ${p.profileNewer ? `<div class="panel banner small row" style="justify-content:space-between"><span>${esc(p.profileName)}s profil har ändrats sedan den lades in i filmen.</span><button data-profile-update ${busy ? "disabled" : ""}>Visa ändringarna</button></div>` : ""}
      <div class="stepbar">${p.steps.list.map((s, i) => `<button data-view="${s.key}" class="${s.done ? "done" : ""} ${s.key === view ? "on" : ""} ${s.key === cur && !s.done ? "next" : ""}"><span class="n">${s.done ? "✓" : i + 1}</span>${esc(s.label)}</button>`).join("")}</div>
      <div class="panel stepcard">
        <div class="muted small">${view === cur && !done[view] ? "Nästa steg" : `Steg ${order.indexOf(view) + 1} · ${esc(STEP_NAMES[view])}`}</div>
        <h2 class="big">${esc(card.title)}</h2>
        ${wait}
        <p class="muted">${card.text}</p>
        ${card.facts.length ? `<div class="facts">${card.facts.map((f) => `<span>${f}</span>`).join("")}</div>` : ""}
        ${card.heavy && !busy ? (p.renderNotes || []).map((n) => `<p class="warn small" style="margin:8px 0 0">${esc(n)}</p>`).join("") : ""}
        ${status}
        <div class="row" style="margin-top:12px">${card.main}</div>
        ${card.body ? `<div style="margin-top:16px">${card.body}</div>` : ""}
        ${card.more ? `<div style="margin-top:12px">${card.more}</div>` : ""}
      </div>
      <div class="panel">
        <h2>Vill du ändra något?</h2>
        ${CHIPS[view].length ? `<div class="chips">${(docPending ? ["Färre scener", "Ett annat budskap", "Ta med mer ur dokumentet"] : CHIPS[view]).map((c) => `<button class="chip" data-chip="${esc(c)}" ${busy ? "disabled" : ""}>${esc(c)}</button>`).join("")}</div>` : ""}
        <form id="ask"><textarea name="prompt" rows="2" placeholder="Skriv med egna ord, till exempel ”Byt rubriken i scen 2 till Så fördelas pengarna”" ${busy ? "disabled" : ""}></textarea>
          <div class="row" style="margin-top:8px"><button class="primary" ${busy ? "disabled" : ""}>Be Claude</button>${p.claudeSession ? `<button type="button" class="link small" data-reset>Börja ett nytt samtal</button>` : ""}</div></form>
        ${answer}
      </div>
      <details class="panel tech">
        <summary>Tekniska detaljer</summary>
        <div class="stack" style="margin-top:12px">
          <div id="techlog" class="console">${p.jobs.length ? "Välj ett jobb för att se dess logg." : "Inget har körts ännu."}</div>
          ${p.jobs.length ? `<div class="small">${p.jobs.slice(0, 10).map((j) => `<div class="spread"><button class="link" data-job="${j.id}">${esc(j.title)}</button><span class="${j.status === "done" ? "ok" : j.status === "running" ? "warn" : "bad"}">${{ done: "klart", running: "körs", failed: "misslyckades", stopped: "avbrutet" }[j.status]} · ${ago(j.started)}</span></div>`).join("")}</div>` : ""}
          ${busy ? `<div><button class="danger" data-stop="${p.running.id}">Avbryt det som körs</button></div>` : ""}
          <div class="row">${p.formats.map((f) => `<button data-stills="${f}" ${busy ? "disabled" : ""}>Stillbilder ${f}</button>`).join("")}<button data-studio>${p.studio ? "Öppna Remotion Studio" : "Remotion Studio"}</button><button data-reveal="">Projektmappen i Finder</button><button data-profile-update ${busy ? "disabled" : ""}>Uppdatera filmen med profilen som den är nu</button></div>
          ${p.formats.map((f) => (Object.keys(p.stills[f] || {}).length ? `<details><summary>Stillbilder ${f}</summary><div class="sheets stack" style="margin-top:8px">${Object.entries(p.stills[f]).map(([sid, st]) => `<figure style="margin:0"><figcaption class="small muted">${esc(sid)}</figcaption><img loading="lazy" src="${fileUrl(id, st.path, st.mtime)}" alt=""></figure>`).join("")}</div></details>` : "")).join("")}
          <details><summary>Produktionslogg</summary><div class="log-md">${esc(p.log)}</div></details>
        </div>
      </details>
    </div>`;

  const reload = () => projectPage(id).catch((e) => toast(e.message));
  const act = async (action, args = {}) => {
    try {
      await api(`projects/${enc}/action`, { body: { action, args } });
      await reload();
    } catch (e) {
      toast(e.message);
    }
  };
  const claude = async (prompt, title) =>
    act("claude", {
      prompt: docPending ? `Ändra förslaget i notes/dokument.md efter det här (skriv inget manus ännu, och behåll rubrikerna): ${prompt}` : prompt,
      title: title || `Claude: ${prompt.slice(0, 40)}${prompt.length > 40 ? "…" : ""}`,
      step: view,
    });

  app.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => {
    viewStep[id] = b.dataset.view === cur ? undefined : b.dataset.view;
    reload();
    window.scrollTo({ top: 0 });
  }));
  $("#bedsel")?.addEventListener("change", (e) => act("music", { key: e.target.value }));
  app.querySelector("[data-captions]")?.addEventListener("change", (e) => act("captions", { on: e.target.checked }));
  app.querySelector("[data-livecards]")?.addEventListener("change", (e) => act("livecards", { on: e.target.checked }));
  // the sender's profile as it is now, into this film: show what changes first, then a yes
  app.querySelectorAll("[data-profile-update]").forEach((b) => b.addEventListener("click", async () => {
    try {
      const d = await api(`projects/${enc}/profile-diff`);
      if (d.missing) return toast(`Profilen ${d.profile} finns inte längre`);
      if (!d.changes.length) return toast("Filmen har redan profilen som den är nu");
      const text = `Det här ändras i filmen:\n${d.changes.map((c) => `• ${c}`).join("\n")}\n\nFilmens format, språk, musikval och berättarröst behålls. Det kostar inget, men du gör en ny snabbversion och nya färdiga filmer efteråt.`;
      if (await ask({ title: `Uppdatera med ${d.name}s profil?`, text, ok: "Uppdatera filmen" })) act("apply-profile");
    } catch (e) {
      toast(e.message);
    }
  }));
  app.querySelector("[data-musicprompt]")?.addEventListener("click", async () => {
    const wish = $("#musicwish")?.value.trim();
    try {
      await api(`projects/${enc}/preset`, { body: { preset: "music", extra: wish ? `Önskemål från användaren om musiken: ${wish}` : "" } });
      reload();
    } catch (e) {
      toast(e.message);
    }
  });
  app.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(b.dataset.copy);
    } catch {
      // older WebKit without clipboard access: copy through a selected field
      const ta = Object.assign(document.createElement("textarea"), { value: b.dataset.copy });
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    toast("Kopierat");
  }));
  $("#ownaudio")?.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 60e6) return toast("Filen är för stor (högst 60 MB)");
    toast(`Laddar upp ${file.name} …`);
    try {
      await api(`projects/${enc}/upload-audio`, { body: { name: file.name, data: await fileToBase64(file) } });
      reload();
    } catch (err) {
      toast(err.message);
    }
  });
  if ($("#voicepicker")) voicePicker($("#voicepicker"), p, enc, reload, busy);
  $("#docup")?.addEventListener("change", async (e) => {
    const fs = [...e.target.files];
    if (fs.some((x) => x.size > 60e6)) return toast("Ett dokument är för stort (högst 60 MB per fil)");
    try {
      for (const x of fs) {
        toast(`Laddar upp ${x.name} …`);
        await api(`projects/${enc}/documents`, { body: { name: x.name, data: await fileToBase64(x) } });
      }
      reload();
    } catch (err) {
      toast(err.message);
    }
  });
  app.querySelectorAll("[data-owned]").forEach((c) => c.addEventListener("change", async () => {
    try {
      await api(`projects/${enc}/documents-rights`, { body: { file: c.dataset.owned, owned: c.checked } });
      reload();
    } catch (e) {
      c.checked = !c.checked;
      toast(e.message);
    }
  }));
  app.querySelectorAll("[data-usepic]").forEach((sel) => sel.addEventListener("change", async () => {
    try {
      await api(`projects/${enc}/documents-use`, { body: { scene: sel.dataset.usepic, file: sel.value || null } });
      reload();
    } catch (e) {
      toast(e.message);
      reload();
    }
  }));
  app.querySelectorAll("[data-docread]").forEach((b) => b.addEventListener("click", async () => {
    try {
      await api(`projects/${enc}/documents-read`, { body: {} });
      reload();
    } catch (e) {
      toast(e.message);
    }
  }));
  app.querySelector("[data-docok]")?.addEventListener("click", async () => {
    try {
      await api(`projects/${enc}/approve`, { body: { step: "document" } });
      await api(`projects/${enc}/preset`, { body: { preset: "script" } });
      reload();
    } catch (e) {
      toast(e.message);
    }
  });
  app.querySelectorAll("[data-docrm]").forEach((b) => b.addEventListener("click", async () => {
    if (!(await ask({ title: `Ta bort ${b.dataset.docrm}?`, text: "Dokumentet tas bort ur filmen. Claudes förslag och manus påverkas inte förrän du låter Claude läsa dokumenten igen.", ok: "Ta bort" }))) return;
    try {
      await api(`projects/${enc}/documents-remove`, { body: { name: b.dataset.docrm } });
      reload();
    } catch (e) {
      toast(e.message);
    }
  }));
  app.querySelector("[data-delete-film]")?.addEventListener("click", async () => {
    if (!(await ask({ title: `Radera ${p.title}?`, text: "Filmen flyttas till papperskorgen och kan återställas under Inställningar tills du tömmer den.", ok: "Radera filmen" }))) return;
    try {
      await api(`projects/${enc}/delete`, { body: {} });
      toast(`${p.title} ligger i papperskorgen`);
      location.hash = "#/";
    } catch (e) {
      toast(e.message);
    }
  });
  app.querySelector("[data-play]")?.addEventListener("click", async () => {
    viewStep[id] = "review";
    await reload();
    $("#previewvid")?.play();
  });
  // the user's own edits of the script: one scene at a time
  app.querySelectorAll("[data-scene-edit]").forEach((b) => b.addEventListener("click", () => {
    const s = p.scenes.find((x) => x.id === b.dataset.sceneEdit);
    editing[id] = { scene: s.id, title: s.title || "", text: String(s.text || "").split(/\n+/).filter(Boolean).join("\n\n") };
    reload().then(() => app.querySelector(".sceneform textarea")?.focus());
  }));
  app.querySelectorAll(".sceneform").forEach((f) => {
    // what is typed survives a redraw of the page
    f.addEventListener("input", () => editing[id] && Object.assign(editing[id], { title: f.elements.title.value, text: f.elements.text.value }));
    f.querySelector("[data-scene-cancel]").addEventListener("click", () => {
      delete editing[id];
      reload();
    });
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const r = await api(`projects/${enc}/scene`, { body: { scene: f.dataset.sceneForm, title: f.elements.title.value, text: f.elements.text.value } });
        delete editing[id];
        toast(r.changed ? "Scenen är sparad" : "Inget var ändrat");
        reload();
      } catch (err) {
        toast(err.message);
      }
    });
  });
  // a picture's description: kept while typing, saved when the field is left
  app.querySelectorAll("[data-shot]").forEach((t) => {
    const sid = t.dataset.shot;
    const state = (txt) => app.querySelectorAll(`[data-shot-state="${sid}"]`).forEach((x) => (x.textContent = txt));
    t.addEventListener("input", () => {
      (shotDraft[id] ||= {})[sid] = t.value;
      state("inte sparad");
    });
    t.addEventListener("change", async () => {
      try {
        await api(`projects/${enc}/shot`, { body: { shot: sid, prompt: t.value } });
        delete shotDraft[id]?.[sid];
        const sh = p.shotList.find((x) => x.id === sid);
        if (sh) sh.prompt = t.value.replace(/\s+/g, " ").trim();
        state("sparad");
      } catch (err) {
        state("inte sparad");
        toast(err.message);
      }
    });
  });
  app.querySelectorAll("[data-preset]").forEach((b) => b.addEventListener("click", async () => {
    try {
      const extra = b.dataset.preset === "shots" ? $("#shotwish")?.value.trim() : "";
      await api(`projects/${enc}/preset`, { body: { preset: b.dataset.preset, ...(extra ? { extra } : {}) } });
      reload();
    } catch (e) {
      toast(e.message);
    }
  }));
  app.querySelectorAll("[data-approve]").forEach((b) => b.addEventListener("click", async () => {
    try {
      await api(`projects/${enc}/approve`, { body: { step: b.dataset.approve } });
      viewStep[id] = undefined;
      reload();
    } catch (e) {
      toast(e.message);
    }
  }));
  app.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", () => act(b.dataset.act)));
  app.querySelectorAll("[data-pay]").forEach((b) => b.addEventListener("click", async () => {
    if (await ask({ title: "Det här kostar pengar", text: b.dataset.what, ok: "Godkänn och kör", pay: true }))
      act(b.dataset.pay, { estimate: b.dataset.what, ...(b.dataset.ids ? { ids: b.dataset.ids.split(",") } : {}) });
  }));
  app.querySelectorAll("[data-redo]").forEach((b) => b.addEventListener("click", async () => {
    if (await ask({ title: "Gör om bilden?", text: "En ny bild kostar ungefär 0,14 dollar.", ok: "Gör om", pay: true })) act("images", { ids: [b.dataset.redo], estimate: `ny bild ${b.dataset.redo}, ca 0,14 dollar` });
  }));
  app.querySelectorAll("[data-pick]").forEach((b) => b.addEventListener("click", async () => {
    const name = await ask({ title: "Spara rösten", text: "Namnet sparas i ElevenLabs och i projektet.", input: `${p.profileName || "Berättare"} – berättare`, ok: "Spara" });
    if (name) act("voice-create", { gid: b.dataset.pick, name });
  }));
  $("#voicef")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target).entries());
    try {
      await api(`projects/${enc}/voice`, { body: fd });
      toast(fd.voice_id ? "Rösten är sparad" : "Beskrivningen är sparad");
      reload();
    } catch (err) {
      toast(err.message);
    }
  });
  app.querySelector("[data-voice-profile]")?.addEventListener("click", async () => {
    if (!(await ask({ title: "Spara som standardröst?", text: `Kommande filmer för ${p.profileName} får samma berättare, utan nya röstprov.`, ok: "Spara" }))) return;
    api(`projects/${enc}/voice-to-profile`, { body: {} }).then(() => toast("Sparad i profilen"), (e) => toast(e.message));
  });
  app.querySelectorAll("[data-chip]").forEach((b) => b.addEventListener("click", () => claude(b.dataset.chip)));
  $("#ask").addEventListener("submit", (e) => {
    e.preventDefault();
    const prompt = e.target.prompt.value.trim();
    if (prompt) claude(prompt);
  });
  app.querySelector("[data-reset]")?.addEventListener("click", () => api(`projects/${enc}/claude-reset`, { body: {} }).then(reload));
  app.querySelectorAll("[data-file]").forEach((b) => b.addEventListener("click", () => api(`projects/${enc}/reveal-file`, { body: { path: b.dataset.file } }).catch((e) => toast(e.message))));
  app.querySelectorAll("[data-reveal]").forEach((b) => b.addEventListener("click", () => api(`projects/${enc}/reveal`, { body: { sub: b.dataset.reveal } }).catch((e) => toast(e.message))));
  app.querySelectorAll("[data-stills]").forEach((b) => b.addEventListener("click", () => act("stills", { format: b.dataset.stills })));
  app.querySelector("[data-studio]")?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    e.target.textContent = "Startar Remotion Studio …";
    try {
      const { port } = await api(`projects/${enc}/studio`, { body: {} });
      window.open(`http://localhost:${port}`, `studio-${id}`);
    } catch (err) {
      toast(err.message);
    }
    reload();
  });
  app.querySelector("[data-stop]")?.addEventListener("click", (e) => api(`jobs/${e.target.dataset.stop}/stop`, { body: {} }).then(reload));
  app.querySelectorAll("[data-job]").forEach((b) => b.addEventListener("click", async () => {
    app.querySelector("details.tech").open = true;
    const el = $("#techlog");
    if (b.dataset.job === p.running?.id) return watchJob(b.dataset.job, el, () => reload());
    el.textContent = (await jobText(b.dataset.job)) || "Inget i loggen.";
  }));

  // what is left on the paid services, next to the cost
  if (app.querySelector("[data-credit]"))
    api("credits").then((c) => {
      const e = c.eleven && app.querySelector('[data-credit="eleven"]');
      if (e) e.textContent = ` av ${kr(c.eleven.left)} kvar`;
      const o = c.openrouter && app.querySelector('[data-credit="openrouter"]');
      if (o) o.textContent = ` (${String(c.openrouter.left).replace(".", ",")} dollar kvar)`;
    }, () => {});

  if (failed) {
    jobText(failed.id).then((text) => {
      $("#why").textContent = explain(text);
      app.querySelector("[data-fix]")?.addEventListener("click", () =>
        claude(`Steget "${failed.title}" misslyckades. Här är slutet av loggen:\n\n${text.split("\n").slice(-40).join("\n")}\n\nTa reda på varför och rätta det om det går utan betalda steg. Förklara kort på svenska vad som hände och vad jag ska göra nu i appen.`, "Claude: titta på felet"));
    });
  }
  if (busy)
    watchJob(p.running.id, $("#console"), () => reload(), (l) => {
      const el = $("#lastline");
      if (el && l.line && !l.line.startsWith("▸") && $("#prog")?.hidden !== false) el.textContent = l.line.replace(/^💬 /, "").slice(0, 120);
    }, (pr) => {
      const box = $("#prog");
      if (!box) return;
      box.hidden = !pr;
      if (!pr) return;
      box.querySelector("i").style.width = `${pct(pr) ?? 0}%`;
      box.classList.toggle("unknown", pct(pr) == null);
      $("#progtext").textContent = progressText(pr);
      if ($("#lastline")) $("#lastline").textContent = "";
    });
}

/** Follow a job's log in a console element; done(status) when it ends. */
function watchJob(jobId, el, done, onLine, onProgress) {
  closeStream();
  el.classList.add("console");
  el.innerHTML = "";
  const add = (l) => {
    const d = document.createElement("div");
    d.className = l.kind === "step" ? "step" : l.kind === "err" ? "err" : l.line.startsWith("💬") ? "say" : "";
    d.textContent = l.line;
    const stick = el.scrollTop + el.clientHeight >= el.scrollHeight - 30;
    el.appendChild(d);
    if (stick) el.scrollTop = el.scrollHeight;
  };
  stream = new EventSource(`/api/jobs/${jobId}/stream`);
  stream.onmessage = (m) => {
    const ev = JSON.parse(m.data);
    if (ev.type === "hello") {
      ev.lines.forEach(add);
      onProgress?.(ev.job?.progress || null);
    }
    if (ev.type === "progress") onProgress?.(ev.progress);
    if (ev.type === "line") {
      add(ev);
      onLine?.(ev);
    }
    if (ev.type === "end") {
      add({ kind: ev.status === "done" ? "step" : "err", line: ev.status === "done" ? "✓ klart" : `✗ ${ev.status}` });
      closeStream();
      done?.(ev.status);
    }
  };
  stream.onerror = () => closeStream();
}

function closeStream() {
  stream?.close();
  stream = null;
}

// ── clients (profiles) ──
const pfileUrl = (id, rel, v) => `/pfiles/${encodeURIComponent(id)}/${rel.split("/").map(encodeURIComponent).join("/")}${v ? `?v=${Math.round(v)}` : ""}`;

// every colour role, in the order the editor shows them, with what it is for
const ROLES = [
  ["band", "Titel- och textband"], ["bandText", "Text i banden"], ["kicker", "Liten etikett i titelbandet"],
  ["primary", "Huvudfärg: etiketter, ▲ ▼, viktiga former"], ["accent", "Accent"], ["accentDark", "Mörkare accent"], ["highlight", "Framhävning"],
  ["signal", "Signal (sparsamt)"], ["positive", "Neutralt ”ja”"], ["ink", "Linjer och huvudtext"],
  ["surfaceLight", "Plattor (ljusast)"], ["surface", "Kortet"], ["surfaceDark", "Mörkare yta"],
  ["backdrop", "Bakgrunden bakom kortet"], ["backdropLight", "Bakgrund, ljusare del"], ["dim", "Bilden tonas mot (under plattor)"],
];

// a thumbnail's address at a width the server makes (240, 480 or 960)
const exThumb = (e, w = 480) => `${e.thumb}${e.thumb.includes("?") ? "&" : "?"}w=${w}`;
// the user's own profiles (and the default one) apart from the house styles that come with the app
const isMine = (p) => p.own || p.id === "critero";

/** A profile as a card: what a film in it looks like (example pictures over the profile's own title band),
 * and what it suits. `tag` and `attrs` make it a link (the profiles page) or a choice (the new-film guide). */
function profileCard(p, { tag = "a", attrs = "", extra = "" } = {}) {
  const ex = p.examples?.list || [];
  const pal = p.palette || {};
  const band = esc(pal.band || "#0b3d5c");
  const shots = ex.length
    ? `<div class="pshots n${Math.min(ex.length, 3)}">${ex.slice(0, 3).map((e, i) => `<img loading="lazy" src="${esc(exThumb(e, i === 0 ? 480 : 240))}" alt="">`).join("")}</div>`
    : `<div class="pshots none" style="background:linear-gradient(135deg,${band},${esc(pal.accent || "#1e9bd7")})"><span>Inga bildexempel än</span></div>`;
  return `<${tag} class="panel card pcard" ${attrs}>
      ${shots}
      <div class="pband" style="background:${band};color:${esc(pal.bandText || "#fff")}">${esc(p.name)}</div>
      <div class="body">
        <p class="small pabout">${p.placeholder ? `<span class="warn">Profilen är inte ifylld än: färger, typsnitt och logga är platshållare.</span>` : esc(p.about || "Egen profil.")}</p>
        <div class="spread small muted"><span>${swatch(pal)}${p.font ? ` ${esc(p.font)}` : ""}</span><span>${p.running ? `${esc(p.running.title)} …` : p.films ? `${p.films} ${p.films === 1 ? "film" : "filmer"}` : ""}</span></div>
        ${extra}
      </div>
    </${tag}>`;
}

async function customersPage() {
  const { root, profiles } = await api("profiles");
  const shown = profiles.filter((p) => !p.template);
  const mine = shown.filter(isMine);
  const house = shown.filter((p) => !isMine(p));
  const cards = (list) => list.map((p) => profileCard(p, { attrs: `href="#/profil/${encodeURIComponent(p.id)}"` })).join("");
  app.innerHTML = `
    <div class="stack">
      <div><h1>Profiler</h1><p class="muted" style="max-width:760px">En profil är filmens utseende och ton: färger, typsnitt, logga, bildstil, röst och tonalitet. Välj en profil när du gör en film, så får filmen det utseendet. Bilderna visar hur en film i profilen ser ut.</p></div>
      <div>
        <div class="spread"><h2>Mina profiler</h2><button id="newkbtn">+ Ny profil</button></div>
        <p class="small muted" style="margin:-4px 0 12px">Dina egna, till exempel ett företag, en kund eller ett tema. De sparas i ${esc(root)}.</p>
        <form class="panel row" id="newk" hidden style="margin-bottom:16px"><input type="text" name="name" placeholder="Vad ska profilen heta? Till exempel Borås Stad eller Kräftskivan" style="flex:1;min-width:220px" required><button class="primary">Skapa profilen</button></form>
        <div id="newklog"></div>
        ${mine.length ? `<div class="grid pgrid">${cards(mine)}</div>` : `<p class="muted">Du har inga egna profiler än. Skapa en, eller gör film i en husstil.</p>`}
      </div>
      <div>
        <h2>Husstilar</h2>
        <p class="small muted" style="margin:-4px 0 12px">Färdiga stilar som följer med Infofilm. Ändrar du en husstil sparas ändringen som en egen kopia bland dina profiler.</p>
        <div class="grid pgrid">${cards(house)}</div>
      </div>
    </div>`;
  $("#newkbtn").addEventListener("click", () => {
    $("#newk").hidden = false;
    $("#newk").name.focus();
  });
  $("#newk").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button");
    btn.disabled = true; // one profile per click
    try {
      const { id, job } = await api("profiles", { body: { name: e.target.name.value } });
      watchJob(job.id, $("#newklog"), (st) => {
        if (st === "done") location.hash = `#/profil/${encodeURIComponent(id)}`;
        else {
          toast("Det gick inte, se loggen");
          btn.disabled = false;
        }
      });
    } catch (err) {
      toast(err.message);
      btn.disabled = false;
    }
  });
}

const fileToBase64 = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

async function customerPage(id) {
  const k = await api(`profiles/${encodeURIComponent(id)}`);
  const P = k.profile;
  const pal = P.palette || {};
  const F = P.fonts || {};
  const busy = Boolean(k.running);
  const dis = busy ? "disabled" : "";
  // a select that also keeps a value its options do not list (a Claude-built profile may have radius 4 or 12)
  const sel = (name, value, opts) => {
    const all = value != null && value !== "" && !opts.some(([v]) => v === String(value)) ? [...opts, [String(value), `${value} (nuvarande)`]] : opts;
    return `<select name="${esc(name)}">${all.map(([v, l]) => `<option value="${esc(v)}" ${String(value) === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  };
  const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c || "") ? c : "#000000");
  const fontFiles = (role) => (F[role]?.files || []).map((f) => f.file);
  const logoUrl = P.logo?.file ? pfileUrl(id, P.logo.file, Date.now()) : null;
  const DS = (P.designSystems || []).map((d) => (typeof d === "string" ? { url: d } : d));
  const EX = k.examples || { list: [] };

  app.innerHTML = `
    <div class="stack">
      <div class="spread">
        <div><h1>${esc(P.name || id)}</h1><div class="muted">${swatch({ band: pal.band, primary: pal.primary, accent: pal.accent, surface: pal.surfaceLight, backdrop: pal.backdrop })} ${esc(id)} · ${k.own ? "egen profil" : "inbyggd – sparas som egen kopia när du ändrar"}</div></div>
        <div class="row"><a class="btn" href="#/profiler">← Profiler</a>${k.own && id !== "_mall" ? `<button class="link danger small" data-delete-profile>Radera profilen</button>` : ""}</div>
      </div>
      ${id === "_mall" ? "" : `<div class="panel showcase">
        <div class="spread"><h2>Så här ser en film ut i den här profilen</h2><a class="btn primary" href="#/new?profile=${encodeURIComponent(id)}">+ Ny film i den här profilen</a></div>
        ${k.about ? `<p style="margin:0 0 12px;max-width:760px">${esc(k.about)}</p>` : ""}
        ${EX.list.length
          ? `<div class="exrow">${EX.list.slice(0, 3).map((e) => `<figure data-zoom><img loading="lazy" src="${esc(exThumb(e, 960))}" alt="">${EX.stored && k.own && e.file ? `<figcaption><button type="button" class="link danger small" data-rm="${esc(e.file)}">ta bort</button></figcaption>` : ""}</figure>`).join("")}</div>`
          : `<p class="muted">Profilen har inga bildexempel än. Gör en film i profilen, så visas dess bilder här, eller ladda upp egna bilder.</p>`}
        <div class="row small" style="margin-top:10px">
          <span class="muted">${EX.from ? `Bilderna kommer från filmen ${esc(EX.from.title)}.` : EX.list.length ? "Illustrationer i profilens bildstil. Rubriker, siffror och logga läggs på i filmen." : ""}</span>
          <label class="link" style="margin:0;font-weight:600;cursor:pointer">Ladda upp egna exempelbilder<input type="file" id="exf" accept=".jpg,.jpeg,.png,.webp" multiple hidden></label>
          ${k.films ? `<button type="button" class="link" data-exfilm>Ta bilder från den senaste filmen</button>` : ""}
        </div>
        <div class="small muted" style="margin-top:8px">${swatch({ band: pal.band, primary: pal.primary, accent: pal.accent, surface: pal.surfaceLight, backdrop: pal.backdrop })} Rubriker i ${esc(F.display?.family || "standardtypsnitt")}, text i ${esc(F.ui?.family || "standardtypsnitt")}${P.filmLook ? ", med filmkorn" : ""}${k.voice?.name ? ` · berättare ${esc(k.voice.name)}` : ""}${k.loops?.length ? ` · ${k.loops.length === 1 ? "en musikslinga" : `${k.loops.length} musikslingor`}` : ""}</div>
      </div>
      <h2 style="margin-bottom:-4px">Ändra profilen</h2>`}
      ${/PLACEHOLDER/i.test(P._doc || "") ? `<div class="panel banner small"><b>Platshållare.</b> Färger, typsnitt och logga är inte ifyllda än. Ladda upp material nedan och låt Claude bygga profilen, eller fyll i själv.</div>` : ""}
      <div class="cols">
        <form class="panel" id="kf">
          <div class="section">
            <h2>1 · Underlag</h2>
            <p class="small muted" style="margin-top:-4px">Det Claude bygger profilen av. Profilen är ramen som alla filmer i den delar: utseende och tonalitet. Allt om en enskild film, som ämne, stämning och längd, väljer du när du gör filmen.</p>
            <p class="small muted">Grafisk manual (PDF), loggor, typsnitt, exempelbilder, presentationer – det Claude ska bygga profilen av. Sparas bara på den här datorn.</p>
            <div class="drop" id="drop">Släpp filer här eller <label class="link" style="display:inline;margin:0;font-weight:600;cursor:pointer">välj filer<input type="file" id="mat" multiple hidden></label></div>
            ${k.material.length ? `<table style="margin-top:8px">${k.material.map((m) => `<tr><td>${/\.(png|jpe?g|svg|gif|webp)$/i.test(m.name) ? `<img src="${pfileUrl(id, m.path)}" style="height:28px;vertical-align:middle;margin-right:8px;border-radius:4px">` : "📄 "}${esc(m.name)}</td><td class="muted small">${m.size < 1e6 ? `${Math.max(1, Math.round(m.size / 1e3))} kB` : `${(m.size / 1e6).toFixed(1)} MB`}</td><td><button type="button" class="link danger small" data-rm="${esc(m.path)}">ta bort</button></td></tr>`).join("")}</table>` : ""}
            <label>Länkar <span class="hint">– webbplats, grafisk profil online, exempel (en per rad)</span></label>
            <textarea name="links" rows="2" placeholder="https://www.exempel.se">${esc(k.links)}</textarea>
            <label>Designsystem <span class="hint">– profilens designsystem: en länk (Claude Design, webben) eller en mapp på datorn (~/…), en per rad. Claude läser dem när profilen byggs och före varje manus, bildprompt och scen. En claude.ai-länk synkas från Claude Code, som sparar en ögonblicksbild i profilen.</span></label>
            <textarea name="design_systems" rows="2" placeholder="https://claude.ai/… eller ~/Projects/…">${esc(DS.map((d) => d.url).join("\n"))}</textarea>
            ${DS.length ? `<div class="small muted">${DS.map((d) => `${esc(d.name || d.url)}: ${d.syncedAt ? `synkat ${esc(d.syncedAt)}` : "inte synkat än"}`).join("<br>")}</div>` : ""}
          </div>

          <div class="section">
            <h2>2 · Utseende</h2>
            <h3>Logga och typsnitt</h3>
            <div class="row">
              <div class="logo-prev" style="background:${esc(pal.band || "#0b3d5c")}">${logoUrl ? `<img src="${logoUrl}" alt="">` : `<span class="small" style="color:${esc(pal.bandText || "#fff")}">ingen logga</span>`}</div>
              <label class="btn" style="margin:0">Byt logga (SVG/PNG)<input type="file" id="logo" accept=".svg,.png" hidden></label>
              <span class="small muted">Loggan står på bandfärgen – välj varianten för den bakgrunden.</span>
            </div>
            <div class="two">
              <div><label>Rubriktypsnitt</label><input type="text" name="f_display" value="${esc(F.display?.family || "")}"></div>
              <div><label>Brödtext</label><input type="text" name="f_ui" value="${esc(F.ui?.family || "")}"></div>
              <div><label>Rubrikvikt</label>${sel("f_weight", (F.display?.weights || [F.display?.weight || 700])[0], [["400", "400 normal"], ["500", "500"], ["600", "600"], ["700", "700 fet"], ["800", "800"], ["900", "900 svart"]])}</div>
              <div><label>Källa</label>${sel("f_source", F.display?.google === false || F.display?.files ? "files" : "google", [["google", "Google Fonts (hämtas automatiskt)"], ["files", "Egna typsnittsfiler"]])}</div>
            </div>
            <label class="row" style="font-weight:400"><input type="checkbox" name="f_upper" ${F.display?.uppercase ? "checked" : ""}> Rubriker i versaler</label>
            <div class="row" style="margin-top:6px"><label class="btn" style="margin:0">Ladda upp typsnittsfiler<input type="file" id="fontf" accept=".woff2,.woff,.ttf,.otf" multiple hidden></label>
              <span class="small muted">${k.fonts.length ? k.fonts.map((f) => esc(f.name)).join(", ") : "inga egna filer"}</span></div>
            ${(() => {
              // which uploaded file each role uses, with its weight; or a nudge when files lie unused
              const used = ["display", "ui"].filter((r) => (F[r]?.files || []).length);
              if (used.length)
                return `<div class="small" style="margin-top:6px">${used.map((r) => `<b>${r === "display" ? "Rubriker" : "Text"}:</b> ${F[r].files.map((x) => `${esc(x.file.replace(/^fonts\//, ""))} (${esc(x.weight)})`).join(", ")}`).join("<br>")}</div>`;
              return k.fonts.length ? `<div class="small warn" style="margin-top:6px">Filerna används inte än. Välj Källa: Egna typsnittsfiler, skriv typsnittets namn och spara.</div>` : "";
            })()}
            <h3>Färger</h3>
            <div class="colors">${ROLES.map(([r, label]) => `<label class="color"><input type="color" name="c_${r}" value="${hex(pal[r])}"><span><b>${esc(label)}</b><code>${esc(pal[r] || "")}</code></span></label>`).join("")}</div>
            <h3>Form</h3>
            <div class="two">
              <div><label>Kortets hörn</label>${sel("radius", String(P.card?.radius ?? 14), [["0", "Raka"], ["2", "Nästan raka"], ["8", "Lätt rundade"], ["14", "Rundade"], ["26", "Mycket rundade"]])}</div>
              <div><label>Kantlinje</label>${sel("border", String(P.card?.border ?? 0), [["0", "Ingen"], ["2", "Tunn"], ["5", "Tjock (journalfilm)"]])}</div>
              <div><label>Webbadress <span class="hint">– visas på slutkortet</span></label><input type="text" name="end_url" value="${esc(P.endCard?.url || "")}"></div>
            </div>
            <h3>Bildstil</h3>
            <label>Så ska illustrationerna se ut <span class="hint">– läggs till i varje bildbeskrivning. Engelska eller svenska går bra.</span></label>
            <textarea name="ink" rows="4">${esc(k.style.ink || "")}</textarea>
            <label>Aldrig i bilderna</label>
            <textarea name="never" rows="2">${esc(k.style.never || "")}</textarea>
            <details style="margin-top:10px"><summary class="small">Mer om utseendet: rörelse, bakgrund och journalfilmsstil</summary>
              <div class="two">
                <div><label>Rörelse</label>${sel("motion", P.motion || "slide", [["slide", "Lugn glidning (passar de flesta)"], ["deal", "Kort som delas ut (journalfilm)"]])}</div>
                <div><label>Bakgrund</label>${sel("backdrop", P.backdrop || "plain", [["plain", "Enkel gradient"], ["starbursts", "Stjärnor (journalfilm)"]])}</div>
                <div><label>Utan bild</label>${sel("ground", P.ground || "soft", [["soft", "Mjuka cirklar i profilens färger"], ["starburst", "Solfjäder (journalfilm)"]])}</div>
                <div><label>Filmkorn</label>${sel("filmLook", String(Boolean(P.filmLook)), [["false", "Av"], ["true", "På (gammal film)"]])}</div>
              </div>
            </details>
          </div>

          <div class="section">
            <h2>3 · Tonalitet</h2>
            <div class="two">
              <div><label>Namn</label><input type="text" name="name" value="${esc(P.name || "")}"></div>
              <div><label>Språk</label>${sel("lang", P.language === "en" ? "en" : "sv", [["sv", "Svenska (sv-SE)"], ["en", "Engelska (en-GB)"]])}</div>
            </div>
            <label>Passar till <span class="hint">– en eller två meningar om hur profilen ser ut och vad den passar för. Visas där man väljer profil.</span></label>
            <input type="text" name="about" maxlength="240" value="${esc(k.about || "")}">
            <label>Så låter filmerna i profilen <span class="hint">– tilltal, ord att använda och undvika, värderingar och vad som aldrig får förekomma. Claude läser den före varje manus och bildbeskrivning.</span></label>
            <textarea name="notes" rows="12" class="mono">${esc(k.notes)}</textarea>
          </div>

          <div class="section">
            <h2>4 · Verktygslåda</h2>
            <p class="small muted" style="margin-top:-4px">Valfritt: röster och musik som filmerna kan välja bland. Fylls på allteftersom.</p>
            <details ${k.voice?.voice_id || k.design.description ? "open" : ""}><summary>Berättarröst</summary>
            <label>Beskrivning av berättaren <span class="hint">– på engelska</span></label>
            <textarea name="v_description" rows="3">${esc(k.design.description || "")}</textarea>
            <label>Provtext</label>
            <textarea name="v_text" rows="2">${esc(k.design.text || "")}</textarea>
            <div class="two"><div><label>Färdig röst: Voice ID <span class="hint">– profilens standardröst</span></label><input type="text" name="v_id" value="${esc(k.voice?.voice_id || "")}"></div>
              <div><label>Röstens namn</label><input type="text" name="v_name" value="${esc(k.voice?.name || "")}"></div></div>
            </details>
            <details ${k.loops?.length ? "open" : ""} style="margin-top:8px"><summary>Musikslingor</summary>
            <p class="small muted">Slingor som kan ligga i bakgrunden, lågt under rösten. Varje film väljer en eller ingen. Gör dem i Suno (instrumentala, 2–3 minuter, utan lång intro), eller be Claude Code göra dem åt dig.</p>
            ${(k.loops ||= []).length ? `<div class="stack" style="margin-top:8px">${k.loops.map((m) => `<div class="row"><input type="text" name="ml_${esc(m.key)}" value="${esc(m.label)}" style="width:150px" aria-label="Namn på slingan"><audio controls preload="none" src="${pfileUrl(id, m.path)}" style="flex:1;min-width:200px"></audio><button type="button" class="link danger small" data-rm="${esc(m.path)}">ta bort</button></div>`).join("")}</div>` : ""}
            <div class="row" style="margin-top:8px"><label class="btn" style="margin:0">Lägg till en slinga (WAV/MP3)<input type="file" id="musicf" accept=".wav,.mp3,.m4a,.aif,.aiff,.flac" multiple hidden></label></div>
            <label>Nya filmer får <span class="hint">– går att ändra per film</span></label>
            ${sel("music_default", k.loop || "", [["", "Ingen bakgrundsmusik"], ...k.loops.map((m) => [m.key, `Slingan ${m.label}`])])}
            </details>
          </div>
          <div class="savebar"><button class="primary" ${dis}>Spara profilen</button><span class="small muted">Testbilderna visar hur det blir.</span></div>
        </form>

        <div class="stack">
          <div class="panel">
            <h2>✦ Claude</h2>
            <p class="small muted">Claude läser materialet och fyller i färger, typsnitt, logga, bildstil, röst och tonalitet. Det som inte framgår skriver Claude som frågor till dig.</p>
            <div class="row"><button class="primary" data-build ${dis}>✦ Bygg profilen från materialet</button>${DS.length ? `<button data-sync ${dis}>✦ Synka designsystemet</button>` : ""}</div>
            <form id="kask" style="margin-top:12px"><textarea name="prompt" placeholder="T.ex. ”Använd den mörkgröna varianten av loggan” eller ”Gör bildstilen mer fotografisk”" ${dis}></textarea>
              <div class="row" style="margin-top:8px"><button ${dis}>Skicka</button>${k.claudeSession ? `<button type="button" class="link small" data-kreset>Nytt samtal</button>` : ""}</div></form>
            ${k.claudeLast?.result ? `<details open style="margin-top:12px"><summary>Claudes senaste svar <span class="muted small">${ago(k.claudeLast.at)}</span></summary><div class="answer">${md(k.claudeLast.result)}</div></details>` : ""}
          </div>
          <div class="panel">
            <div class="spread"><h2>Testbilder</h2><button data-preview ${dis}>Rendera testbilder</button></div>
            <p class="small muted">Demon om skottår i profilen, i ${(P.formats || ["16:9", "1:1"]).join(" och ")}. Första gången tar det någon minut.</p>
            ${Object.entries(k.stills).map(([f, list]) => (list.length ? `<h3>${f}</h3><div class="sheets stack">${list.map((st) => `<img loading="lazy" src="${pfileUrl(id, "preview/" + st.path, st.mtime)}" alt="">`).join("")}</div>` : "")).join("")}
          </div>
          <div class="panel">
            <div class="spread"><h2>Aktivitet</h2>${busy ? `<button class="danger" data-stop="${k.running.id}">Avbryt</button>` : ""}</div>
            <div id="console" class="console">${busy ? "" : k.jobs.length ? "Välj ett jobb nedan för att se dess logg." : "Inget har körts ännu."}</div>
            ${k.jobs.length ? `<div class="small" style="margin-top:8px">${k.jobs.slice(0, 6).map((j) => `<div class="spread"><button class="link" data-job="${j.id}">${esc(j.title)}</button><span class="${j.status === "done" ? "ok" : j.status === "running" ? "warn" : "bad"}">${{ done: "klart", running: "körs", failed: "misslyckades", stopped: "avbrutet" }[j.status]} · ${ago(j.started)}</span></div>`).join("")}</div>` : ""}
          </div>
        </div>
      </div>
    </div>`;

  const reload = () => customerPage(id).catch((e) => toast(e.message));
  const base = `profiles/${encodeURIComponent(id)}`;
  const send = async (files, kind) => {
    if (!(await saveIfDirty())) return;
    for (const file of files) {
      if (file.size > 60e6) {
        toast(`${file.name} är för stor (högst 60 MB)`);
        continue;
      }
      toast(`Laddar upp ${file.name} …`);
      try {
        await api(`${base}/upload`, { body: { kind, name: file.name, data: await fileToBase64(file) } });
      } catch (e) {
        toast(e.message);
      }
    }
    reload();
  };
  $("#mat").addEventListener("change", (e) => send([...e.target.files], "material"));
  $("#logo").addEventListener("change", (e) => send([...e.target.files], "logo"));
  $("#fontf").addEventListener("change", (e) => send([...e.target.files], "font"));
  $("#musicf").addEventListener("change", (e) => send([...e.target.files], "music"));
  $("#exf")?.addEventListener("change", (e) => send([...e.target.files], "example"));
  app.querySelector("[data-exfilm]")?.addEventListener("click", async () => {
    if (!(await saveIfDirty())) return;
    try {
      const r = await api(`${base}/examples-from-film`, { body: {} });
      toast(`Bilderna kommer nu från ${r.film}`);
      reload();
    } catch (e) {
      toast(e.message);
    }
  });
  const drop = $("#drop");
  drop.addEventListener("dragover", (e) => (e.preventDefault(), drop.classList.add("over")));
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    send([...e.dataTransfer.files], "material");
  });
  app.querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", async () => {
    if (await ask({ title: "Ta bort filen?", text: b.dataset.rm, ok: "Ta bort" }) && (await saveIfDirty())) api(`${base}/remove`, { body: { path: b.dataset.rm } }).then(reload, (e) => toast(e.message));
  }));

  // the form saves itself before anything that reloads the page (an upload, Claude, test stills),
  // so what was typed is never lost; it sends only what the user changed where a value could be lost
  const form = $("#kf");
  let dirty = false;
  form.addEventListener("input", () => (dirty = true));
  form.addEventListener("change", () => (dirty = true));
  const saveForm = async ({ quiet = false } = {}) => {
    const fd = new FormData(form);
    const v = (n) => String(fd.get(n) ?? "");
    // only colours that were changed: a role that is not #rrggbb (rgba, #fff) would otherwise come back black
    const palette = Object.fromEntries(ROLES.filter(([r]) => v(`c_${r}`).toLowerCase() !== hex(pal[r]).toLowerCase()).map(([r]) => [r, v(`c_${r}`)]));
    const weight = Number(v("f_weight"));
    const google = v("f_source") === "google";
    const wasGoogle = !(F.display?.google === false || F.display?.files);
    const fonts = {
      display: { family: v("f_display"), uppercase: fd.has("f_upper"), ...(google ? { google: true, weights: [weight] } : { google: false, weight }) },
      // the text font keeps its weights unless the family or the source changed
      ui: { family: v("f_ui"), ...(v("f_ui") !== (F.ui?.family || "") || google !== wasGoogle ? (google ? { google: true, weights: [400, 600, 700] } : { google: false }) : {}) },
    };
    // script falls back to display when not set; keep a client's display font for slogans too
    if (!F.script || F.script.family === F.display?.family) fonts.script = { ...fonts.display };
    const sv = v("lang") === "sv";
    const body = {
      profile: {
        name: v("name"), about: v("about"), language: sv ? "sv" : "en", locale: sv ? "sv-SE" : "en-GB",
        motion: v("motion"), backdrop: v("backdrop"), ground: v("ground"), filmLook: v("filmLook") === "true",
        palette, fonts, card: { radius: Number(v("radius")), border: Number(v("border")) }, endCard: { url: v("end_url") },
        designSystems: v("design_systems"),
      },
      style: { ink: v("ink"), never: v("never") },
      design: { description: v("v_description"), text: v("v_text") },
      voice: v("v_id").trim() ? { voice_id: v("v_id").trim(), name: v("v_name") || "Berättare" } : null,
      notes: v("notes"),
      links: v("links"),
      music: { loop: v("music_default"), labels: Object.fromEntries(k.loops.map((m) => [m.key, v(`ml_${m.key}`)])) },
    };
    try {
      const r = await api(`${base}/save`, { body });
      dirty = false;
      if (!quiet) toast(r.job ? "Sparat – hämtar typsnitten" : "Sparat");
      if (id !== "_mall" && !k.own) toast("Sparat som egen kopia bland dina profiler");
      return true;
    } catch (err) {
      toast(err.message);
      return false;
    }
  };
  const saveIfDirty = () => (dirty ? saveForm({ quiet: true }) : Promise.resolve(true));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (await saveForm()) reload();
  });

  const claude = async (b) => {
    if (!(await saveIfDirty())) return;
    try {
      await api(`${base}/claude`, { body: b });
      reload();
    } catch (e) {
      toast(e.message);
    }
  };
  app.querySelector("[data-build]")?.addEventListener("click", () => {
    if (!k.material.length && !form.links.value.trim() && !form.design_systems.value.trim() && !DS.length) return toast("Ladda upp material eller skriv en länk först");
    claude({ preset: "build" });
  });
  app.querySelector("[data-sync]")?.addEventListener("click", () => claude({ preset: "sync" }));
  app.querySelector("[data-delete-profile]")?.addEventListener("click", async () => {
    const films = (await api("projects")).filter((x) => x.profile === id).map((x) => x.title);
    const text = `Profilen flyttas till papperskorgen och kan återställas under Inställningar tills du tömmer den.${films.length ? `\n\n${films.length === 1 ? "Filmen" : `De ${films.length} filmerna`} ${films.join(", ")} fungerar ändå, men kan inte längre ta emot ändringar i profilen.` : ""}`;
    if (!(await ask({ title: `Radera ${P.name || id}?`, text, ok: "Radera profilen" }))) return;
    try {
      const r = await api(`${base}/delete`, { body: {} });
      toast(r.builtin ? `Din kopia ligger i papperskorgen: den inbyggda ${P.name || id} används igen` : `${P.name || id} ligger i papperskorgen`);
      location.hash = "#/profiler";
    } catch (e) {
      toast(e.message);
    }
  });
  $("#kask").addEventListener("submit", (e) => {
    e.preventDefault();
    const prompt = e.target.prompt.value.trim();
    if (prompt) claude({ prompt });
  });
  app.querySelector("[data-kreset]")?.addEventListener("click", () => api(`${base}/claude-reset`, { body: {} }).then(reload));
  app.querySelector("[data-preview]")?.addEventListener("click", async () => (await saveIfDirty()) && api(`${base}/preview`, { body: {} }).then(reload, (e) => toast(e.message)));
  app.querySelector("[data-stop]")?.addEventListener("click", (e) => api(`jobs/${e.target.dataset.stop}/stop`, { body: {} }).then(reload));
  app.querySelectorAll("[data-job]").forEach((b) => b.addEventListener("click", () => watchJob(b.dataset.job, $("#console"))));
  if (busy) watchJob(k.running.id, $("#console"), () => reload());
}

// ── settings ──
function settingsPage() {
  const c = state.config;
  app.innerHTML = `
    <div class="stack" style="max-width:820px;margin:0 auto">
      <h1>Inställningar</h1>
      <div class="panel">
        <div class="spread"><h2>Det här behövs</h2><button class="link small" data-recheck>Kontrollera igen</button></div>
        <ul class="checks">${state.checks.map((x) => `<li><span class="${x.ok ? "ok" : "bad"}">${x.ok ? "✓" : "✗"}</span> <b>${esc(x.label)}</b> <span class="muted small">${x.ok ? esc(x.value || "") + (x.where ? ` · ${esc(x.where)}` : "") : "– " + esc(x.fix)}</span></li>`).join("")}</ul>
      </div>
      <form class="panel" id="setf">
        <h2>Mappar</h2>
        <label>Filmer <span class="hint">– där projekten skapas</span></label><input type="text" name="filmsDir" value="${esc(c.filmsDir)}">
        <label>Mapp för egna profiler <span class="hint">– valfritt, t.ex. en privat mapp eller ett privat repo (INFOFILM_PROFILES)</span></label><input type="text" name="profilesDir" value="${esc(c.profilesDir)}" placeholder="~/Kundprofiler">
        <h2 style="margin-top:20px">API-nycklar</h2>
        <p class="small muted">Sparas krypterade i macOS-nyckelringen och testas mot tjänsten innan de sparas. Lämna tomt för att behålla.</p>
        <label>ElevenLabs <span class="hint">– berättarröst · ${esc(state.keys.ELEVENLABS_API_KEY || "saknas")}</span></label><input type="password" name="ELEVENLABS_API_KEY" autocomplete="off">
        <label>OpenRouter <span class="hint">– illustrationer (Gemini) · ${esc(state.keys.OPENROUTER_API_KEY || "saknas")}</span></label><input type="password" name="OPENROUTER_API_KEY" autocomplete="off">
        <details style="margin-top:14px"><summary>Avancerat</summary>
          <label>Webbläsare för stillbilder <span class="hint">– lämna tomt (Remotion hämtar sin egen)</span></label><input type="text" name="browserExecutable" value="${esc(c.browserExecutable)}">
          <p class="small muted">Skillen: ${esc(c.skillDir)}</p>
          <p class="small muted" style="word-break:break-all">Sökväg för verktygen (PATH): ${esc(state.path || "")}</p>
        </details>
        <div class="row" style="margin-top:16px"><button class="primary">Spara</button><button type="button" class="danger" data-quit>Avsluta appen</button></div>
      </form>
      <div class="panel" id="lagring"><h2>Minne och lagring</h2><p class="small muted">Räknar …</p></div>
      <div class="panel" id="trash"><h2>Papperskorgen</h2><p class="small muted">Laddar …</p></div>
    </div>`;
  $("[data-recheck]").addEventListener("click", async () => {
    state = await api("state?recheck=1");
    settingsPage();
  });
  // the machine, and what Infofilm keeps on the disk
  const gb = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1).replace(".", ",")} GB` : `${Math.round(b / 1e6)} MB`);
  const lagring = async (fresh) => {
    const [sys, st] = await Promise.all([api("system"), api(`storage${fresh ? "?fresh=1" : ""}`)]);
    const box = $("#lagring");
    if (!box) return;
    const m = sys.machine;
    const films = (n) => `${n} ${n === 1 ? "film" : "filmer"}`;
    const toShare = st.own > 0 || st.previewOwn;
    const row = (name, value, text, btn = "") => `<tr><th>${name}</th><td><b>${value}</b>${text ? `<div class="small muted">${text}</div>` : ""}</td><td>${btn}</td></tr>`;
    box.innerHTML = `<h2>Minne och lagring</h2>
      <p class="small"><b>Datorn:</b> ${esc(m.chip)} · ${m.ramGb} GB minne · ${m.cores} kärnor${m.fastCores < m.cores ? `, varav ${m.fastCores} snabba` : ""}. En film ritas med ${sys.plan.concurrency} bilder åt gången${sys.plan.lowMemory ? ", i sparläge" : ""}, och bara en film i taget.</p>
      ${sys.plan.notes.map((n) => `<p class="warn small">${esc(n)}</p>`).join("")}
      <table class="lagring">
        ${row("Filmer", gb(st.filmBytes), `${films(st.films.length)}: manus, röst, bilder och färdiga filer.`)}
        ${row("Verktyg", toShare ? gb(st.ownBytes) : gb(st.storeBytes),
          toShare ? `${[st.own && films(st.own), st.previewOwn && "appens provfilm"].filter(Boolean).join(" och ")} har en egen kopia av samma verktyg${st.shared ? `, ${films(st.shared)} delar redan` : ""}. Delade verktyg lagras en gång på disken i stället för en gång per film.${st.canShare ? "" : " Det går bara på en Mac."}`
            : st.shared ? `Lagras en gång och delas av ${films(st.shared)}.` : "Inga filmer än.",
          toShare && st.canShare && !st.running ? `<button data-share>Dela verktygen</button>` : "")}
        ${st.workBytes ? row("Arbetsfiler", gb(st.workBytes), `Stillbilder och mellanlagrade filer i ${films(st.workFilms)} som är klara. De görs om gratis om de behövs igen.`, `<button data-clean>Rensa</button>`) : ""}
        ${row("Miniatyrer", gb(st.thumbBytes), "Små kopior av bilderna, så att listorna drar lite minne. De görs om när de behövs.")}
        ${st.freeGb != null ? row("Ledigt på disken", `${String(st.freeGb).replace(".", ",")} GB`, "") : ""}
      </table>
      <div id="sharejob" ${st.running ? "" : "hidden"}><div class="bar" style="margin-top:12px"><i style="width:0"></i></div><p class="small muted" id="sharetext">Delar verktygen …</p><details class="small"><summary class="muted">Visa vad som händer</summary><div id="sharelog" style="margin-top:6px"></div></details></div>`;
    const follow = (job) => {
      const el = $("#sharejob");
      el.hidden = false;
      box.querySelector("[data-share]")?.remove();
      watchJob(job.id, $("#sharelog"), (status) => (toast(status === "done" ? "Verktygen är delade. macOS kan behöva upp till ett dygn innan det lediga utrymmet syns." : "Avbrutet"), lagring(true).catch(() => {})), (ev) => ev.kind === "step" && $("#sharetext") && ($("#sharetext").textContent = `${ev.line.replace(/^▸ /, "")} …`), (pr) => {
        if (pr?.total && el.querySelector("i")) el.querySelector("i").style.width = `${Math.round((pr.done / pr.total) * 100)}%`;
        // the film it is on now: the newest step line in the log (the first one came before the page listened)
        const last = [...document.querySelectorAll("#sharelog .step")].pop();
        if (last && $("#sharetext")) $("#sharetext").textContent = `${last.textContent.replace(/^▸ /, "")} …`;
      });
    };
    if (st.running) follow(st.running);
    box.querySelector("[data-share]")?.addEventListener("click", async () => {
      if (!(await ask({ title: "Dela verktygen mellan filmerna?", text: `${st.own ? films(st.own) : "Provfilmen"} får samma verktyg som i dag, men lagrade en gång. Det frigör ungefär ${gb(Math.max(0, st.ownBytes - (st.storeBytes || 45e7)))}. Varje film kontrolleras efteråt, och en film som inte går igenom behåller sina egna. Tar någon minut. Gör inga filmer under tiden.`, ok: "Dela verktygen" }))) return;
      try {
        follow((await api("storage/share", { body: {} })).job);
      } catch (e) {
        toast(e.message);
      }
    });
    box.querySelector("[data-clean]")?.addEventListener("click", async () => {
      if (!(await ask({ title: "Rensa arbetsfilerna?", text: `Stillbilder från granskningen och mellanlagrade filer tas bort i ${films(st.workFilms)} som är klara (${gb(st.workBytes)}). Manus, röst, bilder och färdiga filmer rörs inte.`, ok: "Rensa" }))) return;
      try {
        const r = await api("storage/clean", { body: {} });
        toast(`${gb(r.bytes)} borttaget`);
        lagring(true).catch(() => {});
      } catch (e) {
        toast(e.message);
      }
    });
  };
  lagring().catch((e) => ($("#lagring") && ($("#lagring").innerHTML = `<h2>Minne och lagring</h2><p class="small bad">${esc(e.message)}</p>`)));
  // deleted films and profiles: put back, or remove for good
  const trash = async () => {
    const { items, bytes } = await api("trash");
    const box = $("#trash");
    if (!box) return;
    box.innerHTML = `<h2>Papperskorgen</h2>
      <p class="small muted">Raderade filmer och profiler ligger här tills du tömmer papperskorgen. Ligger något nytt på samma plats nu går posten inte att återställa förrän det har bytt namn.</p>
      ${items.length ? `<div class="small">${items.map((x) => `<div class="spread" style="padding:6px 0;border-top:1px solid var(--line)"><span><b>${esc(x.name)}</b> <span class="muted">${x.kind === "film" ? "film" : "profil"} · raderad ${ago(x.deletedAt)}</span></span><span class="row"><button class="link small" data-restore="${esc(x.entry)}" ${x.exists ? "disabled title=\"Något nytt ligger på samma plats\"" : ""}>Återställ</button><button class="link danger small" data-purge="${esc(x.entry)}">Radera för gott</button></span></div>`).join("")}</div>
        <div class="row" style="margin-top:10px"><button class="danger" data-empty>Töm papperskorgen (${(bytes / 1e6).toFixed(1).replace(".", ",")} MB)</button></div>` : `<p class="small">Papperskorgen är tom.</p>`}`;
    box.querySelectorAll("[data-restore]").forEach((b) => b.addEventListener("click", async () => {
      try {
        const m = await api("trash/restore", { body: { entry: b.dataset.restore } });
        toast(`${m.name} är återställd`);
        state = await api("state");
        settingsPage();
      } catch (e) {
        toast(e.message);
      }
    }));
    box.querySelectorAll("[data-purge]").forEach((b) => b.addEventListener("click", async () => {
      if (await ask({ title: "Radera för gott?", text: "Det går inte att ångra.", ok: "Radera för gott" })) api("trash/empty", { body: { entry: b.dataset.purge } }).then(trash, (e) => toast(e.message));
    }));
    box.querySelector("[data-empty]")?.addEventListener("click", async () => {
      if (await ask({ title: "Töm papperskorgen?", text: `${items.length} ${items.length === 1 ? "post" : "poster"} raderas för gott. Det går inte att ångra.`, ok: "Töm" })) api("trash/empty", { body: {} }).then(trash, (e) => toast(e.message));
    });
  };
  trash().catch((e) => toast(e.message));
  $("[data-quit]").addEventListener("click", async () => {
    if (!(await ask({ title: "Avsluta Infofilm?", text: "Pågående jobb avbryts.", ok: "Avsluta" }))) return;
    await api("quit", { body: {} }).catch(() => {});
    app.innerHTML = `<div class="panel pad"><h2>Infofilm är avslutad</h2><p class="muted">Starta igen från Dock.</p></div>`;
  });
  $("#setf").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target).entries());
    const keys = {};
    for (const k of ["ELEVENLABS_API_KEY", "OPENROUTER_API_KEY"]) if (fd[k]) keys[k] = fd[k];
    try {
      await api("settings", { body: { filmsDir: fd.filmsDir, profilesDir: fd.profilesDir, browserExecutable: fd.browserExecutable, keys } });
      toast("Sparat");
      route();
    } catch (err) {
      toast(err.message);
    }
  });
}

route();
