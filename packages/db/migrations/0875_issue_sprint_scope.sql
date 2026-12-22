-- SP-0401: scope is optional and separate from the sprint's short goal.
-- Preserve all existing dates, goals, memberships and review decisions.
alter table issue_sprints add column description text not null default '';
