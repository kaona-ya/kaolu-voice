const fs = require("fs");
const path = require("path");

/** Writes through a temp file + rename, readable by the current user only (POSIX). */
function writeFileAtomic(filePath, data) {
  const tmp = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`
  );
  fs.writeFileSync(tmp, data, { encoding: "utf8", mode: 0o600 });
  try {
    fs.renameSync(tmp, filePath);
  } catch {
    // Windows: rename can fail while another process (antivirus, sync tool) holds the file.
    try {
      fs.unlinkSync(tmp);
    } catch {}
    fs.writeFileSync(filePath, data, { encoding: "utf8", mode: 0o600 });
  }
}

module.exports = { writeFileAtomic };
