// Evaluator review: validation, totals, starting unit, and finalization rules.
// Master spec v4: writing and speaking are rubric-scored (five criteria 0–3, summed, times two = /30).
// Sections 01–04 are auto-graded (40). The starting unit is chosen from the total (section 7).
const ApiError = require("./ApiError");
const { BRANCH_IDS, PART_B_EVIDENCE } = require("../data/placementSpeakingBranches");

const STARTING_UNITS = Object.freeze([
  { min: 0, max: 24, cefr: "A1", unit: 1, title: "The English alphabet" },
  { min: 25, max: 44, cefr: "A2", unit: 8, title: "Transportation and travel" },
  { min: 45, max: 64, cefr: "B1", unit: 14, title: "Telling stories and reporting news" },
  { min: 65, max: 84, cefr: "B2", unit: 19, title: "Ideas, evidence, and media" },
  { min: 85, max: 100, cefr: "C1 prep", unit: 23, title: "Advanced argument and synthesis" },
]);

const C1_THRESHOLD = 85;
const C1_DECISIONS = ["unit_23", "unit_19"];
const COMMENTS_MAX = 4000;
const EVIDENCE_MAX = 2000;
const REPORT_TEXT_MAX = 1500;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function badRequest(message) {
  return ApiError.badRequest(message);
}

function isRatingArray(value) {
  return Array.isArray(value) && value.length === 5 && value.every((r) => Number.isInteger(r) && r >= 0 && r <= 3);
}

function rubricScore(ratings) {
  if (!isRatingArray(ratings)) throw new RangeError("Five integer ratings from 0 to 3 are required.");
  return ratings.reduce((sum, r) => sum + r, 0) * 2;
}

function startingUnit(total) {
  return STARTING_UNITS.find((band) => total >= band.min && total <= band.max) || null;
}

// Validates a partial review from the evaluator screen. Only the fields present are returned, so saving
// progress never erases fields the evaluator has not touched yet.
function parseReviewPatch(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw badRequest("Send a review object.");
  }
  const patch = {};

  if (body.writing !== undefined) {
    if (body.writing === null || typeof body.writing !== "object") throw badRequest("writing must be an object.");
    if (body.writing.ratings !== undefined) {
      if (!isRatingArray(body.writing.ratings)) throw badRequest("Writing needs five ratings from 0 to 3.");
      patch.writing = { ratings: body.writing.ratings.slice() };
    }
  }

  if (body.speaking !== undefined) {
    const speaking = body.speaking;
    if (speaking === null || typeof speaking !== "object") throw badRequest("speaking must be an object.");
    const out = {};
    if (speaking.ratings !== undefined) {
      if (!isRatingArray(speaking.ratings)) throw badRequest("Speaking needs five ratings from 0 to 3.");
      out.ratings = speaking.ratings.slice();
    }
    if (speaking.branches !== undefined) {
      if (speaking.branches === null || typeof speaking.branches !== "object") {
        throw badRequest("branches must be an object with keys B and C.");
      }
      out.branches = {};
      for (const part of ["B", "C"]) {
        if (speaking.branches[part] === undefined) continue;
        const list = speaking.branches[part];
        const allowed = BRANCH_IDS[part];
        if (!Array.isArray(list) || list.length === 0 || list.length > allowed.length) {
          throw badRequest(`Part ${part} needs at least one branch.`);
        }
        if (!list.every((id) => allowed.includes(id)) || new Set(list).size !== list.length) {
          throw badRequest(`Part ${part} has an unknown or repeated branch.`);
        }
        if (list.includes("standard") && list.length > 1) {
          throw badRequest(`"standard" cannot be combined with other branches in Part ${part}.`);
        }
        out.branches[part] = list.slice();
      }
    }
    if (speaking.partBEvidence !== undefined) {
      if (speaking.partBEvidence === null || typeof speaking.partBEvidence !== "object") {
        throw badRequest("partBEvidence must be an object.");
      }
      const ids = PART_B_EVIDENCE.map((e) => e.id);
      out.partBEvidence = {};
      for (const id of ids) {
        if (speaking.partBEvidence[id] !== undefined) out.partBEvidence[id] = speaking.partBEvidence[id] === true;
      }
    }
    patch.speaking = out;
  }

  if (body.comments !== undefined) {
    if (typeof body.comments !== "string" || body.comments.length > COMMENTS_MAX) {
      throw badRequest(`Comments must be text up to ${COMMENTS_MAX} characters.`);
    }
    patch.comments = body.comments;
  }

  if (body.report !== undefined) {
    const report = body.report;
    if (report === null || typeof report !== "object") throw badRequest("report must be an object.");
    const out = {};
    for (const key of ["strengths", "firstGoal"]) {
      if (report[key] !== undefined) {
        if (typeof report[key] !== "string" || report[key].length > REPORT_TEXT_MAX) {
          throw badRequest(`${key} must be text up to ${REPORT_TEXT_MAX} characters.`);
        }
        out[key] = report[key];
      }
    }
    if (report.reviewDate !== undefined) {
      if (report.reviewDate !== null && (typeof report.reviewDate !== "string" || !DATE_PATTERN.test(report.reviewDate) || Number.isNaN(Date.parse(report.reviewDate)))) {
        throw badRequest("reviewDate must be a date (YYYY-MM-DD).");
      }
      out.reviewDate = report.reviewDate;
    }
    patch.report = out;
  }

  if (body.c1 !== undefined) {
    const c1 = body.c1;
    if (c1 === null || typeof c1 !== "object") throw badRequest("c1 must be an object.");
    const out = {};
    if (c1.enabled !== undefined) {
      if (typeof c1.enabled !== "boolean") throw badRequest("c1.enabled must be true or false.");
      out.enabled = c1.enabled;
    }
    if (c1.decision !== undefined) {
      if (c1.decision !== null && !C1_DECISIONS.includes(c1.decision)) {
        throw badRequest("c1.decision must be unit_23, unit_19 or null.");
      }
      out.decision = c1.decision;
    }
    if (c1.evidence !== undefined) {
      if (typeof c1.evidence !== "string" || c1.evidence.length > EVIDENCE_MAX) {
        throw badRequest(`C1 evidence must be text up to ${EVIDENCE_MAX} characters.`);
      }
      out.evidence = c1.evidence;
    }
    patch.c1 = out;
  }

  return patch;
}

// Merges a validated patch into the stored review without dropping the parts it does not mention.
function mergeReview(current = {}, patch) {
  const next = { ...current };
  if (patch.writing) next.writing = { ...(current.writing || {}), ...patch.writing };
  if (patch.speaking) {
    const prev = current.speaking || {};
    next.speaking = {
      ...prev,
      ...patch.speaking,
      branches: { ...(prev.branches || {}), ...(patch.speaking.branches || {}) },
      partBEvidence: { ...(prev.partBEvidence || {}), ...(patch.speaking.partBEvidence || {}) },
    };
  }
  if (patch.comments !== undefined) next.comments = patch.comments;
  if (patch.c1) next.c1 = { ...(current.c1 || {}), ...patch.c1 };
  if (patch.report) next.report = { ...(current.report || {}), ...patch.report };
  return next;
}

// What is still missing before the review can be finalized. An empty list means it can be finalized.
function missingForFinal(review = {}, autoPoints) {
  const missing = [];
  if (!review.writing || !isRatingArray(review.writing.ratings)) missing.push("writing ratings");
  if (!review.speaking || !isRatingArray(review.speaking.ratings)) missing.push("speaking ratings");
  if (!review.speaking || !review.speaking.branches || !review.speaking.branches.B) missing.push("Part B branch");
  if (!review.speaking || !review.speaking.branches || !review.speaking.branches.C) missing.push("Part C branch");
  if (!review.comments || !review.comments.trim()) missing.push("evaluator comments");
  if (!review.report || !review.report.strengths || !review.report.strengths.trim()) missing.push("what the learner already does well");
  if (!review.report || !review.report.firstGoal || !review.report.firstGoal.trim()) missing.push("first practice goal");

  const total = autoPoints + (isRatingArray(review.writing?.ratings) ? rubricScore(review.writing.ratings) : 0)
    + (isRatingArray(review.speaking?.ratings) ? rubricScore(review.speaking.ratings) : 0);
  if (total >= C1_THRESHOLD && !(review.c1 && C1_DECISIONS.includes(review.c1.decision))) {
    missing.push("C1 decision (score 85–100)");
  }
  return missing;
}

// The final result shown on the report. Only call once missingForFinal() is empty.
function computeResult({ answers: _answers, sections = {}, autoPoints, autoMax = 40, review }) {
  const writing = rubricScore(review.writing.ratings);
  const speaking = rubricScore(review.speaking.ratings);
  const total = autoPoints + writing + speaking;
  const band = startingUnit(total);
  let unit = band;
  let c1Decision = null;
  if (total >= C1_THRESHOLD && review.c1 && C1_DECISIONS.includes(review.c1.decision)) {
    c1Decision = review.c1.decision;
    unit = startingUnit(total);
    if (c1Decision === "unit_23") unit = { ...band, unit: 23, cefr: "C1 prep", title: "Advanced argument and synthesis" };
    if (c1Decision === "unit_19") unit = { ...band, unit: 19, cefr: "B2", title: "Ideas, evidence, and media" };
  }
  return {
    grammar: sections["01"] ? { points: sections["01"].points, max: sections["01"].max } : null,
    vocabulary: sections["02"] ? { points: sections["02"].points, max: sections["02"].max } : null,
    reading: sections["03"] ? { points: sections["03"].points, max: sections["03"].max } : null,
    listening: sections["04"] ? { points: sections["04"].points, max: sections["04"].max } : null,
    writing: { points: writing, max: 30 },
    speaking: { points: speaking, max: 30 },
    auto: { points: autoPoints, max: autoMax },
    total,
    cefr: unit ? unit.cefr : null,
    unit: unit ? unit.unit : null,
    unitTitle: unit ? unit.title : null,
    c1Decision,
    strengths: review.report?.strengths || "",
    firstGoal: review.report?.firstGoal || "",
    reviewDate: review.report?.reviewDate || null,
  };
}

module.exports = {
  STARTING_UNITS,
  C1_THRESHOLD,
  rubricScore,
  startingUnit,
  parseReviewPatch,
  mergeReview,
  missingForFinal,
  computeResult,
};
