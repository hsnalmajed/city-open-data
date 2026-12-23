// Collects places, restaurants or hotel names around each city of cities.json
// from OpenStreetMap, and stores one small file per city.
//
//   node osm.mjs places|restaurants|hotels [--only slug,slug] [--max N]
//
// Polite to a volunteer-run service: one city at a time, a pause between
// cities, each mirror in turn, a busy answer retried after a wait. The city
// fetched longest ago comes first; a city that fails keeps its old file.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
const UA = "city-open-data/1.0 (+https://github.com/hsnalmajed/city-open-data)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const arg = (n) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : undefined);

const WANTED = [
  { tag: "tourism", values: ["attraction", "museum", "gallery", "viewpoint", "zoo", "aquarium", "theme_park"], category: "historic" },
  { tag: "historic", values: ["monument", "memorial", "castle", "fort", "citadel", "palace", "archaeological_site", "ruins", "city_gate", "tomb"], category: "historic" },
  { tag: "leisure", values: ["park", "garden", "water_park"], category: "activity" },
  { tag: "natural", values: ["beach"], category: "activity" },
  { tag: "shop", values: ["mall"], category: "activity" },
  { tag: "amenity", values: ["marketplace"], category: "activity" },
];
const names = (t) => Object.keys(t).filter((k) => k.startsWith("name:")).length;
const round = (n) => Math.round(n * 1e5) / 1e5;
const at = (el) => ({ lat: el.lat ?? el.center?.lat, lon: el.lon ?? el.center?.lon });
const once = (list) => {
  const seen = new Set();
  return list.filter((p) => p && !seen.has(p.i) && seen.add(p.i));
};

function categoryOf(tags) {
  for (const w of WANTED) {
    const v = tags[w.tag];
    if (v && w.values.includes(v)) {
      if (v === "attraction" && tags.religion) return { category: "historic", kind: "place_of_worship" };
      return { category: w.category, kind: v };
    }
  }
  return { category: "place", kind: "attraction" };
}

const KINDS = {
  places: {
    timeout: 120_000,
    // Resort strips spread far along a coast: a city may carry its own radius.
    queries: (c) => {
      const around = `around:${c.r ?? 15000},${c.lat},${c.lon}`;
      return [`[out:json][timeout:60];(\n${WANTED.map((w) => `nwr(${around})["${w.tag}"~"^(${w.values.join("|")})$"]["name"];`).join("\n")}\n);out center;`];
    },
    store: (els) =>
      once(
        els.map((el) => {
          const t = el.tags ?? {};
          const { lat, lon } = at(el);
          if (lat === undefined || lon === undefined || !t.name) return null;
          const { category, kind } = categoryOf(t);
          const rec = { i: `${el.type}/${el.id}`, n: t.name, k: kind, c: category, y: round(lat), x: round(lon), f: names(t) + (t.wikipedia ? 10 : 0) + (t.wikidata ? 5 : 0) };
          if (t["name:en"]) rec.e = t["name:en"];
          if (t["name:ar"]) rec.a = t["name:ar"];
          return rec;
        }),
      )
        .sort((a, b) => b.f - a.f || a.n.localeCompare(b.n))
        .slice(0, 500),
  },
  restaurants: {
    timeout: 150_000,
    queries: (c) => {
      const around = `around:6000,${c.lat},${c.lon}`;
      return [`[out:json][timeout:90];(nwr(${around})["amenity"~"^(restaurant|cafe)$"]["name"];nwr(${around})["amenity"="fast_food"]["name"]["diet:halal"~"^(yes|only)$"];);out center;`];
    },
    store: (els) => {
      const all = once(
        els.map((el) => {
          const t = el.tags ?? {};
          const { lat, lon } = at(el);
          if (lat === undefined || lon === undefined || !t.name) return null;
          const rec = {
            i: `${el.type}/${el.id}`,
            n: t.name,
            y: round(lat),
            x: round(lon),
            f: names(t) + (t.cuisine ? 2 : 0) + (t.website || t["contact:website"] ? 2 : 0) + (t.wikidata ? 5 : 0) + (t.opening_hours ? 1 : 0) + (t.amenity === "restaurant" ? 1 : 0),
          };
          if (t["name:en"] && t["name:en"] !== t.name) rec.e = t["name:en"];
          if (t["name:ar"]) rec.a = t["name:ar"];
          if (t.cuisine) rec.u = t.cuisine.slice(0, 60);
          if (
            ["yes", "only"].includes(t["diet:halal"] ?? "") ||
            ["yes", "only"].includes(t.halal ?? "") ||
            /(^|;)\s*halal\s*(;|$)/i.test(t.cuisine ?? "") ||
            /\bhal[aâ]l\b|حلال|\bhelal\b/i.test(`${t.name} ${t["name:en"] ?? ""}`)
          )
            rec.h = 1;
          return rec;
        }),
      ).sort((a, b) => b.f - a.f);
      // A halal place is never cut by the size limit.
      return [...all.slice(0, 300), ...all.slice(300).filter((r) => r.h === 1).slice(0, 150)];
    },
  },
  hotels: {
    timeout: 200_000,
    // A big city can time out at 25 km: asked again closer in.
    queries: (c) =>
      [25_000, 10_000].map((r) => `[out:json][timeout:180];\nnwr(around:${r},${c.lat},${c.lon})["tourism"~"^(hotel|motel|guest_house|hostel|apartment)$"]["name"];\nout tags center;`),
    /** [name, name:en, name:ar, stars, fame] */
    store: (els) => {
      const seen = new Set();
      const out = [];
      for (const el of els) {
        const t = el.tags ?? {};
        const name = (t.name ?? "").trim();
        if (!name) continue;
        const en = (t["name:en"] ?? "").trim();
        const ar = (t["name:ar"] ?? "").trim();
        const key = `${name}|${en}|${ar}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const s = Number.parseInt(t.stars ?? "", 10);
        out.push([name, en === name ? "" : en, ar === name ? "" : ar, Number.isFinite(s) && s >= 1 && s <= 7 ? s : 0, names(t) + (t.wikidata ? 5 : 0) + (t.website ? 1 : 0)]);
      }
      return out.sort((a, b) => b[3] - a[3] || b[4] - a[4] || a[0].localeCompare(b[0]));
    },
  },
};

async function ask(query, timeout) {
  for (let attempt = 0; attempt < 2; attempt++) {
    for (const url of OVERPASS) {
      try {
        const res = await fetch(url, {
          method: "POST",
          body: `data=${encodeURIComponent(query)}`,
          headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA },
          signal: AbortSignal.timeout(timeout),
        });
        if (res.status === 429 || res.status === 504) {
          await sleep(20_000);
          continue;
        }
        if (!res.ok) continue;
        const json = await res.json();
        // Out of time or memory over there: a cut list, not an answer.
        if (/error/i.test(json.remark ?? "")) continue;
        return json.elements ?? [];
      } catch {
        // Next mirror.
      }
    }
    await sleep(30_000);
  }
  return null;
}

const name = process.argv[2];
const kind = KINDS[name];
if (!kind) throw new Error(Object.keys(KINDS).join(" | "));
const dir = `data/${name}`;
const datesFile = `data/${name}-at.json`;
mkdirSync(dir, { recursive: true });
const dates = existsSync(datesFile) ? JSON.parse(readFileSync(datesFile, "utf8")) : {};
const only = new Set((arg("--only") ?? "").split(",").filter(Boolean));
const cities = JSON.parse(readFileSync("cities.json", "utf8"))
  .filter((c) => !only.size || only.has(c.slug))
  .sort((a, b) => (Date.parse(dates[a.slug] ?? "") || 0) - (Date.parse(dates[b.slug] ?? "") || 0))
  .slice(0, Number(arg("--max") ?? Infinity));
const stopAt = Date.now() + Number(process.env.STOP_AFTER_MIN ?? 300) * 60_000;
const failed = [];
let done = 0;
for (const c of cities) {
  if (Date.now() > stopAt) {
    console.log("time budget reached; the next run goes on from here");
    break;
  }
  let els = null;
  for (const q of kind.queries(c)) if ((els = await ask(q, kind.timeout))) break;
  if (!els) {
    failed.push(c.slug);
    continue;
  }
  const list = kind.store(els);
  writeFileSync(`${dir}/${c.slug}.json`, JSON.stringify(list));
  dates[c.slug] = new Date().toISOString();
  writeFileSync(datesFile, JSON.stringify(Object.fromEntries(Object.entries(dates).sort(([a], [b]) => a.localeCompare(b))), null, 1) + "\n");
  done++;
  console.log(`${c.slug}: ${list.length}`);
  await sleep(2500);
}
console.log(`${done} cities written; failed: ${failed.join(", ") || "none"}`);
if (cities.length && !done) process.exit(1);
