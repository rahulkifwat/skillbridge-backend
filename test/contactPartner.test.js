const test = require("node:test");
const assert = require("node:assert/strict");
const { INQUIRY_TYPES, ContactMessage } = require("../src/models/schemas");

test("contact topics include the English Academy topics and partner", () => {
  for (const type of ["enrollment", "placement_assessment", "payments", "account_access", "partner", "other"]) {
    assert.ok(INQUIRY_TYPES.includes(type), `missing ${type}`);
  }
});

test("contact message stores partner role and group size", () => {
  const doc = new ContactMessage({
    name: "Ana Pérez",
    email: "ana@school.edu",
    organization: "Colegio Central",
    inquiryType: "partner",
    contactRole: "Rectora",
    groupSize: 40,
    subject: "English Academy partnership request",
    message: "Partnership request from Colegio Central.",
  });
  assert.equal(doc.validateSync(), undefined);
  assert.equal(doc.groupSize, 40);
  assert.equal(doc.contactRole, "Rectora");
});

test("contact message rejects an unknown topic", () => {
  const doc = new ContactMessage({
    name: "Ana", email: "ana@x.co", inquiryType: "not-a-topic",
    subject: "Hi", message: "Some message text",
  });
  assert.ok(doc.validateSync().errors.inquiryType);
});
