CREATE TABLE applications (
  id TEXT PRIMARY KEY NOT NULL,
  company TEXT NOT NULL COLLATE NOCASE,
  role TEXT NOT NULL COLLATE NOCASE,
  channel TEXT NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('saved','drafting','applied','in_conversation','offer','rejected','closed','archived')),
  date TEXT NOT NULL,
  applied_on TEXT,
  last_activity_on TEXT NOT NULL,
  last_response_on TEXT,
  location TEXT, comp_listed TEXT, featured_project TEXT, link TEXT, notes TEXT,
  next_action TEXT, next_action_due TEXT, deadline TEXT,
  latest_note TEXT,
  UNIQUE(company, role)
);

CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id),
  happened_on TEXT NOT NULL,
  from_stage TEXT,
  to_stage TEXT NOT NULL,
  note TEXT
);
CREATE INDEX events_by_application ON events(application_id, id);
CREATE INDEX applications_by_stage ON applications(stage, applied_on);

CREATE TRIGGER record_creation AFTER INSERT ON applications BEGIN
  INSERT INTO events(application_id,happened_on,to_stage,note)
  VALUES(NEW.id,NEW.last_activity_on,NEW.stage,NEW.latest_note);
END;

CREATE TRIGGER record_update AFTER UPDATE ON applications BEGIN
  INSERT INTO events(application_id,happened_on,from_stage,to_stage,note)
  VALUES(NEW.id,NEW.last_activity_on,OLD.stage,NEW.stage,NEW.latest_note);
END;
