-- セットリー: X accounts other than the group's official one (members, staff) that post setlists.
-- Filled automatically when a post is published for a group (operator-sent or hand-linked),
-- so the next post from the same account is matched at once.
create table imd.setlist_member_accounts (
  handle text primary key check (handle = lower(handle)),
  group_id uuid not null references imd.groups(id) on delete cascade,
  source text not null default 'learned' check (source in ('learned', 'manual')),
  created_at timestamptz not null default now()
);
create index setlist_member_accounts_group_idx on imd.setlist_member_accounts(group_id);

alter table imd.setlist_member_accounts enable row level security;
revoke all on imd.setlist_member_accounts from public, anon, authenticated;
grant select, insert, update, delete on imd.setlist_member_accounts to service_role;

alter table imd.setlist_submissions add column if not exists author_name text;
