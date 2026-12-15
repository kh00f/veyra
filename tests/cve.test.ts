import test from "node:test";
import assert from "node:assert/strict";
import { getCve, parseCveIndex } from "../src/knowledge/cve.ts";

test("CVE index parser accepts valid rows and drops malformed or unsafe rows", () => {
  const entries = parseCveIndex({
    entries: [
      {
        id: "CVE-2026-12345",
        title: "Example vulnerability",
        severity: "High",
        score: 8.1,
        products: ["example product"],
      },
      {
        id: "../../.env",
        title: "Path traversal",
        severity: "Critical",
        score: 9.8,
        products: [],
      },
      {
        id: "CVE-2026-1234",
        title: "Invalid score",
        severity: "Low",
        score: Number.NaN,
        products: [],
      },
      null,
    ],
  });

  assert.deepEqual(entries, [
    {
      id: "CVE-2026-12345",
      title: "Example vulnerability",
      severity: "High",
      score: 8.1,
      products: ["example product"],
    },
  ]);
  assert.deepEqual(parseCveIndex(null), []);
  assert.deepEqual(parseCveIndex({ entries: {} }), []);
});

test("CVE entry lookup rejects IDs that could escape the entry directory", () => {
  for (const id of ["../.env", "CVE-2026-1234/../../.env", "CVE-2026", " CVE-2026-1234"]) {
    assert.equal(getCve(id), null, `unexpectedly accepted ${id}`);
  }
});
