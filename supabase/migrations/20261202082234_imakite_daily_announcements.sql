-- Console-only data. Browser research never writes through a public client.
create table imd.group_announcement_profiles (
  group_id uuid primary key references imd.groups(id) on delete cascade,
  hashtags text[] not null default '{}',
  source_url text not null,
  verified_at timestamptz not null default now(),
  locked boolean not null default false,
  updated_at timestamptz not null default now(),
  check (cardinality(hashtags) between 1 and 5),
  check (source_url ~ '^https://')
);

-- Fallback when IMDB's public.events has no usable upcoming event.
create table ihc.announcement_event_research (
  group_id uuid not null references imd.groups(id) on delete cascade,
  event_date date not null,
  event_name text not null,
  venue_name text,
  source_url text not null check (source_url ~ '^https://'),
  ends_at timestamptz,
  verified_at timestamptz not null default now(),
  primary key (group_id, event_date, event_name)
);

create table ihc.daily_announcements (
  snapshot_date date primary key,
  group_id uuid not null references imd.groups(id),
  announcement jsonb not null,
  post1 text not null,
  post2 text not null,
  generated_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index daily_announcements_group_id_idx on ihc.daily_announcements(group_id);

alter table imd.group_announcement_profiles enable row level security;
alter table ihc.announcement_event_research enable row level security;
alter table ihc.daily_announcements enable row level security;
revoke all on imd.group_announcement_profiles, ihc.announcement_event_research,
  ihc.daily_announcements from public, anon, authenticated;
grant select, insert, update on imd.group_announcement_profiles,
  ihc.announcement_event_research, ihc.daily_announcements to service_role;
