-- Shared usage limit and off switch for live AI. Only the server function can call it.
begin;

create schema agent_private;
revoke all on schema agent_private from public, anon, authenticated, service_role;

create table agent_private.gate (
    singleton boolean primary key default true check (singleton),
    enabled boolean not null default false,
    daily_limit integer not null default 60 check (daily_limit between 0 and 100),
    monthly_limit integer not null default 600 check (monthly_limit between 0 and 3000)
);
insert into agent_private.gate default values;

create table agent_private.usage (
    day date primary key,
    attempts integer not null check (attempts > 0)
);
revoke all on all tables in schema agent_private from public, anon, authenticated, service_role;

create function public.reserve_agent_attempt()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    gate agent_private.gate%rowtype;
    today date;
begin
    -- The row lock makes concurrent requests take turns.
    select * into gate from agent_private.gate where singleton for update;
    if not found or not gate.enabled then
        return 'disabled';
    end if;

    today := (clock_timestamp() at time zone 'utc')::date;
    if coalesce((select attempts from agent_private.usage where day = today), 0) >= gate.daily_limit
        or coalesce((select sum(attempts) from agent_private.usage
            where day >= date_trunc('month', today)::date), 0) >= gate.monthly_limit then
        return 'quota';
    end if;

    insert into agent_private.usage as used (day, attempts) values (today, 1)
    on conflict (day) do update set attempts = used.attempts + 1;
    return 'reserved';
end;
$$;

revoke all on function public.reserve_agent_attempt() from public, anon, authenticated;
grant execute on function public.reserve_agent_attempt() to service_role;

commit;
