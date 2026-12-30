import assert from "node:assert/strict";
import { test } from "node:test";

import {
  EventStore,
  TsvParser,
  releaseFromFileName,
  releaseProblem,
  releaseRangeText,
} from "../js/tsv.js";

function parse(chunks) {
  const rows = [];
  const parser = new TsvParser((r) => rows.push(r));
  for (const c of chunks) parser.push(c);
  parser.end();
  return rows;
}

test("quoted fields keep tabs out and line breaks in", () => {
  const text = '"a"\t"b"\n1\t"two\nlines"\n\t"x"\n';
  assert.deepEqual(parse([text]), [
    ["a", "b"],
    ["1", "two\nlines"],
    ["", "x"],
  ]);
});

test("chunk boundaries anywhere give the same rows", () => {
  const text = '"h1"\t"h2"\n12\t"quoted\ttext"\n3.5\t""\n';
  const whole = parse([text]);
  for (let i = 1; i < text.length; i++) {
    assert.deepEqual(parse([text.slice(0, i), text.slice(i)]), whole);
  }
});

test("a missing final newline still ends the row", () => {
  assert.deepEqual(parse(['"a"\n1']), [["a"], ["1"]]);
});

const HEADER = [
  "authoritative_event_id",
  "authoritative_date_start",
  "authoritative_location",
  "article_journal",
  "event_id",
  "event_excerpt",
  "type",
  "type_normalized",
  "actor",
  "actor_mention_id",
  "actor_kind",
  "authoritative_actor",
  "authoritative_actor_id",
  "authoritative_actor_kind",
];

function store(rows) {
  const s = new EventStore(HEADER);
  for (const r of rows) s.add(r);
  return s.finish();
}

test("a row is a gathering, split into reports and their actor mentions", () => {
  const events = store([
    [
      "7", "1890-05-01", "Malmö", "Arbetet | DN", "70 | 71", "text a | text b",
      "demonstrationsmöte | möte", "demonstration | möte",
      "Folket; Talare | ", "1; 2 | ", "group; person | ",
      "folket; Talare", "9; 10", "group; person",
    ],
    ["", "", "", "GHT", "80", "internal", "möte", "möte", "", "", "", "", "", ""],
    ["5", "1880-01-02", "Lund", "DN", "50", "c", "folkmöte", "", "Arbetare", "3", "group", "", "", ""],
  ]);
  assert.deepEqual(
    events.map((e) => e.key),
    ["g5", "g7", "r80"],
  );
  const g7 = events[1];
  assert.deepEqual(
    g7.reports.map((r) => [r.eventId, r.journal, r.excerpt, r.type]),
    [
      [70, "Arbetet", "text a", "demonstrationsmöte"],
      [71, "DN", "text b", "möte"],
    ],
  );
  assert.deepEqual(
    g7.reports[0].actors.map((a) => [a.id, a.name, a.kind]),
    [
      [1, "Folket", "group"],
      [2, "Talare", "person"],
    ],
  );
  assert.deepEqual(g7.reports[1].actors, []);
  assert.deepEqual(
    g7.actors.map((a) => [a.id, a.name, a.kind]),
    [
      [9, "folket", "group"],
      [10, "Talare", "person"],
    ],
  );
  assert.deepEqual(g7.types, ["demonstration", "möte"]);
  assert.deepEqual(g7.journals, ["Arbetet", "DN"]);
  assert.equal(g7.year, 1890);
  assert.ok(g7.haystack.includes("malmö"));
  assert.ok(g7.haystack.includes("talare"));
  assert.equal(events[2].aeId, null);
  assert.deepEqual(events[0].types, ["folkmöte"]);
  assert.equal(events[0].reports[0].actors[0].id, 3);
});

test("a file without the id columns is refused", () => {
  assert.throws(() => new EventStore(["a", "b"]), /not an elsa export/);
});

test("a file in the older one-row-per-actor format is refused", () => {
  assert.throws(
    () => new EventStore(["authoritative_event_id", "event_id", "actor_id"]),
    /older export format/,
  );
});

test("release tag from the file name", () => {
  assert.equal(
    releaseFromFileName("elsa_export_2026-11-11_w_prerelease.tsv.zip"),
    "data-export-2026-11-11",
  );
  assert.equal(releaseFromFileName("other.tsv"), null);
});

test("only releases in the page's range are read", () => {
  const upTo = { from: null, to: "data-export-2026-11-11" };
  assert.equal(releaseProblem("data-export-2026-11-11", upTo), null);
  assert.equal(releaseProblem("data-export-2026-11-07", upTo), null);
  assert.match(
    releaseProblem("data-export-2026-12-05", upTo),
    /from data-export-2026-12-05.*up to data-export-2026-11-11/,
  );
  const onward = { from: "data-export-2026-12-05", to: null };
  assert.match(releaseProblem("data-export-2026-11-11", onward), /or later/);
  assert.equal(releaseProblem("data-export-2026-12-05", onward), null);
  assert.equal(releaseProblem(null, onward), null);
  assert.equal(releaseRangeText({ from: null, to: null }), "from any release");
});
