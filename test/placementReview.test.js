const test = require("node:test");
const assert = require("node:assert/strict");
const {
  rubricScore,
  startingUnit,
  parseReviewPatch,
  mergeReview,
  missingForFinal,
  computeResult,
} = require("../src/utils/placementReview");
const { PLACEMENT_SECTIONS } = require("../src/data/placementAnswerKeys");
const { BRANCH_IDS, PART_B_EVIDENCE, C1_CHECK } = require("../src/data/placementSpeakingBranches");

const sections = { "01": { points: 10, max: 10 }, "02": { points: 10, max: 10 }, "03": { points: 10, max: 10 }, "04": { points: 10, max: 10 } };

test("rubric: five criteria 0–3 summed and doubled to /30", () => {
  assert.equal(rubricScore([3, 3, 3, 3, 3]), 30);
  assert.equal(rubricScore([1, 2, 0, 1, 2]), 12);
  assert.throws(() => rubricScore([4, 0, 0, 0, 0]), RangeError);
  assert.throws(() => rubricScore([1, 1, 1, 1]), RangeError);
});

test("starting unit bands match Master spec section 7", () => {
  assert.equal(startingUnit(0).unit, 1);
  assert.equal(startingUnit(25).unit, 8);
  assert.equal(startingUnit(45).unit, 14);
  assert.equal(startingUnit(65).unit, 19);
  assert.equal(startingUnit(85).unit, 23);
  assert.equal(startingUnit(101), null);
});

test("writing and speaking ratings are checked on the server", () => {
  assert.throws(() => parseReviewPatch({ writing: { ratings: [1, 1, 1, 1, 9] } }), /five ratings/);
  assert.throws(() => parseReviewPatch({ speaking: { ratings: "3,3,3,3,3" } }), /five ratings/);
  assert.deepEqual(parseReviewPatch({ writing: { ratings: [2, 2, 2, 2, 2] } }), { writing: { ratings: [2, 2, 2, 2, 2] } });
});

test("branches accept only approved ids for their part", () => {
  assert.throws(() => parseReviewPatch({ speaking: { branches: { B: ["branch_9"] } } }), /unknown/);
  assert.throws(() => parseReviewPatch({ speaking: { branches: { B: ["branch_1", "branch_1"] } } }), /repeated/);
  assert.throws(() => parseReviewPatch({ speaking: { branches: { B: ["standard", "branch_2"] } } }), /cannot be combined/);
  assert.throws(() => parseReviewPatch({ speaking: { branches: { B: [] } } }), /at least one/);
  assert.throws(() => parseReviewPatch({ speaking: { branches: { C: ["branch_1"] } } }), /unknown/);
  const ok = parseReviewPatch({ speaking: { branches: { B: ["branch_1", "branch_3"], C: ["hybrid"] } } });
  assert.deepEqual(ok.speaking.branches, { B: ["branch_1", "branch_3"], C: ["hybrid"] });
});

test("Part B evidence keeps only the four approved items", () => {
  const ok = parseReviewPatch({ speaking: { partBEvidence: { conflictExplained: true, invented: true, changeRequested: "yes" } } });
  assert.deepEqual(ok.speaking.partBEvidence, { conflictExplained: true, changeRequested: false });
  assert.equal(PART_B_EVIDENCE.length, 4);
});

test("the approved branch lists match the spec", () => {
  assert.deepEqual(BRANCH_IDS.B, ["standard", "branch_1", "branch_2", "branch_3", "branch_4"]);
  assert.deepEqual(BRANCH_IDS.C, ["standard", "one_long_class", "no_preference", "hybrid", "time_remains"]);
  assert.equal(C1_CHECK.followUps.length, 3);
  assert.equal(C1_CHECK.notes.length, 2);
});

test("merging a partial save keeps fields the evaluator did not touch", () => {
  const first = mergeReview({}, parseReviewPatch({ writing: { ratings: [3, 3, 3, 3, 3] }, comments: "Good work" }));
  const second = mergeReview(first, parseReviewPatch({ speaking: { branches: { B: ["branch_2"] } } }));
  assert.deepEqual(second.writing.ratings, [3, 3, 3, 3, 3]);
  assert.equal(second.comments, "Good work");
  assert.deepEqual(second.speaking.branches, { B: ["branch_2"] });
});

test("finalization lists what is still missing", () => {
  const missing = missingForFinal({}, 30);
  assert.ok(missing.includes("writing ratings"));
  assert.ok(missing.includes("speaking ratings"));
  assert.ok(missing.includes("Part B branch"));
  assert.ok(missing.includes("Part C branch"));
  assert.ok(missing.includes("evaluator comments"));
});

test("a score of 85 or more needs a C1 decision before finalization", () => {
  const review = {
    writing: { ratings: [3, 3, 3, 3, 3] },
    speaking: { ratings: [3, 3, 3, 3, 3], branches: { B: ["standard"], C: ["standard"] } },
    comments: "Strong.",
  };
  // 40 auto + 30 writing + 30 speaking = 100
  const withReport = { ...review, report: { strengths: "Good", firstGoal: "Read daily" } };
  assert.deepEqual(missingForFinal(withReport, 40), ["C1 decision (score 85–100)"]);
  assert.deepEqual(missingForFinal({ ...withReport, c1: { decision: "unit_23" } }, 40), []);
  // Below 85 the C1 decision is not required.
  assert.deepEqual(missingForFinal({ ...review, report: { strengths: "Good", firstGoal: "Read daily" } }, 10), []);
});

test("computeResult totals the sections and applies the C1 decision", () => {
  const review = {
    writing: { ratings: [3, 3, 3, 3, 3] },
    speaking: { ratings: [3, 3, 3, 3, 3], branches: { B: ["standard"], C: ["standard"] } },
    c1: { decision: "unit_19" },
  };
  const result = computeResult({ sections, autoPoints: 40, review });
  assert.equal(result.total, 100);
  assert.equal(result.writing.points, 30);
  assert.equal(result.speaking.points, 30);
  assert.equal(result.unit, 19);
  assert.equal(result.c1Decision, "unit_19");

  const low = computeResult({ sections, autoPoints: 20, review: { ...review, c1: undefined } });
  assert.equal(low.total, 80);
  assert.equal(low.unit, 19);
  assert.equal(low.c1Decision, null);
});

test("auto-graded sections match the report's Grammar/Vocabulary/Reading/Listening breakdown", () => {
  assert.deepEqual(PLACEMENT_SECTIONS.map((s) => s.id), ["01", "02", "03", "04"]);
});
