// Ore Kingdom — durable state store for the kingdom backend (P1,
// 2026-12-04: persistence behind the session seam + the community
// state in server.mjs).
//
// One JSON file, written atomically: serialize to a sibling temp
// file, fsync, rename over the target. A crash mid-write leaves the
// previous complete file in place; the rename is atomic on POSIX, so
// a reader never sees a torn document. Zero dependencies (node:fs),
// matching the backend's shape.
//
// The store is deliberately dumb: it owns bytes, not shapes.
// server.mjs builds the snapshot (serializeState) and rehydrates it
// (restoreState); auth.mjs's session store contributes its own
// snapshot/restore pair. The file format is versioned so a future
// shape change fails loudly at boot instead of loading garbage.

import fs from "node:fs";
import path from "node:path";

export const STATE_FORMAT_VERSION = 1;

export function createFileStore(filePath) {
  const tmpPath = `${filePath}.tmp`;
  return {
    path: filePath,
    // Returns the parsed document, or null when no state file
    // exists yet (the first-boot case — the caller seeds). A file
    // that exists but does not parse, or parses to the wrong format
    // version, THROWS: an existing-but-unreadable store is never an
    // excuse to silently reseed over a real community.
    load() {
      let raw;
      try {
        raw = fs.readFileSync(filePath, "utf8");
      } catch (err) {
        if (err.code === "ENOENT") return null;
        throw err;
      }
      const doc = JSON.parse(raw);
      if (!doc || doc.version !== STATE_FORMAT_VERSION) {
        throw new Error(
          `kingdom state file ${filePath}: unsupported format version ${doc?.version} (expected ${STATE_FORMAT_VERSION})`,
        );
      }
      return doc;
    },
    // Atomic write-rename. Synchronous by design: state is small,
    // mutations are already serialized by the event loop, and a
    // sync write keeps "the mutation happened" and "the mutation is
    // durable" in the same tick — no save queue to drain at exit.
    save(doc) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const fd = fs.openSync(tmpPath, "w");
      try {
        fs.writeSync(fd, JSON.stringify(doc));
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmpPath, filePath);
    },
  };
}
