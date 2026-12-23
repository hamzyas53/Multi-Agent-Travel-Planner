begin;

create schema phase0_private;
revoke all on schema phase0_private from public, anon, authenticated, service_role;

create table phase0_private.inference_gate (
    singleton boolean primary key default true check (singleton),
    enabled boolean not null default false,
    attempts integer not null default 0 check (attempts between 0 and 1)
);
revoke all on table phase0_private.inference_gate from public, anon, authenticated, service_role;

insert into phase0_private.inference_gate default values;

create function public.phase0_reserve_inference()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    gate phase0_private.inference_gate%rowtype;
begin
    select * into gate
    from phase0_private.inference_gate
    where singleton
    for update;

    if not found or not gate.enabled then
        return 'disabled';
    end if;
    if gate.attempts >= 1 then
        return 'quota';
    end if;

    update phase0_private.inference_gate
    set attempts = attempts + 1
    where singleton;
    return 'reserved';
end;
$$;

revoke all on function public.phase0_reserve_inference() from public, anon, authenticated;
grant execute on function public.phase0_reserve_inference() to service_role;

commit;
