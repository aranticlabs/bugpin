import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config } from '../src/config';
import { closeDatabase, getDb, initDatabase } from '../src/database/database';
import { feedbackDashboardRepo } from '../src/database/repositories/feedback-dashboard.repo';
import { feedbackOverview } from '../src/services/feedback-analytics';
import type { FeedbackFilters, FeedbackListFilters } from '@shared/feedback';

const original = { ...config };
const now = Date.parse('2026-03-30T12:00:00Z');
const projects = [
  {
    id: 'a',
    name: 'Shop',
    categories: [
      { id: 'survey', label: 'How was it?', preset: 'rating' },
      { id: 'a-only', label: 'Suggestion', preset: 'custom' },
    ],
  },
  {
    id: 'b',
    name: 'Blog',
    categories: [
      { id: 'survey', label: 'Renamed', preset: 'rating' },
      { id: 'b-only', label: 'Suggestion', preset: 'custom' },
    ],
  },
];
const overview = (filters: FeedbackFilters = {}) =>
  feedbackOverview(
    { range: 7, timeZone: 'Europe/Berlin', ...filters },
    projects.filter((p) => !filters.projectId || p.id === filters.projectId),
    now,
    [{ id: 'survey', label: 'Global survey', preset: 'rating' }]
  );
let dir: string;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'feedback-analytics-'));
  Object.assign(config, {
    dbPath: ':memory:',
    screenshotsDir: dir,
    attachmentsDir: dir,
    brandingDir: dir,
    avatarsDir: dir,
  });
  await initDatabase();
  getDb().exec(`CREATE TABLE projects(id TEXT PRIMARY KEY, name TEXT, deleted_at TEXT);
    INSERT INTO projects VALUES ('a','Shop',NULL),('b','Blog',NULL),('c','Private',NULL),('d','Deleted','2026-01-01');`);
});
afterAll(() => {
  closeDatabase();
  Object.assign(config, original);
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  getDb().exec(`DROP TABLE IF EXISTS reports;
    CREATE TABLE reports(id TEXT PRIMARY KEY, project_id TEXT, title TEXT DEFAULT 'Title',source TEXT DEFAULT 'widget',
      original_destination TEXT DEFAULT 'feedback', original_category_preset TEXT DEFAULT 'rating',
      original_category_label TEXT DEFAULT 'Earlier label', original_category_id TEXT DEFAULT 'survey',
      category_id TEXT DEFAULT 'survey', original_description TEXT, created_at TEXT DEFAULT '2026-03-29T22:30:00Z',
      invitation_id TEXT, invitation_question TEXT, rating INTEGER, reviewed_at TEXT, promoted_at TEXT,
      status TEXT AS (CASE WHEN original_destination = 'reports' OR promoted_at IS NOT NULL THEN 'open' END),
      submission_id TEXT, UNIQUE(project_id,submission_id));`);
});

describe('feedback analytics', () => {
  it('counts deliberate submissions once, leaves gaps and drops deleted records', () => {
    getDb().exec(`INSERT OR IGNORE INTO reports(id,project_id,submission_id,rating) VALUES
      ('1','a','first',1),('retry','a','first',1),('2','a','second',4),('3','b','third',5);
      INSERT INTO reports(id,project_id,original_description,original_category_preset) VALUES ('4','a','Useful feedback','feedback');`);
    const data = overview();
    expect(data.current).toEqual({
      ratings: 3,
      average: 10 / 3,
      written: 1,
      requests: 0,
      satisfaction: 200 / 3,
    });
    expect(data.distribution).toEqual([1, 0, 0, 1, 1]);
    expect(data.trend).toHaveLength(7);
    expect(data.trend.slice(0, 6).every((point) => !point.ratings && !point.stars)).toBe(true);
    expect(data.trend[6]).toMatchObject({ ratings: 3, stars: 10 });
    expect(data.followUp.map((item) => item.id)).toEqual(['1']);
    expect(data.praise).toEqual([]);
    expect(data.sources).toEqual([{ source: 'widget', count: 4 }]);
    expect(data.categories).toEqual([
      { id: 'survey', label: 'Global survey', projectId: undefined, count: 4 },
    ]);
    expect(overview({ projectId: 'a' }).categories).toEqual([
      { id: 'survey', projectId: 'a', label: 'How was it?', count: 3 },
    ]);
    expect(overview({ projectId: 'b' }).categories[0].label).toBe('Renamed');
    expect(data.invitations).toEqual([]);
    expect(overview({ invitation: 'invited' }).current.ratings).toBe(0);
    expect(overview({ invitation: 'voluntary' }).current.ratings).toBe(3);
    getDb().exec('DELETE FROM reports WHERE rating IS NOT NULL');
    expect(overview().current).toMatchObject({
      ratings: 0,
      satisfaction: null,
      average: null,
      written: 1,
    });
  });

  it('keeps the original preset and message separate from operational categories and promotions', () => {
    getDb()
      .exec(`INSERT INTO reports(id,project_id,original_destination,original_category_preset,category_id,original_description,rating,source,promoted_at) VALUES
      ('request','a','feedback','feature-request','survey','Please add',1,'widget','2026-03-30'),
      ('bug','a','reports','bug-report','feature','Crash',2,'manual',NULL),
      ('comment','b','reports','rating','survey','Fast',4,'portal',NULL),
      ('custom','b','feedback','custom','question','Idea',NULL,'manual',NULL),
      ('message','b','reports','feedback','survey','Great',5,'widget',NULL),
      ('blank','b','feedback','rating','survey','   ',5,'widget',NULL),
      ('ordinary','a','reports','bug-report','survey','Error',NULL,'manual',NULL);`);
    expect(overview().current).toMatchObject({ written: 3, requests: 1, ratings: 5 });
    expect(overview().followUp.map((item) => item.id)).toEqual(['request', 'bug']);
    expect(overview().praise.map((item) => item.id)).toEqual(['message']);
    expect(overview().sources).toEqual([
      { source: 'widget', count: 3 },
      { source: 'manual', count: 2 },
      { source: 'portal', count: 1 },
    ]);
    expect(overview({ source: 'manual' }).followUp.map((item) => item.id)).toEqual(['bug']);
    expect(overview({ source: 'manual' }).current).toMatchObject({ ratings: 1, written: 1 });
    expect(overview({ source: 'portal' }).current.written).toBe(1);
    expect(overview().ratingOrigins).toEqual({
      feedback: { ratings: 2, average: 3 },
      reports: { ratings: 3, average: 11 / 3 },
    });
    expect(overview().featureRequests).toMatchObject({ feedback: 1, reports: 0, categoryId: null });
    expect(overview().featureRequests.latest.map((item) => item.id)).toEqual(['request']);
    const withRequests = feedbackOverview({ range: 7, timeZone: 'Europe/Berlin' }, projects, now, [
      { id: 'old-ideas', label: 'Old ideas', preset: 'feature-request', archived: true },
      { id: 'ideas', label: 'Ideas', preset: 'feature-request' },
    ]);
    expect(withRequests.featureRequests.categoryId).toBe('ideas');
    const list = (_inbox: 'feedback', filters: Partial<FeedbackListFilters> = {}) =>
      feedbackDashboardRepo.list(['a', 'b'], { status: 'all', ...filters }, 1);
    expect(list('feedback').entries.some((item) => item.review === null)).toBe(false);
    expect(list('feedback', { status: 'new' }).total).toBe(2);
    expect(list('feedback').entries.map((item) => item.id)).not.toContain('request');
    expect(overview().followUp.map((item) => item.id)).toContain('request');
    expect(list('feedback', { status: 'new' }).facets).toEqual({
      status: { all: 2, new: 2, reviewed: 0 },
      ratings: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 1, none: 1 },
      categories: [
        { id: 'question', projectId: 'b', count: 1 },
        { id: 'survey', projectId: 'b', count: 1 },
      ],
      sources: [
        { source: 'manual', count: 1 },
        { source: 'widget', count: 1 },
      ],
    });
    expect(list('feedback', { rating: '1' }).total).toBe(0);
    expect(list('feedback', { rating: 'none' }).entries.map((item) => item.id)).toEqual(['custom']);
    expect(list('feedback', { search: 'IDEA' }).entries.map((item) => item.id)).toEqual(['custom']);
    expect(list('feedback', { categoryId: 'question' }).total).toBe(1);
    expect(list('feedback', { source: 'manual' }).entries.map((item) => item.id)).toEqual([
      'custom',
    ]);
    expect(list('feedback', { categoryId: 'uncategorized' }).total).toBe(0);
    expect(overview().outstanding).toBe(2);
  });

  it('keeps title-only submissions in the queue without counting them as messages', () => {
    getDb()
      .exec(`INSERT INTO reports(id,project_id,original_category_preset,title,original_category_id,category_id) VALUES
      ('1','a','custom','Dark mode please','a-only','survey'),
      ('2','a','bug-report','Cannot save','survey','a-only');`);
    const data = overview({ categoryId: 'a-only' });
    expect(data.current.written).toBe(0);
    expect(data.categories).toMatchObject([{ id: 'a-only', count: 1 }]);
    expect(data.followUp).toEqual([]);
    expect(data.outstanding).toBe(2);
  });

  it('limits filters, records, counts and review links to accessible live projects at every age', () => {
    getDb()
      .exec(`INSERT INTO reports(id,project_id,original_category_id,rating,invitation_id,invitation_question) VALUES
      ('1','a','a-only',4,'shop','Shop?'),('2','a','a-only',5,'shop','Laden?'),
      ('3','b','b-only',2,'shop','Blog?'),('4','a','survey',1,NULL,'Anonymous?'),
      ('5','c','secret',5,'secret','Private?'),('6','d','deleted',4,'deleted','Deleted?');
      INSERT INTO reports(id,project_id,created_at,rating) VALUES
      ('old','b','2020-06-01',2),('prior','b','2026-03-23T22:59:59Z',1);`);
    const data = overview();
    expect(data.outstanding).toBe(6);
    expect(data.current.ratings).toBe(4);
    expect(data.previous?.ratings).toBe(1);
    expect(data.categoryOptions).toMatchObject([
      { id: 'survey', label: 'Global survey' },
      { id: 'b-only', label: 'Suggestion', projectName: 'Blog' },
      { id: 'a-only', label: 'Suggestion', projectName: 'Shop' },
    ]);
    expect(data.invitations.map((p) => p.id)).toEqual(['shop', 'shop']);
    expect(overview({ invitationId: 'shop', invitationProjectId: 'a' }).current.average).toBe(4.5);
    expect(overview({ invitationId: 'shop', invitationProjectId: 'c' }).current.ratings).toBe(0);
    expect(overview({ categoryId: 'a-only' }).current.ratings).toBe(2);
    expect(overview({ invitation: 'invited' }).current.ratings).toBe(4);
    expect(overview({ invitation: 'voluntary' }).outstanding).toBe(6);
    const filtered = overview({
      projectId: 'b',
      categoryId: 'b-only',
      source: 'manual',
      invitationId: 'shop',
      invitationProjectId: 'b',
    });
    expect(filtered.current.ratings).toBe(0);
    const newItems = feedbackDashboardRepo.list(['b'], { status: 'new' }, 1);
    expect(filtered.outstanding).toBe(newItems.total);
    expect(newItems.entries.map((item) => item.id)).toContain('old');
    expect(feedbackOverview({ range: 'all' }, projects, now).previous).toBeNull();
    expect(feedbackOverview({ range: 'all' }, [], now).followUp).toEqual([]);
    expect(feedbackDashboardRepo.list(['a', 'd'], { status: 'all' }, 1).total).toBe(3);
  });
});
