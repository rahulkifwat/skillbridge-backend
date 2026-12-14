const express = require("express");
const { body } = require("express-validator");
const validate = require("../middleware/validate");
const contactController = require("../controllers/contactController");

const router = express.Router();

// Public partnership form. Field names match the English Academy partner form.
router.post(
  "/",
  [
    body("institution").trim().isLength({ min: 2, max: 160 }).withMessage("Enter your institution."),
    body("contactName").trim().isLength({ min: 2, max: 120 }).withMessage("Enter the contact name."),
    body("contactRole").trim().isLength({ min: 2, max: 120 }).withMessage("Enter the contact role."),
    body("institutionalEmail").trim().isEmail().withMessage("Enter a valid institutional email address."),
    body("groupSize").isInt({ min: 1, max: 100000 }).withMessage("Enter the estimated group size."),
    body("phone").optional({ values: "falsy" }).trim().isLength({ max: 30 }).withMessage("Enter a shorter phone number."),
    body("city").optional({ values: "falsy" }).trim().isLength({ max: 120 }).withMessage("Enter a shorter city name."),
    body("locale").optional({ values: "falsy" }).trim().isLength({ max: 10 }),
  ],
  validate,
  contactController.submitPartner
);

module.exports = router;
