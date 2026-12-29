import { Hono } from 'hono';
import { usersService } from '../../services/users.service.js';
import { twoFactorService } from '../../services/two-factor.service.js';
import { invitationsService } from '../../services/invitations.service.js';
import { userAccessService } from '../../services/user-access.service.js';
import { passwordResetService } from '../../services/password-reset.service.js';
import { requireEEFeature } from '../../utils/ee.js';
import { authMiddleware, authorize } from '../../middleware/auth.js';
import { validate, validatedBody, schemas } from '../../middleware/validate.js';
import { saveAvatar, deleteAllAvatars } from '../../storage/files.js';
import { config } from '../../config.js';
import { settingsCacheService } from '../../services/settings-cache.service.js';
import { resolvePathInside } from '../../utils/safe-path.js';
import { API_V2_BASE_PATH } from '../../utils/api-version.js';
import type { User } from '@shared/types';

const users = new Hono();

users.use('*', authMiddleware);

users.get('/', authorize(['admin']), async (c) => {
  const result = await usersService.list();

  if (!result.success) {
    return c.json({ success: false, error: result.code, message: result.error }, 400);
  }

  return c.json({
    success: true,
    users: result.value,
  });
});

users.get('/assignable', authorize(['admin', 'editor']), async (c) => {
  const result = await usersService.listAssignable();

  if (!result.success) {
    return c.json({ success: false, error: result.code, message: result.error }, 400);
  }

  return c.json({
    success: true,
    users: result.value,
  });
});

users.get('/:id', authorize(['admin']), validate({ params: schemas.id }), async (c) => {
  const id = c.req.param('id');

  const result = await usersService.getById(id);

  if (!result.success) {
    const status = result.code === 'NOT_FOUND' ? 404 : 400;
    return c.json({ success: false, error: result.code, message: result.error }, status);
  }

  return c.json({
    success: true,
    user: result.value,
  });
});

users.post('/', authorize(['admin']), validate({ body: schemas.createUser }), async (c) => {
  const body = validatedBody(c, schemas.createUser);

  const result = await usersService.create(body);

  if (!result.success) {
    const status = result.code === 'EMAIL_EXISTS' ? 409 : 400;
    return c.json({ success: false, error: result.code, message: result.error }, status);
  }

  return c.json(
    {
      success: true,
      user: result.value,
    },
    201
  );
});

users.post('/invite', authorize(['admin']), validate({ body: schemas.inviteUser }), async (c) => {
  const body = validatedBody(c, schemas.inviteUser);
  const currentUser = c.get('user') as User;

  const result = await invitationsService.inviteUser(body, currentUser.name);

  if (!result.success) {
    const status = result.code === 'EMAIL_EXISTS' ? 409 : 400;
    return c.json({ success: false, error: result.code, message: result.error }, status);
  }

  // Check if App URL is configured - invitation links won't work without it
  const settings = await settingsCacheService.getAll();
  const warning = !settings.appUrl
    ? 'Application URL is not configured. Invitation links will not work. Please set the Application URL in the settings.'
    : undefined;

  return c.json(
    {
      success: true,
      user: result.value,
      message: 'Invitation sent successfully',
      warning,
    },
    201
  );
});

users.post(
  '/:id/resend-invitation',
  authorize(['admin']),
  validate({ params: schemas.id }),
  async (c) => {
    const id = c.req.param('id');
    const currentUser = c.get('user') as User;

    const result = await invitationsService.resendInvitation(id, currentUser.name);

    if (!result.success) {
      const status = result.code === 'NOT_FOUND' ? 404 : 400;
      return c.json({ success: false, error: result.code, message: result.error }, status);
    }

    const settings = await settingsCacheService.getAll();
    const warning = !settings.appUrl
      ? 'App URL is not configured. Invitation links will not work. Please set the App URL in Settings.'
      : undefined;

    return c.json({
      success: true,
      user: result.value,
      message: 'Invitation resent successfully',
      warning,
    });
  }
);

users.patch(
  '/:id',
  authorize(['admin']),
  validate({ params: schemas.id, body: schemas.updateUser }),
  async (c) => {
    const id = c.req.param('id');
    const body = validatedBody(c, schemas.updateUser);

    const result = await usersService.update(id, body);

    if (!result.success) {
      const status = result.code === 'NOT_FOUND' ? 404 : 400;
      return c.json({ success: false, error: result.code, message: result.error }, status);
    }

    return c.json({
      success: true,
      user: result.value,
    });
  }
);

users.delete(
  '/:id/two-factor',
  authorize(['admin']),
  validate({ params: schemas.id }),
  async (c) => {
    const result = await twoFactorService.resetForUser(c.req.param('id'));
    if (!result.success) {
      const status = result.code === 'USER_NOT_FOUND' ? 404 : 400;
      return c.json({ success: false, error: result.code, message: result.error }, status);
    }
    return c.json({ success: true, message: 'Two-factor authentication reset' });
  }
);

function errorStatus(code: string | undefined): 404 | 400 {
  return code === 'NOT_FOUND' ? 404 : 400;
}

// Per-user API access (Admin only)

users.patch(
  '/:id/api-access',
  authorize(['admin']),
  requireEEFeature('api-access'),
  validate({ params: schemas.id, body: schemas.apiAccess }),
  async (c) => {
    const { enabled } = validatedBody(c, schemas.apiAccess);
    const result = await userAccessService.setApiAccess(c.req.param('id'), enabled);
    if (!result.success) {
      return c.json(
        { success: false, error: result.code, message: result.error },
        errorStatus(result.code)
      );
    }
    return c.json({ success: true, user: result.value });
  }
);

users.get(
  '/:id/api-tokens',
  authorize(['admin']),
  requireEEFeature('api-access'),
  validate({ params: schemas.id }),
  async (c) => {
    const result = await userAccessService.listApiTokens(c.req.param('id'));
    if (!result.success) {
      return c.json(
        { success: false, error: result.code, message: result.error },
        errorStatus(result.code)
      );
    }
    return c.json({ success: true, tokens: result.value });
  }
);

users.delete(
  '/:id/api-tokens',
  authorize(['admin']),
  requireEEFeature('api-access'),
  validate({ params: schemas.id }),
  async (c) => {
    const result = await userAccessService.revokeApiTokens(c.req.param('id'));
    if (!result.success) {
      return c.json(
        { success: false, error: result.code, message: result.error },
        errorStatus(result.code)
      );
    }
    return c.json({ success: true, revoked: result.value });
  }
);

// Sign-in help (Admin only)

users.post(
  '/:id/temporary-password',
  authorize(['admin']),
  validate({ params: schemas.id, body: schemas.temporaryPassword }),
  async (c) => {
    const { password } = validatedBody(c, schemas.temporaryPassword);
    const result = await userAccessService.setTemporaryPassword(c.req.param('id'), password);
    if (!result.success) {
      return c.json(
        { success: false, error: result.code, message: result.error },
        errorStatus(result.code)
      );
    }
    return c.json({ success: true, message: 'Temporary password set' });
  }
);

users.post(
  '/:id/password-reset-email',
  authorize(['admin']),
  validate({ params: schemas.id }),
  async (c) => {
    const result = await passwordResetService.sendResetEmail(c.req.param('id'));
    if (!result.success) {
      return c.json(
        { success: false, error: result.code, message: result.error },
        errorStatus(result.code)
      );
    }
    return c.json({ success: true, message: 'Password reset email sent' });
  }
);

users.delete('/:id/sessions', authorize(['admin']), validate({ params: schemas.id }), async (c) => {
  const result = await userAccessService.signOutEverywhere(c.req.param('id'));
  if (!result.success) {
    return c.json(
      { success: false, error: result.code, message: result.error },
      errorStatus(result.code)
    );
  }
  return c.json({ success: true, ended: result.value });
});

users.delete('/:id', authorize(['admin']), validate({ params: schemas.id }), async (c) => {
  const id = c.req.param('id');
  const currentUser = c.get('user');

  if (id === currentUser.id) {
    return c.json(
      { success: false, error: 'INVALID_OPERATION', message: 'Cannot delete your own account' },
      400
    );
  }

  const result = await usersService.delete(id);

  if (!result.success) {
    const status = result.code === 'NOT_FOUND' ? 404 : 400;
    return c.json({ success: false, error: result.code, message: result.error }, status);
  }

  return c.json({
    success: true,
    message: 'User deleted successfully',
  });
});

users.post('/me/avatar', authMiddleware, async (c) => {
  const currentUser = c.get('user') as User;
  const body = await c.req.parseBody();
  const file = body['file'];

  if (!file || !(file instanceof File)) {
    return c.json({ success: false, error: 'INVALID_INPUT', message: 'No file provided' }, 400);
  }

  const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'];
  if (!allowedTypes.includes(file.type)) {
    return c.json(
      {
        success: false,
        error: 'INVALID_FILE_TYPE',
        message: 'Only JPEG, PNG, WebP, and GIF images are allowed',
      },
      400
    );
  }

  const maxSize = 5 * 1024 * 1024;
  if (file.size > maxSize) {
    return c.json(
      { success: false, error: 'FILE_TOO_LARGE', message: 'File size must be less than 5MB' },
      400
    );
  }

  try {
    deleteAllAvatars(currentUser.id);

    const buffer = await file.arrayBuffer();
    const savedFile = await saveAvatar({
      userId: currentUser.id,
      filename: file.name,
      mimeType: file.type,
      data: new Uint8Array(buffer),
    });

    const avatarUrl = `${API_V2_BASE_PATH}/users/me/avatar/${savedFile.filename}`;

    const result = await usersService.updateAvatar(currentUser.id, avatarUrl);

    if (!result.success) {
      return c.json({ success: false, error: result.code, message: result.error }, 400);
    }

    return c.json({
      success: true,
      user: result.value,
      avatarUrl,
    });
  } catch (error) {
    return c.json(
      { success: false, error: 'UPLOAD_FAILED', message: 'Failed to upload avatar' },
      500
    );
  }
});

users.get('/me/avatar/:filename', authMiddleware, async (c) => {
  const currentUser = c.get('user') as User;
  const filename = c.req.param('filename');

  const filePath = resolvePathInside(config.avatarsDir, currentUser.id, filename);
  if (!filePath) {
    return c.json({ success: false, error: 'NOT_FOUND', message: 'Avatar not found' }, 404);
  }

  try {
    const file = Bun.file(filePath);
    const exists = await file.exists();

    if (!exists) {
      return c.json({ success: false, error: 'NOT_FOUND', message: 'Avatar not found' }, 404);
    }

    return new Response(file);
  } catch (error) {
    return c.json({ success: false, error: 'READ_FAILED', message: 'Failed to read avatar' }, 500);
  }
});

users.delete('/me/avatar', authMiddleware, async (c) => {
  const currentUser = c.get('user') as User;

  deleteAllAvatars(currentUser.id);

  const result = await usersService.deleteAvatar(currentUser.id);

  if (!result.success) {
    return c.json({ success: false, error: result.code, message: result.error }, 400);
  }

  return c.json({
    success: true,
    user: result.value,
    message: 'Avatar deleted successfully',
  });
});

users.patch('/me/profile', authMiddleware, validate({ body: schemas.updateProfile }), async (c) => {
  const currentUser = c.get('user');
  const body = validatedBody(c, schemas.updateProfile);

  const result = await usersService.updateProfile(currentUser.id, body, {
    viaApiToken: c.get('apiToken') !== undefined,
  });

  if (!result.success) {
    const status =
      result.code === 'EMAIL_EXISTS' ? 409 : result.code === 'SESSION_REQUIRED' ? 403 : 400;
    return c.json({ success: false, error: result.code, message: result.error }, status);
  }

  return c.json({
    success: true,
    user: result.value,
    message: 'Profile updated successfully',
  });
});

export { users as usersRoutes };
