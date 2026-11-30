-- Point the avatar links core stores for uploaded avatars at /api/v2. Other avatar URLs, such
-- as external ones, are left as they are.

UPDATE users
SET avatar_url = '/api/v2' || substr(avatar_url, length('/api') + 1)
WHERE substr(avatar_url, 1, length('/api/users/me/avatar/')) = '/api/users/me/avatar/';
