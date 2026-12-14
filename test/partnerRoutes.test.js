const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

const contactModel = require("../src/models/contactModel");
const { ContactMessage } = require("../src/models/schemas");
const app = require("../src/app");

const original = { create: contactModel.create, countRecent: contactModel.countRecent };

function restore() {
  contactModel.create = original.create;
  contactModel.countRecent = original.countRecent;
}

function post(server, path, body) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(
      { host: "127.0.0.1", port, path, method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } },
      (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
      }
    );
    req.on("error", reject);
    req.end(data);
  });
}

function withServer(fn) {
  return async () => {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      await fn(server);
    } finally {
      restore();
      await new Promise((resolve) => server.close(resolve));
    }
  };
}

const validPartner = {
  institution: "Colegio Central",
  contactName: "Ana Pérez",
  contactRole: "Rectora",
  institutionalEmail: "ana@school.edu",
  groupSize: 40,
  phone: "+57 300 000 0000",
  city: "Bogotá",
};

test("partner model stores role and group size and does not need a message", () => {
  const doc = new ContactMessage({
    name: "Ana Pérez",
    email: "ana@school.edu",
    organization: "Colegio Central",
    inquiryType: "partner",
    contactRole: "Rectora",
    groupSize: 40,
    subject: "Partnership inquiry",
  });
  assert.equal(doc.validateSync(), undefined);
  assert.equal(doc.groupSize, 40);
  assert.equal(doc.message, null);
});

test("partner model rejects a group size of zero", () => {
  const doc = new ContactMessage({
    name: "Ana", email: "ana@x.co", inquiryType: "partner", subject: "Partnership inquiry", groupSize: 0,
  });
  assert.ok(doc.validateSync().errors.groupSize);
});

test(
  "valid partner request is stored as a partner inquiry",
  withServer(async (server) => {
    let captured = null;
    contactModel.countRecent = async () => 0;
    contactModel.create = async (data) => {
      captured = data;
      return { id: "abc123" };
    };

    const res = await post(server, "/api/partners", validPartner);
    assert.equal(res.status, 201);
    assert.equal(res.body.data.id, "abc123");
    assert.equal(captured.inquiryType, "partner");
    assert.equal(captured.organization, "Colegio Central");
    assert.equal(captured.name, "Ana Pérez");
    assert.equal(captured.email, "ana@school.edu");
    assert.equal(captured.contactRole, "Rectora");
    assert.equal(captured.groupSize, 40);
    assert.equal(captured.phone, "+57 300 000 0000");
    assert.equal(captured.city, "Bogotá");
    assert.equal(captured.subject, "Partnership inquiry");
  })
);

test(
  "invalid partner request returns field errors and stores nothing",
  withServer(async (server) => {
    let created = false;
    contactModel.countRecent = async () => 0;
    contactModel.create = async () => {
      created = true;
      return { id: "x" };
    };

    const res = await post(server, "/api/partners", { ...validPartner, groupSize: 0, institutionalEmail: "bad" });
    assert.equal(res.status, 400);
    assert.ok(res.body.errors.groupSize);
    assert.ok(res.body.errors.institutionalEmail);
    assert.equal(created, false);
  })
);

test(
  "partner request is rate limited per email",
  withServer(async (server) => {
    let created = false;
    contactModel.countRecent = async () => 5;
    contactModel.create = async () => {
      created = true;
      return { id: "x" };
    };

    const res = await post(server, "/api/partners", validPartner);
    assert.equal(res.status, 429);
    assert.equal(created, false);
  })
);
