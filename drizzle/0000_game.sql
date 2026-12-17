CREATE TABLE profiles (
  id TEXT PRIMARY KEY NOT NULL,
  credential TEXT NOT NULL UNIQUE,
  data TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE rooms (
  code TEXT PRIMARY KEY NOT NULL,
  rev INTEGER NOT NULL DEFAULT 0,
  nonce TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL,
  public INTEGER NOT NULL DEFAULT 0,
  activity INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX rooms_public_activity ON rooms(public, activity);
--> statement-breakpoint
CREATE TABLE presence (
  room TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
  player TEXT NOT NULL,
  lease TEXT NOT NULL,
  seen INTEGER NOT NULL,
  PRIMARY KEY(room, player)
);
--> statement-breakpoint
CREATE TABLE results (
  player TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  match TEXT NOT NULL,
  game TEXT NOT NULL,
  score INTEGER NOT NULL,
  win INTEGER NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY(player, match)
);
--> statement-breakpoint
CREATE INDEX results_by_player_time ON results(player, at DESC);
