-- Quest and stage editor (B003).
--   * stages gain capabilities and archived_at
--   * a stage that other records point to cannot be deleted directly
--   * save_quest creates or updates a quest with its stages, readiness criteria
--     and skill links in one transaction
-- Rollback: supabase/rollback/20261220000000_quest_stage_editor.sql

alter table public.quest_stages
  add column capabilities text
    constraint quest_stages_capabilities_check check (char_length(capabilities) <= 5000),
  -- An archived stage keeps everything that points to it but leaves the path.
  add column archived_at timestamptz;

-- The one place that says whether a stage is referenced: something other than
-- its own criteria and skill links depends on it. A later task that adds a table
-- pointing at stages (journal, evidence, decisions) extends this function.
-- A quest's current_stage_id does not count: B002 clears it when its stage is
-- deleted, and choosing the current stage is B009's.
create function public.stage_is_referenced(p_stage_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (select 1 from public.subquests where stage_id = p_stage_id);
$$;

-- The referenced stages of one quest, for the editor to offer archival.
create function public.referenced_stage_ids(p_quest_id uuid)
returns setof uuid
language sql
stable
security invoker
set search_path = ''
as $$
  select s.id
  from public.quest_stages s
  where s.quest_id = p_quest_id and public.stage_is_referenced(s.id);
$$;

-- Refuses a direct DELETE of a referenced stage, whoever sends it. Stages
-- removed because their quest or user is being deleted are not refused: the
-- foreign key action runs this trigger one level deeper.
create function public.guard_stage_delete()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if pg_trigger_depth() = 1 and public.stage_is_referenced(old.id) then
    raise exception 'stage_referenced'
      using errcode = '23503', detail = 'Other records point to this stage.';
  end if;
  return old;
end;
$$;

create trigger quest_stages_guard_delete before delete on public.quest_stages
  for each row execute function public.guard_stage_delete();

-- Creates a quest (p_quest_id null) or saves one, all or nothing. Runs as the
-- caller, so row-level security decides what exists; auth.uid() is the owner.
--
-- Payload (camelCase, as the API sends it):
--   revision, title, purpose, audience, deadline,
--   stages: [{ id?, name, purpose, capabilities, suggestedPilot,
--              criteria: [{ id?, text }], skillIds: [uuid] }],
--   archiveStageIds, deleteStageIds
-- `stages` lists the stages that stay on the path, in order. Every other
-- non-archived stage must be named in archiveStageIds or deleteStageIds:
-- leaving one out is invalid, never a delete.
--
-- Failures are exceptions with a fixed message the API maps to a status:
--   quest_not_found, stage_not_found, criterion_not_found, skill_not_found (404)
--   stale_revision (409), invalid_payload (400), stage_referenced and a
--   restricted foreign key (23503, 409).
create function public.save_quest(p_quest_id uuid, p_payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_quest_id uuid := p_quest_id;
  v_revision integer;
  v_stages jsonb := coalesce(p_payload -> 'stages', '[]'::jsonb);
  v_archive uuid[] := array(
    select jsonb_array_elements_text(coalesce(p_payload -> 'archiveStageIds', '[]'::jsonb))::uuid);
  v_delete uuid[] := array(
    select jsonb_array_elements_text(coalesce(p_payload -> 'deleteStageIds', '[]'::jsonb))::uuid);
  v_keep uuid[] := array(
    select (s ->> 'id')::uuid from jsonb_array_elements(v_stages) s where s ->> 'id' is not null);
  v_all uuid[];
  v_stage jsonb;
  v_ord bigint;
  v_stage_id uuid;
  v_criteria jsonb;
  v_criterion jsonb;
  v_crit_ord bigint;
  v_crit_ids uuid[];
  v_skill_ids uuid[];
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if jsonb_typeof(v_stages) <> 'array'
     or jsonb_array_length(v_stages) not between 1 and 20 then
    raise exception 'invalid_payload';
  end if;

  if p_quest_id is null then
    if cardinality(v_keep) > 0 or cardinality(v_archive) > 0 or cardinality(v_delete) > 0 then
      raise exception 'invalid_payload';
    end if;

    insert into public.quests (owner_id, title, purpose, audience, deadline)
    values (
      v_owner,
      p_payload ->> 'title',
      nullif(p_payload ->> 'purpose', ''),
      nullif(p_payload ->> 'audience', ''),
      nullif(p_payload ->> 'deadline', '')::date
    )
    returning id into v_quest_id;
  else
    -- The lock makes a second save of the same revision wait, then fail as stale.
    select q.revision into v_revision
    from public.quests q
    where q.id = p_quest_id and q.owner_id = v_owner
    for update;

    if not found then
      raise exception 'quest_not_found';
    end if;
    if v_revision is distinct from (p_payload ->> 'revision')::integer then
      raise exception 'stale_revision';
    end if;

    v_all := v_keep || v_archive || v_delete;

    if (select count(distinct x) from unnest(v_all) x) <> cardinality(v_all) then
      raise exception 'invalid_payload';
    end if;
    -- An id from another quest or user is invisible here, so it is not found.
    if (select count(*) from public.quest_stages
        where quest_id = v_quest_id and id = any (v_all)) <> cardinality(v_all) then
      raise exception 'stage_not_found';
    end if;
    -- Archived stages are read-only.
    if exists (select 1 from public.quest_stages
               where id = any (v_all) and archived_at is not null) then
      raise exception 'invalid_payload';
    end if;
    -- Every other stage on the path has to be accounted for.
    if exists (select 1 from public.quest_stages
               where quest_id = v_quest_id and archived_at is null and not (id = any (v_all))) then
      raise exception 'invalid_payload';
    end if;
    update public.quests
    set title = p_payload ->> 'title',
        purpose = nullif(p_payload ->> 'purpose', ''),
        audience = nullif(p_payload ->> 'audience', ''),
        deadline = nullif(p_payload ->> 'deadline', '')::date
    where id = v_quest_id;
  end if;

  -- Positions are swapped inside this transaction, so check them at the end.
  set constraints public.quest_stages_quest_id_position_key deferred;

  if cardinality(v_delete) > 0 then
    -- The stage's own criteria and skill links go with it. A criterion that
    -- another record points to refuses this with 23503. A referenced stage is
    -- refused by guard_stage_delete.
    delete from public.stage_criteria where stage_id = any (v_delete);
    delete from public.stage_skills where stage_id = any (v_delete);
    delete from public.quest_stages where id = any (v_delete);
  end if;

  if cardinality(v_archive) > 0 then
    update public.quest_stages set archived_at = now() where id = any (v_archive);
  end if;

  for v_stage, v_ord in
    select s, o from jsonb_array_elements(v_stages) with ordinality as t(s, o) order by o
  loop
    if v_stage ->> 'id' is null then
      insert into public.quest_stages
        (owner_id, quest_id, title, purpose, capabilities, pilot_suggestion, position)
      values (
        v_owner,
        v_quest_id,
        v_stage ->> 'name',
        nullif(v_stage ->> 'purpose', ''),
        nullif(v_stage ->> 'capabilities', ''),
        nullif(v_stage ->> 'suggestedPilot', ''),
        v_ord - 1
      )
      returning id into v_stage_id;
    else
      v_stage_id := (v_stage ->> 'id')::uuid;

      -- Rows that did not change are left alone, so their revision stays put.
      update public.quest_stages
      set title = v_stage ->> 'name',
          purpose = nullif(v_stage ->> 'purpose', ''),
          capabilities = nullif(v_stage ->> 'capabilities', ''),
          pilot_suggestion = nullif(v_stage ->> 'suggestedPilot', ''),
          position = v_ord - 1
      where id = v_stage_id
        and (title, purpose, capabilities, pilot_suggestion, position)
          is distinct from (
            v_stage ->> 'name',
            nullif(v_stage ->> 'purpose', ''),
            nullif(v_stage ->> 'capabilities', ''),
            nullif(v_stage ->> 'suggestedPilot', ''),
            (v_ord - 1)::integer
          );
    end if;

    -- Readiness criteria: the payload is the full list.
    v_criteria := coalesce(v_stage -> 'criteria', '[]'::jsonb);
    if jsonb_array_length(v_criteria) > 20 then
      raise exception 'invalid_payload';
    end if;
    v_crit_ids := array(
      select (c ->> 'id')::uuid from jsonb_array_elements(v_criteria) c where c ->> 'id' is not null);
    if (select count(distinct x) from unnest(v_crit_ids) x) <> cardinality(v_crit_ids) then
      raise exception 'invalid_payload';
    end if;
    if (select count(*) from public.stage_criteria
        where stage_id = v_stage_id and id = any (v_crit_ids)) <> cardinality(v_crit_ids) then
      raise exception 'criterion_not_found';
    end if;

    -- Restricting foreign keys from later tables refuse this with 23503.
    delete from public.stage_criteria
    where stage_id = v_stage_id and not (id = any (v_crit_ids));

    for v_criterion, v_crit_ord in
      select c, o from jsonb_array_elements(v_criteria) with ordinality as t(c, o) order by o
    loop
      if v_criterion ->> 'id' is null then
        insert into public.stage_criteria (owner_id, stage_id, description, position)
        values (v_owner, v_stage_id, v_criterion ->> 'text', v_crit_ord - 1);
      else
        update public.stage_criteria
        set description = v_criterion ->> 'text', position = v_crit_ord - 1
        where id = (v_criterion ->> 'id')::uuid
          and (description, position)
            is distinct from (v_criterion ->> 'text', (v_crit_ord - 1)::integer);
      end if;
    end loop;

    -- Skill links: the payload is the full set, and every skill must be the caller's.
    v_skill_ids := array(
      select distinct x::uuid
      from jsonb_array_elements_text(coalesce(v_stage -> 'skillIds', '[]'::jsonb)) x);
    if (select count(*) from public.skills
        where id = any (v_skill_ids) and owner_id = v_owner) <> cardinality(v_skill_ids) then
      raise exception 'skill_not_found';
    end if;

    delete from public.stage_skills
    where stage_id = v_stage_id and not (skill_id = any (v_skill_ids));
    insert into public.stage_skills (owner_id, stage_id, skill_id)
    select v_owner, v_stage_id, k from unnest(v_skill_ids) k
    on conflict (stage_id, skill_id) do nothing;
  end loop;

  -- Archived stages keep their relative order, after the stages on the path.
  update public.quest_stages s
  set position = r.new_position
  from (
    select id,
           (jsonb_array_length(v_stages) + row_number() over (order by position, created_at) - 1)::integer
             as new_position
    from public.quest_stages
    where quest_id = v_quest_id and archived_at is not null
  ) r
  where s.id = r.id and s.position <> r.new_position;

  set constraints public.quest_stages_quest_id_position_key immediate;

  return v_quest_id;
end;
$$;

-- Supabase grants new functions to the API roles by default; only signed-in
-- users may call these.
revoke all on function public.stage_is_referenced(uuid) from public, anon;
revoke all on function public.referenced_stage_ids(uuid) from public, anon;
revoke all on function public.save_quest(uuid, jsonb) from public, anon;
grant execute on function public.stage_is_referenced(uuid) to authenticated;
grant execute on function public.referenced_stage_ids(uuid) to authenticated;
grant execute on function public.save_quest(uuid, jsonb) to authenticated;
