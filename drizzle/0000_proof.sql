CREATE TABLE projects (id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL, main TEXT, sourceVersion INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL, created INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX projects_owner ON projects(owner,updated);
--> statement-breakpoint
CREATE TABLE files (project TEXT NOT NULL REFERENCES projects(id), path TEXT NOT NULL, key TEXT NOT NULL, bytes INTEGER NOT NULL, etag TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(project,path));
--> statement-breakpoint
CREATE TABLE proofs (id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), path TEXT NOT NULL, sourceVersion INTEGER NOT NULL, bytes INTEGER NOT NULL, updated INTEGER NOT NULL, UNIQUE(project,path,sourceVersion));
--> statement-breakpoint
CREATE TABLE views (project TEXT NOT NULL REFERENCES projects(id), path TEXT NOT NULL, page INTEGER NOT NULL, y REAL NOT NULL, x REAL NOT NULL, zoom TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY(project,path));
--> statement-breakpoint
CREATE TRIGGER files_new AFTER INSERT ON files BEGIN UPDATE projects SET sourceVersion=sourceVersion+1,updated=NEW.updated WHERE id=NEW.project; END;
--> statement-breakpoint
CREATE TRIGGER files_edit AFTER UPDATE ON files BEGIN UPDATE projects SET sourceVersion=sourceVersion+1,updated=NEW.updated WHERE id=NEW.project; END;
--> statement-breakpoint
CREATE TRIGGER files_drop AFTER DELETE ON files BEGIN UPDATE projects SET sourceVersion=sourceVersion+1,updated=unixepoch()*1000 WHERE id=OLD.project; END;
