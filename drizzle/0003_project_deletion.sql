-- A content-free tombstone prevents stale creation retries from reusing a
-- deleted project ID and permits a retry of interrupted R2 cleanup.
CREATE TABLE project_deletions (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL, title_hash TEXT NOT NULL
);
