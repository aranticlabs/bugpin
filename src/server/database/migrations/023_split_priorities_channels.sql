-- Separate priorities and channels out of legacy workflow payloads into their own settings keys.
-- Copies embedded fields only when the destination key does not already exist, then strips them
-- from the workflow JSON so subsequent workflow-only saves cannot drop them.

INSERT OR IGNORE INTO settings (key, value)
SELECT
  'priorities',
  json_patch(
    CASE
      WHEN json_type(value, '$.priorities') = 'array'
        THEN json_object('priorities', json(json_extract(value, '$.priorities')))
      ELSE '{}'
    END,
    CASE
      WHEN json_type(value, '$.defaultPriorityId') = 'text'
        THEN json_object('defaultPriorityId', json_extract(value, '$.defaultPriorityId'))
      ELSE '{}'
    END
  )
FROM settings
WHERE key = 'workflow'
  AND json_valid(value)
  AND (
    json_type(value, '$.priorities') = 'array'
    OR json_type(value, '$.defaultPriorityId') = 'text'
  );

INSERT OR IGNORE INTO settings (key, value)
SELECT
  'channels',
  json_object('channels', json(json_extract(value, '$.channels')))
FROM settings
WHERE key = 'workflow'
  AND json_valid(value)
  AND json_type(value, '$.channels') = 'array';

UPDATE settings
SET value = json_remove(value, '$.priorities', '$.defaultPriorityId', '$.channels')
WHERE key = 'workflow'
  AND json_valid(value)
  AND (
    json_type(value, '$.priorities') IS NOT NULL
    OR json_type(value, '$.defaultPriorityId') IS NOT NULL
    OR json_type(value, '$.channels') IS NOT NULL
  );

UPDATE projects
SET settings = json_set(
  settings,
  '$.priorities',
  json(
    json_patch(
      CASE
        WHEN json_type(settings, '$.workflow.priorities') = 'array'
          THEN json_object('priorities', json(json_extract(settings, '$.workflow.priorities')))
        ELSE '{}'
      END,
      CASE
        WHEN json_type(settings, '$.workflow.defaultPriorityId') = 'text'
          THEN json_object('defaultPriorityId', json_extract(settings, '$.workflow.defaultPriorityId'))
        ELSE '{}'
      END
    )
  )
)
WHERE json_valid(settings)
  AND json_type(settings, '$.priorities') IS NULL
  AND json_type(settings, '$.workflow') = 'object'
  AND (
    json_type(settings, '$.workflow.priorities') = 'array'
    OR json_type(settings, '$.workflow.defaultPriorityId') = 'text'
  );

UPDATE projects
SET settings = json_set(
  settings,
  '$.channels',
  json(json_object('channels', json(json_extract(settings, '$.workflow.channels'))))
)
WHERE json_valid(settings)
  AND json_type(settings, '$.channels') IS NULL
  AND json_type(settings, '$.workflow') = 'object'
  AND json_type(settings, '$.workflow.channels') = 'array';

UPDATE projects
SET settings = json_remove(
  settings,
  '$.workflow.priorities',
  '$.workflow.defaultPriorityId',
  '$.workflow.channels'
)
WHERE json_valid(settings)
  AND json_type(settings, '$.workflow') = 'object'
  AND (
    json_type(settings, '$.workflow.priorities') IS NOT NULL
    OR json_type(settings, '$.workflow.defaultPriorityId') IS NOT NULL
    OR json_type(settings, '$.workflow.channels') IS NOT NULL
  );
