-- Before triggers see the version before the older files_* AFTER triggers bump it.
-- Immutable old R2 objects are kept as the corresponding historical sources.
CREATE TABLE file_changes (
  project TEXT NOT NULL, version INTEGER NOT NULL, path TEXT NOT NULL,
  oldKey TEXT, oldBytes INTEGER, oldEtag TEXT, oldUpdated INTEGER,
  PRIMARY KEY(project,version)
);
--> statement-breakpoint
CREATE INDEX file_changes_path ON file_changes(project,path,version);
--> statement-breakpoint
CREATE TRIGGER file_change_new BEFORE INSERT ON files
WHEN NOT EXISTS(SELECT 1 FROM files WHERE project=NEW.project AND path=NEW.path) BEGIN
  INSERT INTO file_changes(project,version,path) SELECT NEW.project,sourceVersion+1,NEW.path FROM projects WHERE id=NEW.project;
END;
--> statement-breakpoint
CREATE TRIGGER file_change_edit BEFORE UPDATE ON files BEGIN
  INSERT INTO file_changes(project,version,path,oldKey,oldBytes,oldEtag,oldUpdated)
    SELECT OLD.project,sourceVersion+1,OLD.path,OLD.key,OLD.bytes,OLD.etag,OLD.updated FROM projects WHERE id=OLD.project;
END;
--> statement-breakpoint
CREATE TRIGGER file_change_drop BEFORE DELETE ON files BEGIN
  INSERT INTO file_changes(project,version,path,oldKey,oldBytes,oldEtag,oldUpdated)
    SELECT OLD.project,sourceVersion+1,OLD.path,OLD.key,OLD.bytes,OLD.etag,OLD.updated FROM projects WHERE id=OLD.project;
END;
