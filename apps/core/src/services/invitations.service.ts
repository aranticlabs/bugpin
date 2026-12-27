import crypto from 'crypto';
import { usersRepo } from '../database/repositories/users.repo.js';
import { sessionsRepo } from '../database/repositories/sessions.repo.js';
import { settingsRepo } from '../database/repositories/settings.repo.js';
import { emailService } from './email.service.js';
import { Result } from '../utils/result.js';
import { logger } from '../utils/logger.js';
import { isValidEmail } from '../utils/validators.js';
import type { User, UserRole, Session } from '@shared/types';
import { CONSOLE_BASE_PATH } from '@shared/console-base-path';
import { passwordPolicyService } from './password-policy.service.js';
import { applyNewUserDefaultOrRemove } from './users.service.js';

export interface InviteUserInput {
  email: string;
  name: string;
  role?: UserRole;
}

export interface AcceptInvitationInput {
  token: string;
  name: string;
  password: string;
}

export interface AcceptInvitationResult {
  user: User;
  session: Session;
}

function generateInvitationToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

const BCRYPT_ROUNDS = 12;

async function hashPassword(password: string): Promise<string> {
  return await Bun.password.hash(password, {
    algorithm: 'bcrypt',
    cost: BCRYPT_ROUNDS,
  });
}

export const invitationsService = {
  async inviteUser(input: InviteUserInput, inviterName: string): Promise<Result<User>> {
    if (!input.email || !isValidEmail(input.email)) {
      return Result.fail('Invalid email address', 'INVALID_EMAIL');
    }

    const exists = await usersRepo.emailExists(input.email);
    if (exists) {
      return Result.fail('Email address already in use', 'EMAIL_EXISTS');
    }

    if (!input.name || input.name.trim().length < 2) {
      return Result.fail('Name must be at least 2 characters', 'INVALID_NAME');
    }

    const settings = await settingsRepo.getAll();
    const expirationDays = settings.invitationExpirationDays || 7;

    const token = generateInvitationToken();
    const expiresAt = new Date(Date.now() + expirationDays * 24 * 60 * 60 * 1000).toISOString();

    const user = await usersRepo.createInvited({
      email: input.email.toLowerCase().trim(),
      name: input.name.trim(),
      role: input.role ?? 'viewer',
      invitationToken: token,
      invitationTokenExpiresAt: expiresAt,
    });
    const defaulted = await applyNewUserDefaultOrRemove(user.id);
    if (!defaulted.success) return defaulted;

    const appUrl = settings.appUrl || '';
    if (!appUrl) {
      logger.warn(
        'Application URL is not configured. Invitation links will not work. Please set the Application URL in the settings..'
      );
    }
    const inviteUrl = `${appUrl}${CONSOLE_BASE_PATH}/accept-invitation?token=${token}`;

    const emailResult = await emailService.sendInvitationEmail(
      { email: user.email, name: user.name },
      {
        inviteUrl,
        inviterName,
        expiresInDays: expirationDays,
      }
    );

    if (!emailResult.success) {
      logger.warn('Failed to send invitation email', {
        userId: user.id,
        email: user.email,
        error: emailResult.error,
      });
    }

    logger.info('User invited', {
      userId: user.id,
      email: user.email,
      role: user.role,
    });

    return Result.ok(user);
  },

  async resendInvitation(userId: string, inviterName: string): Promise<Result<User>> {
    const user = await usersRepo.findById(userId);

    if (!user) {
      return Result.fail('User not found', 'NOT_FOUND');
    }

    if (user.invitationAcceptedAt) {
      return Result.fail('User has already accepted the invitation', 'ALREADY_ACCEPTED');
    }

    // Accepting an invitation sets a new password and signs in without a second factor,
    // so only accounts that were invited and never activated may receive one.
    if (!user.invitationSentAt) {
      return Result.fail('User was not invited', 'NOT_INVITED');
    }

    const settings = await settingsRepo.getAll();
    const expirationDays = settings.invitationExpirationDays || 7;

    const token = generateInvitationToken();
    const expiresAt = new Date(Date.now() + expirationDays * 24 * 60 * 60 * 1000).toISOString();

    const updatedUser = await usersRepo.updateInvitationToken(userId, token, expiresAt);

    if (!updatedUser) {
      return Result.fail('Failed to update invitation token', 'UPDATE_FAILED');
    }

    const appUrl = settings.appUrl || '';
    const inviteUrl = `${appUrl}${CONSOLE_BASE_PATH}/accept-invitation?token=${token}`;

    const emailResult = await emailService.sendInvitationEmail(
      { email: updatedUser.email, name: updatedUser.name },
      {
        inviteUrl,
        inviterName,
        expiresInDays: expirationDays,
      }
    );

    if (!emailResult.success) {
      logger.warn('Failed to send invitation email', {
        userId: updatedUser.id,
        email: updatedUser.email,
        error: emailResult.error,
      });
    }

    logger.info('Invitation resent', {
      userId: updatedUser.id,
      email: updatedUser.email,
    });

    return Result.ok(updatedUser);
  },

  async validateToken(token: string): Promise<Result<{ email: string; name: string }>> {
    const user = await usersRepo.findByInvitationToken(token);

    if (!user) {
      return Result.fail('Invalid invitation token', 'INVALID_TOKEN');
    }

    if (user.invitationTokenExpiresAt && new Date(user.invitationTokenExpiresAt) < new Date()) {
      return Result.fail('Invitation has expired', 'TOKEN_EXPIRED');
    }

    if (user.invitationAcceptedAt) {
      return Result.fail('Invitation has already been accepted', 'ALREADY_ACCEPTED');
    }

    return Result.ok({
      email: user.email,
      name: user.name,
    });
  },

  async acceptInvitation(
    input: AcceptInvitationInput,
    ipAddress?: string,
    userAgent?: string
  ): Promise<Result<AcceptInvitationResult>> {
    const userWithToken = await usersRepo.findByInvitationToken(input.token);

    if (!userWithToken) {
      return Result.fail('Invalid invitation token', 'INVALID_TOKEN');
    }

    if (
      userWithToken.invitationTokenExpiresAt &&
      new Date(userWithToken.invitationTokenExpiresAt) < new Date()
    ) {
      return Result.fail('Invitation has expired', 'TOKEN_EXPIRED');
    }

    if (userWithToken.invitationAcceptedAt) {
      return Result.fail('Invitation has already been accepted', 'ALREADY_ACCEPTED');
    }

    if (!input.name || input.name.trim().length < 2) {
      return Result.fail('Name must be at least 2 characters', 'INVALID_NAME');
    }

    const policyCheck = await passwordPolicyService.validate(input.password ?? '');
    if (!policyCheck.success) return policyCheck;

    const passwordHash = await hashPassword(input.password);

    // The token must still be unconsumed, otherwise a concurrent accept already won
    const user = await usersRepo.acceptInvitation(
      userWithToken.id,
      input.token,
      passwordHash,
      input.name.trim()
    );

    if (!user) {
      return Result.fail('Invitation has already been accepted', 'ALREADY_ACCEPTED');
    }

    // Create session for auto-login
    const settings = await settingsRepo.getAll();
    const sessionMaxAgeSeconds = settings.sessionMaxAgeDays * 24 * 60 * 60;
    const expiresAt = new Date(Date.now() + sessionMaxAgeSeconds * 1000).toISOString();

    const session = await sessionsRepo.create({
      userId: user.id,
      expiresAt,
      ipAddress,
      userAgent,
    });

    await usersRepo.updateLastLogin(user.id);

    logger.info('Invitation accepted', {
      userId: user.id,
      email: user.email,
    });

    return Result.ok({ user, session });
  },
};
