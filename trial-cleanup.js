'use strict';

// Builds the job that deletes the stored data of trials which ran out long enough ago.
// Meetings go through the meeting deleter, so their recordings and cached research go with them.
function createTrialCleanup({ getDb, saveDb, deleteMeeting, log, trialSeconds, deleteAfterMs, deleteUserData = () => {} }) {
  function ids(sql, params) {
    const statement = getDb().prepare(sql);
    try {
      statement.bind(params);
      const found = [];
      while (statement.step()) found.push(statement.get()[0]);
      return found;
    } finally {
      statement.free();
    }
  }

  // Returns the meetings that could not be deleted because a recording file would not go.
  function cleanupUser(userId) {
    const keptMeetingIds = ids('SELECT id FROM meetings WHERE user_id = ?', [userId])
      .filter(meetingId => deleteMeeting(meetingId, userId).status !== 200);

    const db = getDb();
    for (const docId of ids('SELECT id FROM documents WHERE user_id = ?', [userId])) {
      db.run('DELETE FROM document_chunks WHERE doc_id = ?', [docId]);
    }
    db.run('DELETE FROM documents WHERE user_id = ?', [userId]);
    deleteUserData(userId);

    // Left unmarked, the user is picked up again by the next run.
    if (keptMeetingIds.length) {
      log(`Expired trial cleanup incomplete for user ${userId}: ${keptMeetingIds.length} meeting(s) kept `
        + `because a recording could not be deleted (meeting ids ${keptMeetingIds.join(', ')}). Will retry.`);
    } else {
      db.run('UPDATE users SET data_deleted_at = ? WHERE id = ?', [new Date().toISOString(), userId]);
      log('Deleted expired trial data for user', userId);
    }
    return keptMeetingIds;
  }

  // Named: the tests find the hourly timer by this name.
  return function cleanupExpiredTrials() {
    const cutoff = new Date(Date.now() - deleteAfterMs).toISOString();
    const userIds = ids('SELECT id FROM users WHERE tier = \'trial\' AND trial_seconds_used >= ? '
      + 'AND data_deleted_at IS NULL AND trial_expired_at < ?', [trialSeconds, cutoff]);
    if (!userIds.length) return;
    for (const userId of userIds) cleanupUser(userId);
    saveDb();
  };
}

module.exports = { createTrialCleanup };
