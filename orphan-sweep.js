'use strict';

const fs = require('node:fs');
const path = require('node:path');

// The two names the upload route has given recordings. Other files are not ours to delete.
const RECORDING_NAME = /^meeting-(\d+)(?:-[0-9a-f-]+)?\.webm$/;

// Builds the sweep for data whose meeting is gone, as left behind by earlier expired-trial cleanups.
// It is safe to repeat. The upload route must call trackUpload before it creates a file.
function createOrphanSweep({ getDb, saveDb, recordingsDir, log }) {
  // A file still being written has no database reference yet, and its meeting can be deleted meanwhile.
  const uploading = new Map();

  // Returns the function that ends the tracking. Calling it again does nothing.
  function trackUpload(filename) {
    uploading.set(filename, (uploading.get(filename) || 0) + 1);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const remaining = uploading.get(filename) - 1;
      if (remaining) uploading.set(filename, remaining);
      else uploading.delete(filename);
    };
  }

  function column(sql) {
    const [result] = getDb().exec(sql);
    return result ? result.values.map(row => row[0]) : [];
  }

  function removeCacheRows() {
    const db = getDb();
    db.run('DELETE FROM intel_cache WHERE scope = \'meeting\' '
      + 'AND (meeting_id IS NULL OR meeting_id NOT IN (SELECT id FROM meetings))');
    const removed = db.getRowsModified();
    if (removed) saveDb();
    return removed;
  }

  function removeFiles() {
    const result = { removedFiles: [], failedFiles: [] };
    let names;
    try {
      names = fs.readdirSync(recordingsDir);
    } catch (e) {
      if (e.code !== 'ENOENT') {
        log('Orphan sweep could not read the recordings folder:', e.code || e.message);
      }
      return result;
    }
    const meetingIds = new Set(column('SELECT id FROM meetings'));
    const referenced = new Set(column('SELECT recording_path FROM meetings '
      + 'UNION SELECT c.recording_path FROM consent_records c JOIN meetings m ON m.id = c.meeting_id'));
    // Meeting ids are never reused. An id above the last one this database issued means the database
    // was replaced or restored from an older copy, so it cannot say that the recording is unwanted.
    const [lastIssuedId = 0] = column('SELECT seq FROM sqlite_sequence WHERE name = \'meetings\'');

    for (const name of names) {
      const match = RECORDING_NAME.exec(name);
      if (!match || referenced.has(name) || uploading.has(name)) continue;
      const meetingId = Number(match[1]);
      if (meetingIds.has(meetingId) || meetingId > lastIssuedId) continue;
      try {
        fs.unlinkSync(path.join(recordingsDir, name));
        result.removedFiles.push(name);
      } catch (e) {
        if (e.code === 'ENOENT') continue;
        log('Orphan sweep could not delete recording', name, e.code || e.message);
        result.failedFiles.push(name);
      }
    }
    return result;
  }

  // Synchronous, so no request can change a meeting or start an upload part way through.
  function sweep() {
    const cacheRows = removeCacheRows();
    const { removedFiles, failedFiles } = removeFiles();
    if (cacheRows || removedFiles.length || failedFiles.length) {
      log(`Orphan sweep: removed ${cacheRows} cache row(s) and ${removedFiles.length} recording file(s); `
        + `${failedFiles.length} file(s) could not be deleted`);
    }
    return { cacheRows, removedFiles, failedFiles };
  }

  return { sweep, trackUpload };
}

module.exports = { createOrphanSweep };
