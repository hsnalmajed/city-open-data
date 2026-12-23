// Landscape photos taken near each city of cities.json, from Wikimedia
// Commons by location, with author and licence. Candidates only: a person
// looks at the contact sheets before anything is used.
//
//   node nature.mjs collect [--max 60] [--only a,b] [--redo]  → data/nature/<slug>.json
//   node nature.mjs sheets --only a,b                         → sheets/n-<slug>.jpg
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const UA = "city-open-data/1.0 (+https://github.com/hsnalmajed/city-open-data)";
const fold = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const arg = (n) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : undefined);
const only = new Set((arg("--only") ?? "").split(",").filter(Boolean));
const cities = JSON.parse(readFileSync("cities.json", "utf8")).filter((c) => !only.size || only.has(c.slug));
const DIR = "data/nature";

const unesc = (s) => {
    try {
        return decodeURIComponent(s);
    }
    catch {
        return s;
    }
};
const BAD_TITLE = /(interior|inside|innen|indoor|altar|nave|ceiling|dome interior|mihrab|minbar|church|cathedral|chapel|mosque|masjid|cami|synagogue|museum|exhibit|statue|sculpture|bust|plaque|inscription|grave|tomb|cemetery|flag|metro|station|bus|train|tram|car |cars|airport|aircraft|portrait|people|crowd|map|logo|sign|night|iss\d|view of earth|space station|astronaut|bird|dove|insect|butterfly|moth|dragonfly|frog|lizard|gecko|snake|beetle|spider|fish|coral|flower|orchid|fungi|mushroom|specimen|fauna|flora|animalia|plantae|shark|elephant|loxodonta|giraffe|monkey|baboon|fruit|prickly pear|fig at|pomegranate|apple at|food|dish|road,|street sign|traffic)/;
const SIG_BAD = /(interior|inside|indoor|portrait|people|crowd|map|logo|night|food|dish|specimen|herbarium)/;
const NATURE_CATS = /(landscape|mountain|beach|coast|sea|lake|river|waterfall|valley|desert|dune|island|bay|forest|park|garden|canyon|cliff|wadi|oasis|tea plantation|rice terrace|sunset|sunrise|panorama|view|skyline|old town|harbour|harbor|port)/;
const MAX_NATURE = 25;
async function commonsJson(url) {
    for (let attempt = 0;; attempt++) {
        try {
            const res = await fetch(url, { headers: { "User-Agent": UA } });
            const body = (await res.json());
            if (res.ok && !body.error)
                return body;
            if (attempt >= 4)
                throw new Error(`Commons ${res.status} ${body.error?.code ?? ""}`);
        }
        catch (e) {
            if (attempt >= 4)
                throw e;
        }
        await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
    }
}
async function commonsNear(city, centre, spots, known) {
    const points = [
        { y: centre.lat, x: centre.lon },
        ...spots.map(([y, x]) => ({ y, x })),
    ];
    const files = new Map();
    const sig = new Set();
    for (const cat of known) {
        const url = new URL("https://commons.wikimedia.org/w/api.php");
        const search = cat.startsWith("search:");
        url.search = new URLSearchParams(search
            ? { action: "query", format: "json", formatversion: "2", list: "search", srsearch: cat.slice(7), srnamespace: "6", srlimit: "100" }
            : { action: "query", format: "json", formatversion: "2", list: "categorymembers", cmtitle: cat, cmtype: "file", cmlimit: "200" }).toString();
        try {
            const body = (await commonsJson(url));
            const found = body.query?.categorymembers ?? body.query?.search ?? [];
            console.log(`  known for ${cat}: ${found.length} files`);
            for (const m of found) {
                if (/\.(jpe?g)$/i.test(m.title) && !BAD_TITLE.test(fold(m.title))) {
                    sig.add(m.title);
                    if (!files.has(m.title))
                        files.set(m.title, { y: centre.lat, x: centre.lon });
                }
            }
        }
        catch {
        }
        await new Promise((r) => setTimeout(r, 300));
    }
    for (const pt of points) {
        const url = new URL("https://commons.wikimedia.org/w/api.php");
        url.search = new URLSearchParams({
            action: "query",
            format: "json",
            formatversion: "2",
            list: "geosearch",
            gscoord: `${pt.y}|${pt.x}`,
            gsradius: "10000",
            gsnamespace: "6",
            gslimit: "500",
        }).toString();
        try {
            const body = (await commonsJson(url));
            for (const g of body.query?.geosearch ?? []) {
                if (/\.(jpe?g)$/i.test(g.title) && !BAD_TITLE.test(fold(g.title)))
                    files.set(g.title, { y: g.lat, x: g.lon });
            }
        }
        catch {
        }
        await new Promise((r) => setTimeout(r, 300));
    }
    const hits = [];
    const titles = [...files.keys()];
    for (let i = 0; i < titles.length; i += 50) {
        const part = titles.slice(i, i + 50);
        const url = new URL("https://commons.wikimedia.org/w/api.php");
        url.search = new URLSearchParams({
            action: "query",
            format: "json",
            formatversion: "2",
            prop: "imageinfo",
            iiprop: "size|url|extmetadata",
            iiextmetadatafilter: "Artist|LicenseShortName|Categories",
            titles: part.join("|"),
        }).toString();
        try {
            const body = (await commonsJson(url));
            for (const p of body.query?.pages ?? []) {
                const ii = p.imageinfo?.[0];
                const isSig = sig.has(p.title);
                if (!ii || ii.width < (isSig ? 1200 : 1600) || ii.width < ii.height * 1.2)
                    continue;
                const cats = fold(ii.extmetadata?.Categories?.value ?? "");
                const q = cats.includes("featured pictures") ? 3 : cats.includes("quality images") ? 2 : cats.includes("valued images") ? 1 : 0;
                const cleanCats = cats.replace(/quality images[^|]*|featured pictures[^|]*|valued images[^|]*/g, "");
                if (isSig ? SIG_BAD.test(cleanCats) : BAD_TITLE.test(cleanCats))
                    continue;
                const nat = NATURE_CATS.test(cats + " " + fold(p.title));
                if (!isSig && !q && (!nat || ii.width < 2400))
                    continue;
                let o = "";
                try {
                    o = decodeURIComponent((ii.url.split("/wikipedia/commons/")[1] ?? "").split("?")[0]);
                }
                catch {
                    continue;
                }
                if (!o)
                    continue;
                const md = ii.extmetadata ?? {};
                const artist = (md.Artist?.value ?? "").replace(/<[^>]+>/g, "").trim().slice(0, 60);
                const pos = files.get(p.title);
                hits.push({
                    k: "n",
                    s: "c",
                    o,
                    w: ii.width,
                    an: city.an,
                    en: city.en,
                    y: pos.y,
                    x: pos.x,
                    c: [artist, md.LicenseShortName?.value].filter(Boolean).join(" · ") || undefined,
                    q,
                    nat,
                    sig: isSig,
                });
            }
        }
        catch {
        }
        await new Promise((r) => setTimeout(r, 300));
    }
    const series = new Set();
    const once = hits.filter((h) => {
        const key = fold(unesc(h.o.split("/").pop() ?? ""))
            .replace(/\.[a-z]+$/, "")
            .replace(/[\s_-]*(\(\d+\)|\d{2,})[\s_)-]*$/g, "")
            .replace(/\d+$/, "");
        if (series.has(key))
            return false;
        series.add(key);
        return true;
    });
    return once
        .sort((a, b) => Number(b.sig) - Number(a.sig) || Number(b.nat) - Number(a.nat) || b.q - a.q)
        .slice(0, MAX_NATURE)
        .map((h) => {
        const p = { ...h };
        delete p.q;
        delete p.sig;
        delete p.nat;
        return p;
    });
}

async function collectNature() {
  mkdirSync(DIR, { recursive: true });
  const redo = process.argv.includes("--redo");
  const todo = cities.filter((c) => redo || !existsSync(`${DIR}/${c.slug}.json`)).slice(0, Number(arg("--max") ?? 60));
  const fresh = [];
  for (const c of todo) {
    try {
      const found = await commonsNear({ an: c.ar, en: c.en }, { lat: c.lat, lon: c.lon }, c.spots ?? [], c.known ?? []);
      writeFileSync(`${DIR}/${c.slug}.json`, JSON.stringify(found));
      console.log(`${c.slug}: ${found.length}`);
      if (found.length) fresh.push(c.slug);
    } catch (e) {
      console.log(`${c.slug}: skipped (${e.message})`);
    }
  }
  mkdirSync("sheets", { recursive: true });
  writeFileSync("sheets/new.txt", fresh.join(","));
  console.log(`collected ${fresh.length}; left ${cities.filter((c) => !existsSync(`${DIR}/${c.slug}.json`)).length}`);
}


function thumb(p) {
  const file = p.o.split("/").slice(2).join("/");
  return `https://upload.wikimedia.org/wikipedia/commons/thumb/${p.o}/330px-${file}`;
}

async function sheets() {
  const sharp = (await import("sharp")).default;
  mkdirSync("sheets", { recursive: true });
  const [W, H, PER_ROW, GAP] = [200, 133, 8, 4];
  const esc = (s) => s.replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[ch]);
  for (const c of cities) {
    const file = `${DIR}/${c.slug}.json`;
    const all = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
    if (!all.length) continue;
    const width = PER_ROW * (W + GAP) + GAP;
    const height = 34 + Math.ceil(all.length / PER_ROW) * (H + 22);
    const layers = [];
    let svg = `<text x="6" y="24" font-size="20" font-weight="bold" font-family="sans-serif">${esc(c.slug)} — ${all.length} nature</text>`;
    for (const [j, p] of all.entries()) {
      const x = GAP + (j % PER_ROW) * (W + GAP);
      const y = 34 + Math.floor(j / PER_ROW) * (H + 22);
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await fetch(thumb(p), { headers: { "User-Agent": UA } });
          if (!res.ok) throw new Error(String(res.status));
          layers.push({ input: await sharp(Buffer.from(await res.arrayBuffer())).resize(W, H, { fit: "cover" }).jpeg().toBuffer(), left: x, top: y });
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        }
      }
      // One at a time with a pause: Wikimedia refuses bursts.
      await new Promise((r) => setTimeout(r, 250));
      const tag = `n${j + 1}`;
      svg += `<rect x="${x}" y="${y}" width="${tag.length * 11 + 6}" height="22" fill="#070"/><text x="${x + 3}" y="${y + 17}" font-size="16" font-weight="bold" fill="#ff0" font-family="sans-serif">${tag}</text>`;
    }
    layers.push({ input: Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${svg}</svg>`), left: 0, top: 0 });
    await sharp({ create: { width, height, channels: 3, background: "#fff" } }).composite(layers).jpeg({ quality: 70 }).toFile(`sheets/n-${c.slug}.jpg`);
  }
}

const run = { collect: collectNature, sheets }[process.argv[2]];
if (!run) throw new Error("collect | sheets");
await run();
