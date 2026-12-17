const express = require("express");
const { body, param } = require("express-validator");
const validate = require("../middleware/validate");
const { requireAuth, optionalAuth, requireRole } = require("../middleware/auth");
const limits = require("../middleware/placementRateLimit");
const env = require("../config/env");
const { ACCEPTED_TYPES } = require("../utils/placementAudioFormat");
const controller = require("../controllers/placementController");
const evaluator = require("../controllers/placementEvaluatorController");

const router = express.Router();

const EVALUATOR_ROLES = ["evaluator", "administrator", "super_admin"];

// Recordings are the only raw bodies. Other routes keep the JSON parser.
const audioBody = express.raw({ type: ACCEPTED_TYPES, limit: env.placement.maxAudioBytes });

const idParam = param("id").isUUID().withMessage("Invalid attempt id.");

// ----- Learner (public, token-protected per attempt) -----

router.post(
  "/submissions",
  limits.createLimiter,
  optionalAuth,
  [
    body("answers").isObject().withMessage("Send your answers."),
    body("name").trim().isLength({ min: 2, max: 120 }).withMessage("Enter your full name."),
    body("email").trim().isEmail().withMessage("Enter a valid email address.").isLength({ max: 190 }),
    body("writing").optional({ values: "falsy" }).isObject(),
    body("writing.A").optional({ values: "falsy" }).isString().isLength({ max: 5000 }).withMessage("Task A is too long."),
    body("writing.B").optional({ values: "falsy" }).isString().isLength({ max: 5000 }).withMessage("Task B is too long."),
    body("notes").optional({ values: "falsy" }).isString().isLength({ max: 5000 }).withMessage("Notes are too long."),
    body("locale").optional({ values: "falsy" }).isString().isLength({ max: 10 }),
  ],
  validate,
  controller.create
);

router.get("/submissions/:id/status", optionalAuth, [idParam], validate, controller.status);

router.post(
  "/submissions/:id/audio/:part/:turn",
  limits.uploadLimiter,
  optionalAuth,
  [idParam, param("part").isIn(["A", "B", "C", "C1"]), param("turn").isInt({ min: 1, max: 3 })],
  validate,
  audioBody,
  controller.uploadAudio
);

router.post(
  "/submissions/:id/finalize",
  limits.finalizeLimiter,
  optionalAuth,
  [idParam, body("speakingLog").isArray({ min: 9, max: 9 }).withMessage("Send the full speaking log.")],
  validate,
  controller.finalize
);

router.get("/submissions/:id/c1", optionalAuth, [idParam], validate, controller.c1Content);
router.post(
  "/submissions/:id/c1",
  limits.c1Limiter,
  optionalAuth,
  [idParam, body("writing").isString().isLength({ max: 1000 }).withMessage("Write your answer.")],
  validate,
  controller.c1Submit
);

// ----- Student (signed in; own finalized reports only) -----

router.get("/reports/mine", requireAuth, evaluator.myReports);
router.get("/reports/:id/pdf", requireAuth, [idParam], validate, evaluator.myReportPdf);

// ----- Evaluator and administrator (signed in, role-checked) -----

const reviewers = [requireAuth, requireRole(...EVALUATOR_ROLES)];

router.get("/admin/submissions", reviewers, evaluator.list);
router.get("/admin/submissions/:id", reviewers, [idParam], validate, evaluator.detail);
router.get(
  "/admin/submissions/:id/audio/:part/:turn",
  reviewers,
  [idParam, param("part").isIn(["A", "B", "C", "C1"]), param("turn").isInt({ min: 1, max: 3 })],
  validate,
  evaluator.streamAudio
);
router.patch("/admin/submissions/:id/review", reviewers, [idParam], validate, evaluator.saveReview);
router.post("/admin/submissions/:id/finalize", reviewers, [idParam], validate, evaluator.finalizeReview);
router.get("/admin/submissions/:id/report.pdf", reviewers, [idParam], validate, evaluator.reportPdf);

module.exports = router;
