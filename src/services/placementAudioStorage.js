// Storage for placement speaking recordings.
//
// Callers use only the interface below: save, open, remove, check. The exam, the upload endpoint and the evaluator
// API never touch the disk directly. To move to object storage later, add another provider with the same four
// methods and select it in config/env.js (PLACEMENT_STORAGE). Nothing else changes.
//
// Local disk layout (relative to the upload root, default backend/uploads/placement/speaking):
//   <submissionId>/<random-uuid>.<extension>
// Filenames are generated here. Anything the browser sends as a filename is ignored.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const ApiError = require("../utils/ApiError");
const { extensionFor } = require("../utils/placementAudioFormat");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STORED_NAME = /^[0-9a-f-]{36}\.(webm|ogg|m4a)$/i;

function createLocalStorage({ rootDir, minFreeBytes = 0 }) {
  const root = path.resolve(rootDir);

  // Refuses to write into anything outside the root, even if a stored key were tampered with.
  function resolveInside(relativePath) {
    if (typeof relativePath !== "string") throw new Error("Invalid storage key");
    const [submissionId, storedName, ...rest] = relativePath.split("/");
    if (rest.length || !UUID.test(submissionId || "") || !STORED_NAME.test(storedName || "")) {
      throw new Error("Invalid storage key");
    }
    const absolute = path.resolve(root, submissionId, storedName);
    if (!absolute.startsWith(root + path.sep)) throw new Error("Invalid storage key");
    return absolute;
  }

  async function freeBytes() {
    await fs.promises.mkdir(root, { recursive: true });
    const stats = await fs.promises.statfs(root);
    return Number(stats.bavail) * Number(stats.bsize);
  }

  return {
    provider: "local",
    root,

    // Creates the upload directory if needed and confirms the server can write and has room.
    async check() {
      await fs.promises.mkdir(root, { recursive: true });
      const probe = path.join(root, `.write-test-${crypto.randomUUID()}`);
      try {
        await fs.promises.writeFile(probe, "ok", { flag: "wx" });
      } finally {
        await fs.promises.rm(probe, { force: true });
      }
      const free = await freeBytes();
      if (free < minFreeBytes) {
        throw new ApiError(507, "No hay espacio suficiente para guardar grabaciones. / Not enough storage space to save recordings.");
      }
      return { freeBytes: free };
    },

    // Writes the bytes atomically (temp file, then rename), so a crash never leaves a half-written recording
    // under its final name.
    async save({ submissionId, mimeType, buffer }) {
      if (!UUID.test(String(submissionId || ""))) throw new Error("Invalid submission id");
      const free = await freeBytes();
      if (free < minFreeBytes + buffer.length) {
        throw new ApiError(507, "No hay espacio suficiente para guardar grabaciones. / Not enough storage space to save recordings.");
      }

      const directory = path.join(root, submissionId);
      const storedFilename = `${crypto.randomUUID()}.${extensionFor(mimeType)}`;
      const finalPath = path.join(directory, storedFilename);
      const tempPath = `${finalPath}.partial`;

      try {
        await fs.promises.mkdir(directory, { recursive: true });
        await fs.promises.writeFile(tempPath, buffer, { flag: "wx" });
        await fs.promises.rename(tempPath, finalPath);
      } catch (caught) {
        await fs.promises.rm(tempPath, { force: true }).catch(() => {});
        if (caught.code === "EACCES" || caught.code === "EPERM") {
          throw new ApiError(503, "El almacenamiento no está disponible. / Storage is unavailable.");
        }
        if (caught.code === "ENOSPC") {
          throw new ApiError(507, "No hay espacio suficiente para guardar grabaciones. / Not enough storage space to save recordings.");
        }
        throw caught;
      }

      return {
        storageProvider: "local",
        relativePath: `${submissionId}/${storedFilename}`,
        storedFilename,
        sizeBytes: buffer.length,
        mimeType,
      };
    },

    // Returns a read stream for the evaluator API. Callers must have checked authorization already.
    async open(relativePath) {
      const absolute = resolveInside(relativePath);
      const stats = await fs.promises.stat(absolute).catch(() => null);
      if (!stats || !stats.isFile()) return null;
      return { stream: fs.createReadStream(absolute), sizeBytes: stats.size };
    },

    // Deletes a recording file. Missing files are not an error (the metadata is the source of truth).
    async remove(relativePath) {
      await fs.promises.rm(resolveInside(relativePath), { force: true });
    },

    resolveInside,
  };
}

module.exports = { createLocalStorage };
