-- CrusaderNet Database Schema
-- Deploy to Supabase (PostgreSQL)

-- Players
CREATE TABLE players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT,                   -- Nickname shown to others
  real_name TEXT,                      -- Optional real name
  user_tag TEXT UNIQUE,                -- Searchable ID like "Knight#4821"
  avatar TEXT DEFAULT 'knight',        -- Preset avatar name
  nat_type TEXT DEFAULT 'unknown',     -- 'open', 'relay', or 'unknown'
  is_online BOOLEAN DEFAULT false,
  last_seen TIMESTAMPTZ DEFAULT now(),
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Rooms (active only — deleted when closed)
CREATE TABLE rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  host_id UUID REFERENCES players(id) ON DELETE CASCADE,
  max_players INTEGER DEFAULT 4 CHECK (max_players >= 2 AND max_players <= 8),
  current_players INTEGER DEFAULT 1,
  password_hash TEXT,                -- NULL = public room
  status TEXT DEFAULT 'open' CHECK (status IN ('open', 'ingame', 'closed')),
  relay_channel_id TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Who is currently in which room
CREATE TABLE room_members (
  room_id UUID REFERENCES rooms(id) ON DELETE CASCADE,
  player_id UUID REFERENCES players(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (room_id, player_id)
);

-- Friendships
CREATE TABLE friendships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id UUID REFERENCES players(id) ON DELETE CASCADE,
  addressee_id UUID REFERENCES players(id) ON DELETE CASCADE,
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'accepted')),
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(requester_id, addressee_id)
);

-- Room invites
CREATE TABLE room_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID REFERENCES rooms(id) ON DELETE CASCADE,
  from_player_id UUID REFERENCES players(id) ON DELETE CASCADE,
  to_player_id UUID REFERENCES players(id) ON DELETE CASCADE,
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'expired')),
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Global chat (keep last 200 messages)
CREATE TABLE chat_messages (
  id SERIAL PRIMARY KEY,
  player_id UUID REFERENCES players(id) ON DELETE SET NULL,
  username TEXT NOT NULL,
  message TEXT NOT NULL CHECK (char_length(message) <= 500),
  sent_at TIMESTAMPTZ DEFAULT now()
);

-- Indexes
CREATE INDEX idx_rooms_status ON rooms(status);
CREATE INDEX idx_rooms_host ON rooms(host_id);
CREATE INDEX idx_room_members_player ON room_members(player_id);
CREATE INDEX idx_chat_sent_at ON chat_messages(sent_at DESC);
CREATE INDEX idx_players_username ON players(username);
CREATE INDEX idx_players_user_tag ON players(user_tag);
CREATE INDEX idx_friendships_requester ON friendships(requester_id);
CREATE INDEX idx_friendships_addressee ON friendships(addressee_id);
CREATE INDEX idx_room_invites_to ON room_invites(to_player_id);

-- Enable Row Level Security
ALTER TABLE players ENABLE ROW LEVEL SECURITY;
ALTER TABLE rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE room_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE friendships ENABLE ROW LEVEL SECURITY;
ALTER TABLE room_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;

-- RLS Policies (service_role key bypasses these)
CREATE POLICY "Service role full access" ON players FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Service role full access" ON rooms FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Service role full access" ON room_members FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Service role full access" ON friendships FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Service role full access" ON room_invites FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Service role full access" ON chat_messages FOR ALL USING (true) WITH CHECK (true);
