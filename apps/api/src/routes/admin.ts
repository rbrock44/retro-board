import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { and, count, eq, isNull, ne } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { BUILT_IN_TEMPLATES, MAX_STORAGE_GB_LIMIT, MAX_UPLOAD_MB_LIMIT, withFeatureDefaults, type InstanceSettings, type InstanceSettingsAdminDto, type TemplateDto } from '@retro/shared';
import { backupStream, restoreBackup } from '../lib/backup';
import { getOverrides, getSettings, launchDefaults, saveOverrides } from '../lib/instance';
import { newId } from '../lib/ids';
import { HttpError, badRequest, noContent, notFound, parse, requireAdmin, zColor } from '../lib/http';
import { deleteUserSessions } from '../auth/sessions';
import { toUserDto } from '../auth/users';
import type { Ctx } from '../context';
import { templates, users } from '../db/schema';
import { uploadUsage } from '../lib/storage-usage';
import { checkForUpdate, updateStatus } from '../lib/updates';
import { requestUpdate } from '../lib/update-request';


/** Instance-level administration. Team-level roles live in routes/teams.ts. */
export async function adminRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db } = ctx;

  app.get('/api/admin/users', async req => {
    requireAdmin(req);
    const rows = await db.select().from(users).orderBy(users.name);
    return rows.map(u => toUserDto(u, { withEmail: true, admin: true }));
  });

  app.patch('/api/admin/users/:userId', async (req, reply) => {
    const me = requireAdmin(req);
    const { userId } = req.params as { userId: string };
    const body = parse(z.object({ role: z.enum(['admin', 'user']).optional(), disabled: z.boolean().optional() }), req.body);
    const [target] = await db.select().from(users).where(eq(users.id, userId));
    if (!target) throw notFound('User');
    const demoting = (body.role === 'user' && target.role === 'admin') || (body.disabled && target.role === 'admin');
    if (demoting) {
      const [others] = await db.select({ n: count() }).from(users)
        .where(and(eq(users.role, 'admin'), eq(users.disabled, false), ne(users.id, userId)));
      if (Number(others.n) === 0) throw badRequest('There must be at least one active admin');
    }
    if (target.id === me.id && body.disabled) throw badRequest('You cannot disable yourself');
    await db.update(users).set({ role: body.role ?? target.role, disabled: body.disabled ?? target.disabled }).where(eq(users.id, userId));
    if (body.disabled) await deleteUserSessions(db, userId);
    return noContent(reply);
  });

  // ---- Your Data: backup and restore ----

  app.get('/api/admin/backup', async (req, reply) => {
    requireAdmin(req);
    const stamp = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '');
    reply.header('content-type', 'application/gzip');
    reply.header('content-disposition', `attachment; filename="retro-board-${stamp}.tar.gz"`);
    reply.header('cache-control', 'no-store');
    return reply.send(await backupStream(ctx));
  });

  /** Replaces all data with an uploaded backup. Everyone (including whoever restores) signs in again afterwards. */
  app.post('/api/admin/restore', async req => {
    requireAdmin(req);
    const file = await req.file({ limits: { fileSize: 20 * 1024 ** 3, files: 1 } });
    if (!file) throw badRequest('No file was sent');
    const dir = await mkdtemp(join(tmpdir(), 'retro-restore-'));
    try {
      const path = join(dir, 'backup.tar.gz');
      await pipeline(file.file, createWriteStream(path));
      if (file.file.truncated) throw new HttpError(413, 'That file is too big');
      return await restoreBackup(ctx, path);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  // ---- Customize: instance-wide settings ----

  const instanceTemplates = async (): Promise<TemplateDto[]> =>
    (await db.select().from(templates).where(isNull(templates.teamId)).orderBy(templates.name))
      .map(t => ({ id: t.id, name: t.name, description: t.description, columns: t.columns, builtIn: false, instance: true }));

  const adminDto = async (): Promise<InstanceSettingsAdminDto> => ({
    settings: await getSettings(ctx),
    launchDefaults: launchDefaults(ctx),
    overridden: Object.keys(await getOverrides(ctx)) as (keyof InstanceSettings)[],
    templates: [...(await instanceTemplates()), ...BUILT_IN_TEMPLATES],
    storage: {
      location: ctx.config.dataLocation,
      database: ctx.config.databaseUrl.startsWith('postgres') ? 'Postgres' : ctx.config.databaseUrl,
      uploads: ctx.config.storage.driver === 's3' ? `S3 bucket ${ctx.config.storage.bucket}` : ctx.config.storage.dir,
      used: await uploadUsage(db),
    },
  });

  app.get('/api/admin/settings', async req => {
    requireAdmin(req);
    return adminDto();
  });

  const zTheme = z.object({ preset: z.string().max(40), tokens: z.record(z.string(), z.string()) });

  app.patch('/api/admin/settings', async req => {
    requireAdmin(req);
    const body = parse(z.object({
      siteName: z.string().trim().min(1, 'give the site a name').max(60).optional(),
      theme: zTheme.nullable().optional(),
      defaultTemplateId: z.string().max(64).optional(),
      allowAnonymous: z.boolean().optional(),
      features: z.record(z.string(), z.boolean()).optional(),
      signup: z.enum(['open', 'invite', 'closed']).optional(),
      maxImageMb: z.number().int().min(1, 'At least 1 MB').max(MAX_UPLOAD_MB_LIMIT, `At most ${MAX_UPLOAD_MB_LIMIT} MB`).optional(),
      maxVideoMb: z.number().int().min(1, 'At least 1 MB').max(MAX_UPLOAD_MB_LIMIT, `At most ${MAX_UPLOAD_MB_LIMIT} MB`).optional(),
      maxStorageGb: z.number().positive('More than 0 GB').max(MAX_STORAGE_GB_LIMIT).nullable().optional(),
      updateCheck: z.boolean().optional(),
      /** Settings to put back to their launch default */
      reset: z.array(z.enum(['siteName', 'theme', 'defaultTemplateId', 'features', 'allowAnonymous', 'signup', 'maxImageMb', 'maxVideoMb', 'maxStorageGb', 'updateCheck'])).default([]),
    }), req.body);
    const { reset, ...set } = body;
    if (set.defaultTemplateId && !(await adminDto()).templates.some(t => t.id === set.defaultTemplateId)) {
      throw badRequest('Unknown template');
    }
    const clean = Object.fromEntries(Object.entries(set).filter(([, v]) => v !== undefined)) as Partial<InstanceSettings>;
    if (clean.features) clean.features = withFeatureDefaults({ ...(await getSettings(ctx)).features, ...clean.features });
    const wasChecking = (await getSettings(ctx)).updateCheck;
    await saveOverrides(ctx, clean, reset);
    // just turned on: the first look now, rather than whenever the daily timer next comes round
    if (!wasChecking && (await getSettings(ctx)).updateCheck) void checkForUpdate(ctx);
    return adminDto();
  });

  /** Updates: this version and GitHub's last answer. Asks nobody */
  app.get('/api/admin/updates', async req => {
    requireAdmin(req);
    return updateStatus(ctx);
  });

  /** Update Now: asks the server's watcher (./launch.sh update-button) to run ./launch.sh update */
  app.post('/api/admin/updates/install', async req => {
    const me = requireAdmin(req);
    const now = await updateStatus(ctx);
    if (!now.oneClick.available) {
      throw new HttpError(409, "One-click updates aren't set up on this server. Run ./launch.sh update-button there once (Linux), or ./launch.sh update to update by hand.");
    }
    if (!(await requestUpdate(db, me.id, now.latest?.version ?? 'newest'))) throw new HttpError(409, 'An update is already on its way');
    return updateStatus(ctx);
  });

  /** Check for Updates: asks GitHub for the newest release now */
  app.post('/api/admin/updates/check', async req => {
    requireAdmin(req);
    return checkForUpdate(ctx);
  });

  /** Templates every team can pick from, alongside the built-in ones and their own. */
  app.post('/api/admin/templates', async req => {
    requireAdmin(req);
    const body = parse(z.object({
      name: z.string().trim().min(1).max(80),
      description: z.string().max(300).default(''),
      columns: z.array(z.object({ title: z.string().trim().min(1).max(80), color: zColor, description: z.string().max(300).optional() })).min(1).max(12),
    }), req.body);
    const [t] = await db.insert(templates).values({ id: newId(), teamId: null, ...body }).returning();
    return { id: t.id, name: t.name, description: t.description, columns: t.columns, builtIn: false, instance: true } satisfies TemplateDto;
  });
}
