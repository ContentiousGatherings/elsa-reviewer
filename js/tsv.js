// Streaming reader for elsa's TSV exports.
//
// Text fields are double-quoted and never contain a quote (the exporter
// turns " into a backtick), so a quote always opens or closes a field and
// line breaks inside quotes belong to the field.

export class TsvParser {
  constructor(onRow) {
    this.onRow = onRow;
    this.field = "";
    this.row = [];
    this.inQuotes = false;
  }

  push(text) {
    const n = text.length;
    let i = 0;
    while (i < n) {
      if (this.inQuotes) {
        const j = text.indexOf('"', i);
        if (j < 0) {
          this.field += text.slice(i);
          return;
        }
        this.field += text.slice(i, j);
        this.inQuotes = false;
        i = j + 1;
        continue;
      }
      const c = text[i];
      if (c === '"') {
        this.inQuotes = true;
        i++;
      } else if (c === "\t") {
        this.endField();
        i++;
      } else if (c === "\n") {
        this.endField();
        this.endRow();
        i++;
      } else if (c === "\r") {
        i++;
      } else {
        let j = i + 1;
        while (j < n && !'\t\n"\r'.includes(text[j])) j++;
        this.field += text.slice(i, j);
        i = j;
      }
    }
  }

  end() {
    if (this.field !== "" || this.row.length) {
      this.endField();
      this.endRow();
    }
  }

  endField() {
    this.row.push(this.field);
    this.field = "";
  }

  endRow() {
    const row = this.row;
    this.row = [];
    if (row.length > 1 || row[0] !== "") this.onRow(row);
  }
}

const int = (v) => (v === "" ? null : Math.trunc(Number(v)));
const num = (v) => (v === "" ? null : Number(v));

// The values of one cell: one per report (" | "), or one per actor
// mention inside a report's part ("; "). The exporter writes | and ; in
// the text as commas, and an empty value keeps its place.
const perReport = (v, n) => (n === 1 ? [v] : v.split(" | "));
const perMention = (v) => (v === "" ? [] : v.split("; "));

// Reads export rows (one gathering each, elsa's "gatherings" layout)
// into gatherings, each with its newspaper reports and each report with
// its actor mentions. Reports that never became a gathering
// (internal-meetings) have a row of their own and stand alone.
export class EventStore {
  constructor(header) {
    this.col = Object.fromEntries(header.map((name, i) => [name, i]));
    for (const name of ["event_id", "authoritative_event_id"]) {
      if (!(name in this.col)) {
        throw new Error("This is not an elsa export file (no " + name + ").");
      }
    }
    // The older one-row-per-actor format would be misread silently.
    if (!("actor_mention_id" in this.col)) {
      throw new Error(
        "this file uses an older export format (releases up to " +
          "data-export-2026-11-11) than this version of the page can read.",
      );
    }
    this.byKey = new Map();
    this.rows = 0;
  }

  get(row, name) {
    const i = this.col[name];
    return i === undefined ? "" : row[i] ?? "";
  }

  add(row) {
    const g = (name) => this.get(row, name);
    this.rows++;
    const aeId = int(g("authoritative_event_id"));
    const eventIds = g("event_id").split(" | ").map(int);
    const key = aeId !== null ? "g" + aeId : "r" + eventIds[0];
    let ev = this.byKey.get(key);
    if (!ev) {
      ev = {
        key,
        aeId,
        dateStart: g("authoritative_date_start"),
        dateEnd: g("authoritative_date_end"),
        place: g("authoritative_location"),
        county: g("authoritative_county"),
        country: g("authoritative_country"),
        lat: num(g("authoritative_latitude")),
        lon: num(g("authoritative_longitude")),
        actors: [],
        reports: new Map(),
      };
      this.byKey.set(key, ev);
    }

    const names = perMention(g("authoritative_actor"));
    const ids = perMention(g("authoritative_actor_id"));
    const kinds = perMention(g("authoritative_actor_kind"));
    names.forEach((name, i) => {
      const id = int(ids[i] ?? "");
      if (!ev.actors.some((a) => a.id === id && a.name === name)) {
        ev.actors.push({ id, name, kind: kinds[i] ?? "" });
      }
    });

    const n = eventIds.length;
    const cols = {};
    const part = (name, i) => {
      cols[name] ??= perReport(g(name), n);
      return cols[name][i] ?? "";
    };
    eventIds.forEach((eventId, i) => {
      if (ev.reports.has(eventId)) return;
      const p = (name) => part(name, i);
      const mentionIds = perMention(p("actor_mention_id"));
      const mentionNames = perMention(p("actor"));
      const mentionKinds = perMention(p("actor_kind"));
      const mentionExcerpts = perMention(p("actor_excerpt"));
      ev.reports.set(eventId, {
        eventId,
        articleId: p("article_id"),
        articleDate: p("article_date").slice(0, 10),
        journal: p("article_journal"),
        excerpt: p("event_excerpt"),
        reasoning: p("event_reasoning"),
        type: p("type"),
        typeNormalized: p("type_normalized"),
        typeExcerpt: p("type_excerpt"),
        time: p("time"),
        timeExcerpt: p("time_excerpt"),
        timeNormalized: p("time_normalized").slice(0, 10),
        location: p("location"),
        locationTown: p("location_town"),
        locationVenue: p("location_venue"),
        locationExcerpt: p("location_excerpt"),
        locationCountry: p("location_country_normalized") || p("location_country"),
        actors: mentionIds.map((id, j) => ({
          id: int(id),
          name: mentionNames[j] ?? "",
          kind: mentionKinds[j] ?? "",
          excerpt: mentionExcerpts[j] ?? "",
        })),
      });
    });
  }

  // Plain arrays, sorted by date, with the fields the filters use.
  finish() {
    const events = [];
    for (const ev of this.byKey.values()) {
      const reports = [...ev.reports.values()].sort((a, b) => a.eventId - b.eventId);
      const date =
        ev.dateStart || reports.find((r) => r.timeNormalized)?.timeNormalized;
      const types = [
        ...new Set(reports.map((r) => r.typeNormalized || r.type).filter(Boolean)),
      ];
      const journals = [
        ...new Set(reports.map((r) => r.journal).filter(Boolean)),
      ];
      const actors = new Set(ev.actors.map((a) => a.name));
      for (const r of reports) {
        for (const a of r.actors) actors.add(a.name);
      }
      const place = ev.place || reports.find((r) => r.location)?.location || "";
      events.push({
        ...ev,
        reports,
        date: date || "",
        year: date ? Number(date.slice(0, 4)) : null,
        placeShown: place,
        types,
        journals,
        actorNames: [...actors].filter(Boolean),
        haystack: [place, ev.county, ...types, ...journals, ...actors]
          .join(" ")
          .toLowerCase(),
      });
    }
    events.sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
    return events;
  }
}

// "elsa_export_2026-11-11_w_prerelease.tsv.zip" -> "data-export-2026-11-11"
export function releaseFromFileName(name) {
  const m = /elsa_export_(\d{4}-\d{2}-\d{2})/.exec(name || "");
  return m ? "data-export-" + m[1] : null;
}

// The releases a page version reads, in words for the start page.
export function releaseRangeText({ from, to }) {
  if (from && to) return `from ${from} to ${to}`;
  if (from) return `from ${from} or later`;
  if (to) return `up to ${to}`;
  return "from any release";
}

// Why a file from this release can't be read, or null when it can (or
// when the file name doesn't say which release it is).
export function releaseProblem(release, range) {
  if (!release) return null;
  if ((range.from && release < range.from) || (range.to && release > range.to)) {
    return (
      `this file is from ${release}, but this version of the page ` +
      `reads exports ${releaseRangeText(range)}.`
    );
  }
  return null;
}
