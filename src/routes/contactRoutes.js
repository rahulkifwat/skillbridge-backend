const express = require("express");
const { body } = require("express-validator");
const validate = require("../middleware/validate");
const { requireAuth, requireRole } = require("../middleware/auth");
const contactController = require("../controllers/contactController");
// One source of truth for the "I am a" options: the schema enum.
const { INQUIRY_TYPES } = require("../models/schemas");

const router = express.Router();

router.post(
  "/",
  [
    body("name").trim().isLength({ min: 2, max: 120 }).withMessage("Enter your name."),
    body("email").trim().isEmail().withMessage("Enter a valid email address."),
    body("organization").optional({ values: "falsy" }).trim().isLength({ max: 160 }),
    body("inquiryType").optional({ values: "falsy" }).isIn(INQUIRY_TYPES),
    body("subject").trim().isLength({ min: 2, max: 190 }).withMessage("Enter a subject."),
    body("message").trim().isLength({ min: 10, max: 5000 }).withMessage("Enter your message."),
    body("locale").optional({ values: "falsy" }).trim().isLength({ max: 10 }),
    body("contactRole").optional({ values: "falsy" }).trim().isLength({ max: 120 }),
    body("groupSize").optional({ values: "falsy" }).isInt({ min: 1, max: 100000 }).withMessage("Enter the estimated group size."),
    // Partner inquiries must identify the institution and a reachable contact.
    body("organization").if(body("inquiryType").equals("partner")).trim().notEmpty().withMessage("Enter your institution."),
    body("contactRole").if(body("inquiryType").equals("partner")).trim().notEmpty().withMessage("Enter the contact role."),
    body("groupSize").if(body("inquiryType").equals("partner")).notEmpty().withMessage("Enter the estimated group size."),
  ],
  validate,
  contactController.submit
);

router.get("/", requireAuth, requireRole("administrator", "super_admin"), contactController.list);

module.exports = router;
