import { Hono, type Context } from 'hono';
import { authMiddleware, authorize } from '../../middleware/auth.js';
import { schemas, validate, validatedBody } from '../../middleware/validate.js';
import {
  widgetProfilesService as service,
  type ProfileResult,
} from '../../services/widget-profiles.service.js';
import { errorStatus } from '../../utils/http-status.js';
import { widgetProfileSchemas as body } from '../../utils/widget-profile-schema.js';
import type { WidgetProfile } from '@shared/widget-profiles';

export const widgetProfileRoutes = new Hono();
export const projectWidgetProfileRoutes = new Hono();

function failure(c: Context, result: Extract<ProfileResult<unknown>, { success: false }>) {
  const { code, error, issues } = result;
  const conflict =
    code &&
    [
      'WIDGET_PROFILE_INCOMPATIBLE',
      'WIDGET_PROFILE_STALE',
      'WIDGET_PROFILE_NAME_TAKEN',
      'WIDGET_INVITATION_ID_TAKEN',
      'WIDGET_PROFILE_IN_USE',
      'WIDGET_PROFILE_DEFAULT',
    ].includes(code);
  return c.json(
    { success: false, error: code, message: error, issues },
    conflict ? 409 : errorStatus(code)
  );
}

function profileResponse(
  c: Context,
  result: ProfileResult<WidgetProfile>,
  status: 200 | 201 = 200
) {
  if (!result.success) return failure(c, result);
  return c.json({ success: true, profile: result.value }, status);
}

widgetProfileRoutes.use('*', authMiddleware, authorize(['admin']));

widgetProfileRoutes.get('/', (c) => {
  const result = service.list();
  if (!result.success) return failure(c, result);
  return c.json({ success: true, profiles: result.value });
});

widgetProfileRoutes.get('/:id', validate({ params: schemas.id }), (c) =>
  profileResponse(c, service.getById(c.req.param('id')))
);

widgetProfileRoutes.post('/', validate({ body: body.create }), async (c) =>
  profileResponse(c, await service.create(validatedBody(c, body.create)), 201)
);

widgetProfileRoutes.put('/default', validate({ body: body.default }), async (c) =>
  profileResponse(c, await service.setDefault(validatedBody(c, body.default).profileId))
);

widgetProfileRoutes.put('/:id', validate({ params: schemas.id, body: body.update }), async (c) =>
  profileResponse(c, await service.update(c.req.param('id'), validatedBody(c, body.update)))
);

widgetProfileRoutes.post(
  '/:id/duplicate',
  validate({ params: schemas.id, body: body.duplicate }),
  async (c) =>
    profileResponse(
      c,
      await service.duplicate(c.req.param('id'), validatedBody(c, body.duplicate).name),
      201
    )
);

widgetProfileRoutes.delete('/:id', validate({ params: schemas.id }), async (c) => {
  const raw = await c.req.text();
  const parsed = body.delete.safeParse(raw.length ? await c.req.json().catch(() => null) : {});
  if (!parsed.success) {
    return c.json(
      {
        success: false,
        error: 'VALIDATION_ERROR',
        message: 'Provide a replacement profile ID or null to inherit.',
      },
      400
    );
  }
  const result = await service.delete(c.req.param('id'), parsed.data.reassignTo);
  if (!result.success) return failure(c, result);
  return c.body(null, 204);
});

projectWidgetProfileRoutes.put(
  '/:id/widget-profile',
  authorize(['admin']),
  validate({ params: schemas.id, body: body.assign }),
  async (c) => {
    const result = await service.assign(c.req.param('id'), validatedBody(c, body.assign).profileId);
    if (!result.success) return failure(c, result);
    return c.json({ success: true, project: result.value });
  }
);
