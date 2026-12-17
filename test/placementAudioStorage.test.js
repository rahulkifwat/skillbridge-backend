const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { createLocalStorage } = require("../src/services/placementAudioStorage");

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "sb-storage-"));
}

test("save writes into a per-submission folder with a generated filename and reports the relative path", async () => {
  const root = path.join(tempRoot(), "speaking");
  const storage = createLocalStorage({ rootDir: root, minFreeBytes: 0 });
  const submissionId = crypto.randomUUID();

  const saved = await storage.save({ submissionId, mimeType: "audio/webm", buffer: Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2]) });

  assert.equal(saved.storageProvider, "local");
  assert.match(saved.relativePath, new RegExp(`^${submissionId}/[0-9a-f-]{36}\\.webm$`));
  assert.equal(saved.sizeBytes, 6);
  assert.ok(fs.existsSync(path.join(root, saved.relativePath)), "file must exist on disk");
  assert.equal(fs.readdirSync(path.join(root, submissionId)).filter((f) => f.endsWith(".partial")).length, 0);
});

test("the directory is created automatically and filenames ignore anything the user supplied", async () => {
  const root = path.join(tempRoot(), "does", "not", "exist");
  const storage = createLocalStorage({ rootDir: root, minFreeBytes: 0 });
  const submissionId = crypto.randomUUID();
  const saved = await storage.save({ submissionId, mimeType: "audio/ogg", buffer: Buffer.from("OggS1234") });
  assert.ok(!saved.relativePath.includes("../"));
  assert.ok(saved.storedFilename.endsWith(".ogg"));
  assert.ok(fs.existsSync(path.join(root, saved.relativePath)));
});

test("keys that try to leave the root are refused", async () => {
  const storage = createLocalStorage({ rootDir: tempRoot(), minFreeBytes: 0 });
  const id = crypto.randomUUID();
  await assert.rejects(() => storage.open(`../${id}/${crypto.randomUUID()}.webm`), /Invalid storage key/);
  await assert.rejects(() => storage.open(`${id}/../../secret.webm`), /Invalid storage key/);
  await assert.rejects(() => storage.open(`${id}/evil.exe`), /Invalid storage key/);
  await assert.rejects(() => storage.remove("not-a-uuid/file.webm"), /Invalid storage key/);
});

test("open returns a stream for a stored recording and null when the file is gone", async () => {
  const storage = createLocalStorage({ rootDir: tempRoot(), minFreeBytes: 0 });
  const submissionId = crypto.randomUUID();
  const saved = await storage.save({ submissionId, mimeType: "audio/mp4", buffer: Buffer.alloc(40, 9) });

  const opened = await storage.open(saved.relativePath);
  assert.equal(opened.sizeBytes, 40);
  opened.stream.destroy();

  await storage.remove(saved.relativePath);
  assert.equal(await storage.open(saved.relativePath), null);
  await storage.remove(saved.relativePath); // removing twice is not an error
});

test("refuses a write when free space is below the configured minimum", async () => {
  const storage = createLocalStorage({ rootDir: tempRoot(), minFreeBytes: Number.MAX_SAFE_INTEGER });
  await assert.rejects(() => storage.check(), (error) => error.status === 507);
  await assert.rejects(
    () => storage.save({ submissionId: crypto.randomUUID(), mimeType: "audio/webm", buffer: Buffer.alloc(4) }),
    (error) => error.status === 507
  );
});

test("check() confirms the directory is writable and reports free space", async () => {
  const root = path.join(tempRoot(), "fresh");
  const storage = createLocalStorage({ rootDir: root, minFreeBytes: 0 });
  const result = await storage.check();
  assert.ok(result.freeBytes > 0);
  assert.ok(fs.existsSync(root));
  assert.equal(fs.readdirSync(root).length, 0, "the write probe must clean up after itself");
});
