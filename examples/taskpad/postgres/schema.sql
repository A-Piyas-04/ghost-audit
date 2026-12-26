-- Disposable Taskpad schema for GhostAudit deep scans with the postgres adapter.
-- The ghostaudit_fixture table is the opt-in marker: the adapter refuses to
-- reset any database whose marker does not match the configured identity.
create schema if not exists taskpad;
create table if not exists taskpad.notes (id text primary key, title text not null, pinned boolean not null default false, starred boolean not null default false);
create table if not exists taskpad.meta (key text primary key, value text not null);
create table if not exists taskpad.ghostaudit_fixture (identity text primary key);
insert into taskpad.ghostaudit_fixture (identity) values ('ghostaudit-taskpad') on conflict do nothing;
