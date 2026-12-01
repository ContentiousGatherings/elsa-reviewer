// The page's version: shown in the footer and written into every report.
// Keep it equal to "version" in package.json (a test checks this).
export const VERSION = "0.1.0";

// The elsa export releases this version can read, oldest and newest
// (null = no limit). Set "to" when a later release changes the format;
// the version that reads the new format sets "from".
export const RELEASES = { from: null, to: "data-export-2026-11-11" };
