// Evaluator and administrator endpoints for placement review, plus the student's own finalized reports.
// Mounted behind requireAuth. Evaluator routes also require an evaluator/admin role (see the route file).
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const store = require("../models/placementSubmissionStore");
const { getStorage } = require("./placementController");
const {
  parseReviewPatch,
  mergeReview,
  missingForFinal,
  computeResult,
} = require("../utils/placementReview");
const { renderPlacementReport } = require("../utils/placementReportPdf");
const { PART_B_BRANCHES, PART_B_EVIDENCE, PART_C_ALTERNATIVES, C1_CHECK } = require("../data/placementSpeakingBranches");

const PAGE_SIZE_MAX = 100;

function toInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

// Never send the token hash, file paths or the stored storage key to the browser.
function evaluatorView(submission) {
  const { tokenHash, ...rest } = submission;
  return rest;
}

function summary(submission) {
  return {
    id: submission.id,
    name: submission.name,
    email: submission.email,
    status: submission.status,
    reviewStatus: submission.reviewStatus,
    autoPoints: submission.autoPoints,
    autoMax: submission.autoMax,
    createdAt: submission.createdAt,
    completedAt: submission.completedAt,
    finalizedAt: submission.finalizedAt,
    hasAccount: Boolean(submission.userId),
  };
}

const list = asyncHandler(async (req, res) => {
  const page = toInt(req.query.page, 1);
  const limit = Math.min(toInt(req.query.limit, 25), PAGE_SIZE_MAX);
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
  const status = ["started", "complete"].includes(req.query.status) ? req.query.status : undefined;
  const reviewStatus = ["unreviewed", "draft", "final"].includes(req.query.reviewStatus) ? req.query.reviewStatus : undefined;

  const { items, total } = await store.listSubmissions({ q, status, reviewStatus, page, limit });
  res.json({ success: true, data: { items: items.map(summary), page, limit, total } });
});

// Full attempt for review. Includes the approved branch guide and C1 content so the evaluator sees the
// exact prompts the learner heard.
const detail = asyncHandler(async (req, res) => {
  const submission = await store.getSubmission(req.params.id);
  if (!submission) throw ApiError.notFound("Placement attempt not found.");
  const audio = await store.listAudio(submission.id);
  res.json({
    success: true,
    data: {
      submission: evaluatorView(submission),
      audio: audio.map((a) => ({
        part: a.part,
        turn: a.turn,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
        originalFilename: a.originalFilename,
        uploadedAt: a.uploadedAt,
      })),
      guide: {
        partB: { branches: PART_B_BRANCHES, evidence: PART_B_EVIDENCE },
        partC: { alternatives: PART_C_ALTERNATIVES },
        c1: C1_CHECK,
      },
    },
  });
});

// Streams one recording. Private: served with no-store, nosniff, and only to evaluator/admin sessions.
const streamAudio = asyncHandler(async (req, res) => {
  const part = String(req.params.part || "");
  const turn = Number(req.params.turn);
  const meta = await store.getAudio(req.params.id, part, turn);
  if (!meta) throw ApiError.notFound("Recording not found.");

  const opened = await getStorage().open(meta.relativePath);
  if (!opened) throw ApiError.notFound("Recording file is missing from storage.");

  res.set({
    "Content-Type": meta.mimeType,
    "Content-Length": String(opened.sizeBytes),
    "Content-Disposition": `inline; filename="${meta.part}${meta.turn}.${meta.storedFilename.split(".").pop()}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  opened.stream.on("error", () => res.destroy());
  opened.stream.pipe(res);
});

// Saves review progress. Partial saves are allowed; finalization checks completeness.
const saveReview = asyncHandler(async (req, res) => {
  const submission = await store.getSubmission(req.params.id);
  if (!submission) throw ApiError.notFound("Placement attempt not found.");
  if (submission.reviewStatus === "final") throw ApiError.conflict("This review is final and can no longer be changed.");

  const patch = parseReviewPatch(req.body);
  const review = mergeReview(submission.review || {}, patch);
  const updated = await store.updateSubmission(submission.id, {
    review,
    reviewStatus: "draft",
    reviewedBy: req.user.id,
  });
  res.json({
    success: true,
    data: { review: updated.review, reviewStatus: updated.reviewStatus, missing: missingForFinal(updated.review, updated.autoPoints) },
  });
});

// Final scoring. Locks the review, computes the starting unit, and makes the report available.
const finalizeReview = asyncHandler(async (req, res) => {
  const submission = await store.getSubmission(req.params.id);
  if (!submission) throw ApiError.notFound("Placement attempt not found.");
  if (submission.reviewStatus === "final") {
    return res.json({ success: true, data: { reviewStatus: "final", result: submission.result } });
  }
  if (submission.status !== "complete") {
    throw ApiError.conflict("The learner has not finished the speaking section yet.");
  }

  const missing = missingForFinal(submission.review || {}, submission.autoPoints);
  if (missing.length) {
    return res.status(409).json({ success: false, message: "The review is not complete.", missing });
  }

  // Master spec: the review date defaults to 30 days after finalization when the evaluator leaves it blank.
  const finalizedAt = new Date();
  const defaultReviewDate = new Date(finalizedAt.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const review = {
    ...(submission.review || {}),
    report: { ...((submission.review && submission.review.report) || {}), reviewDate: (submission.review && submission.review.report && submission.review.report.reviewDate) || defaultReviewDate },
  };
  const result = computeResult({
    sections: submission.sections,
    autoPoints: submission.autoPoints,
    autoMax: submission.autoMax,
    review,
  });
  const updated = await store.updateSubmission(submission.id, {
    reviewStatus: "final",
    review,
    result,
    reviewedBy: req.user.id,
    finalizedAt,
  });
  res.json({ success: true, data: { reviewStatus: updated.reviewStatus, result: updated.result } });
});

// Downloads the finalized report as a PDF (evaluator or administrator).
const reportPdf = asyncHandler(async (req, res) => {
  const submission = await store.getSubmission(req.params.id);
  if (!submission) throw ApiError.notFound("Placement attempt not found.");
  if (submission.reviewStatus !== "final" || !submission.result) {
    throw ApiError.conflict("The report is available after the review is final.");
  }
  const pdf = await renderPlacementReport({ submission, result: submission.result });
  sendPdf(res, pdf, submission.id);
});

// Students can open only their own finalized reports. Matches on the account id stored at intake.
// Lists the signed-in student's own attempts. Scores and the unit appear only after the review is final.
const myReports = asyncHandler(async (req, res) => {
  const { items } = await store.listSubmissions({ userId: req.user.id, page: 1, limit: PAGE_SIZE_MAX });
  res.json({
    success: true,
    data: { items: items.map(studentSummary) },
  });
});

function studentSummary(s) {
  const final = s.reviewStatus === "final" && Boolean(s.result);
  const c1Enabled = Boolean(s.review && s.review.c1 && s.review.c1.enabled);
  return {
    id: s.id,
    status: s.status,
    reviewStatus: s.reviewStatus,
    createdAt: s.createdAt,
    completedAt: s.completedAt || null,
    finalizedAt: final ? s.finalizedAt : null,
    cefr: final ? s.result.cefr : null,
    unit: final ? s.result.unit : null,
    unitTitle: final ? s.result.unitTitle : null,
    total: final ? s.result.total : null,
    c1: { open: c1Enabled && !s.c1SubmittedAt, submitted: Boolean(s.c1SubmittedAt) },
  };
}

const myReportPdf = asyncHandler(async (req, res) => {
  const submission = await store.getSubmission(req.params.id);
  if (!submission || submission.userId !== req.user.id || submission.reviewStatus !== "final" || !submission.result) {
    throw ApiError.notFound("Report not found.");
  }
  const pdf = await renderPlacementReport({ submission, result: submission.result });
  sendPdf(res, pdf, submission.id);
});

function sendPdf(res, pdf, id) {
  res.set({
    "Content-Type": "application/pdf",
    "Content-Length": String(pdf.length),
    "Content-Disposition": `attachment; filename="SkillBridge-Placement-${id.slice(0, 8)}.pdf"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(pdf);
}

module.exports = { list, detail, streamAudio, saveReview, finalizeReview, reportPdf, myReports, myReportPdf };
