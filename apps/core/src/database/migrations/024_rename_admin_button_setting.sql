-- Store the Admin Console button colors under console_button. An existing console_button row is
-- kept as it is, and the admin_button row is removed either way.

INSERT OR IGNORE INTO settings (key, value, updated_at)
SELECT 'console_button', value, updated_at
FROM settings
WHERE key = 'admin_button';

DELETE FROM settings WHERE key = 'admin_button';
