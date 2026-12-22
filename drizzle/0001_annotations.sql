CREATE TABLE annotation_batches (
 id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), path TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('draft','reviewing','staged','failed','applied')),
 stamp INTEGER NOT NULL DEFAULT 1, notes TEXT NOT NULL, baseVersion INTEGER, baseProof TEXT,
 plan TEXT, error TEXT, resultProof TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX annotation_one_open ON annotation_batches(project,path) WHERE status<>'applied';
--> statement-breakpoint
CREATE INDEX annotation_history ON annotation_batches(project,path,updated);
--> statement-breakpoint
CREATE TABLE annotation_commit_guard (id TEXT PRIMARY KEY, valid INTEGER NOT NULL CHECK(valid=1));
