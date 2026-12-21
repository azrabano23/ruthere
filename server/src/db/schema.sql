-- RUThere schema (midterm scope + the tables matching will need)
create extension if not exists pgcrypto;

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  display_name text,
  payment_handle text,
  is_driver_approved boolean not null default false,
  emergency_contact_name text,
  emergency_contact_phone text,
  created_at timestamptz not null default now()
);

create table if not exists signin_codes (
  email text primary key,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts int not null default 0
);

create table if not exists trips (
  id uuid primary key default gen_random_uuid(),
  poster_id uuid not null references users(id),
  origin_label text not null, origin_lat double precision not null, origin_lng double precision not null,
  dest_label text not null,   dest_lat double precision not null,   dest_lng double precision not null,
  departs_at timestamptz not null,
  seats int not null check (seats between 1 and 7),
  price_per_seat_cents int check (price_per_seat_cents is null or price_per_seat_cents >= 0),
  notes text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists trips_departs_at on trips(departs_at);

-- Seat reservations. The unique index plus a transaction-time count is what guarantees
-- two riders can never both take the last seat (matching phase, Nov 9-22).
create table if not exists seat_reservations (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references trips(id) on delete cascade,
  rider_id uuid not null references users(id),
  created_at timestamptz not null default now(),
  unique (trip_id, rider_id)
);

create table if not exists driver_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  car_make_model text not null,
  car_color text not null,
  license_plate text not null,
  seats_available int not null check (seats_available between 1 and 7),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now()
);

create unique index if not exists driver_applications_one_pending_per_user
  on driver_applications(user_id) where status = 'pending';

create index if not exists driver_applications_status on driver_applications(status, created_at);

-- Trust and safety (use cases 6 and 7). "add column if not exists" so running this file again
-- on a live database adds the new columns without touching existing rows.
alter table users add column if not exists emergency_contact_email text;
alter table users add column if not exists suspended_until timestamptz;
alter table users add column if not exists google_sub text;
create unique index if not exists users_google_sub on users(google_sub) where google_sub is not null;

-- One row per late cancellation (leaving less than an hour before departure).
create table if not exists strikes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  trip_id uuid references trips(id) on delete set null,
  reason text not null default 'late_cancel',
  created_at timestamptz not null default now()
);
create index if not exists strikes_user_time on strikes(user_id, created_at);

create table if not exists reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references users(id) on delete cascade,
  reported_id uuid not null references users(id) on delete cascade,
  trip_id uuid references trips(id) on delete set null,
  reason text not null check (reason in ('unsafe', 'harassment', 'no_show', 'payment', 'other')),
  details text not null default '',
  status text not null default 'open' check (status in ('open', 'dismissed', 'suspended')),
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists reports_status on reports(status, created_at);

-- A block hides both people from each other, whichever of them made it.
create table if not exists blocks (
  blocker_id uuid not null references users(id) on delete cascade,
  blocked_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists blocks_blocked on blocks(blocked_id);

-- Shared Uber Groups
CREATE TABLE IF NOT EXISTS uber_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id UUID NOT NULL REFERENCES users(id),
  meeting_spot TEXT NOT NULL,
  destination TEXT NOT NULL,
  departure_time TIMESTAMPTZ NOT NULL,
  max_capacity INT NOT NULL DEFAULT 4 CHECK (max_capacity BETWEEN 2 AND 4),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'locked', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS uber_group_members (
  group_id UUID NOT NULL REFERENCES uber_groups(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('leader', 'member')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (group_id, user_id)
);
alter table driver_applications add column if not exists license_confirmed boolean not null default false;
alter table driver_applications add column if not exists insurance_confirmed boolean not null default false;
alter table seat_reservations add column if not exists payment_status text not null default 'unpaid' check (payment_status in ('unpaid','paid','received'));

-- RUThere group fare splitting and payments

alter table uber_groups
add column if not exists payment jsonb;

alter table seat_reservations
add column if not exists service_fee_status
text not null default 'unpaid';

alter table seat_reservations
add column if not exists payment_status
text not null default 'unpaid'
check (payment_status in ('unpaid', 'paid', 'received'));

-- Group chat and ratings
CREATE TABLE IF NOT EXISTS group_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES uber_groups(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS group_messages_group_idx ON group_messages (group_id, created_at);

CREATE TABLE IF NOT EXISTS ratings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rater_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rated_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  context_type TEXT NOT NULL CHECK (context_type IN ('trip', 'group')),
  context_id UUID NOT NULL,
  stars INT NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (rater_id <> rated_id),
  UNIQUE (rater_id, rated_id, context_type, context_id)
);

-- Finishing rides, driver approval of riders, and editable pickup spots
ALTER TABLE trips ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ;
ALTER TABLE trips ADD COLUMN IF NOT EXISTS require_approval BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE uber_groups ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ;
ALTER TABLE seat_reservations ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending', 'confirmed'));
CREATE TABLE IF NOT EXISTS pickup_spots (
  id TEXT PRIMARY KEY,
  campus TEXT NOT NULL,
  label TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL
);
