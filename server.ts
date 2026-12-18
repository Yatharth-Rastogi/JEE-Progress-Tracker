import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  return JSON.parse(raw) as FirebaseAppletConfig;
}

const firebaseConfig = loadFirebaseConfig();
const TOKEN_REGEX = /^[a-zA-Z0-9_-]{32,128}$/;
const VALID_SECTIONS = new Set([
  'all',
  'overview',
  'subjects',
  'priorities',
  'revisions',
  'practice',
  'mocks',
  'errors',
  'notes',
  'chapters',
]);
const VALID_SUBJECTS = new Set(['Physics', 'Chemistry', 'Mathematics']);
const VALID_FORMATS = new Set(['json', 'markdown', 'md', 'text']);

interface RateBucket {
  count: number;
  resetAt: number;
}

const apiRateBuckets = new Map<string, RateBucket>();
const authFailureBuckets = new Map<string, RateBucket>();

function consumeRateBucket(
  buckets: Map<string, RateBucket>,
  key: string,
  limit: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  if (buckets.size > 5000) {
    for (const [k, v] of buckets.entries()) {
      if (v.resetAt <= now) buckets.delete(k);
    }
  }
  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  existing.count += 1;
  if (existing.count > limit) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function getClientIp(req: Request): string {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function getBaseUrl(req: Request): string {
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = typeof protoHeader === 'string' ? protoHeader.split(',')[0].trim() : req.protocol || 'https';
  const host = req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000';
  const resolvedHost = typeof host === 'string' ? host.split(',')[0].trim() : String(host);
  return `${proto}://${resolvedHost}`;
}

function isOriginAllowed(originHeader: string | undefined, req: Request): boolean {
  if (!originHeader) return false;
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return false;
  }
  if (parsedOrigin.protocol !== 'https:' && parsedOrigin.protocol !== 'http:') {
    return false;
  }
  const normalizedOrigin = parsedOrigin.origin;

  try {
    if (normalizedOrigin === new URL(getBaseUrl(req)).origin) {
      return true;
    }
  } catch {}

  if (process.env.APP_URL) {
    try {
      if (normalizedOrigin === new URL(process.env.APP_URL).origin) {
        return true;
      }
    } catch {}
  }

  if (process.env.ALLOWED_ORIGINS) {
    const customAllowed = process.env.ALLOWED_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const candidate of customAllowed) {
      try {
        if (normalizedOrigin === new URL(candidate).origin) {
          return true;
        }
      } catch {}
    }
  }

  if (
    process.env.NODE_ENV !== 'production' &&
    (parsedOrigin.hostname === 'localhost' || parsedOrigin.hostname === '127.0.0.1')
  ) {
    return true;
  }

  return false;
}

function setAgentCorsHeaders(req: Request, res: Response): void {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  if (origin && isOriginAllowed(origin, req)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, x-api-key, Content-Type');
  res.setHeader('Cache-Control', 'no-store');
}

function extractApiToken(req: Request): { token: string | null; usedQueryParam: boolean } {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const candidate = authHeader.slice(7).trim();
    if (candidate) return { token: candidate, usedQueryParam: false };
  }
  const headerKey = req.headers['x-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return { token: headerKey.trim(), usedQueryParam: false };
  }
  const queryKey = req.query.key ?? req.query.token;
  if (queryKey !== undefined) {
    return { token: null, usedQueryParam: true };
  }
  return { token: null, usedQueryParam: false };
}

function formatStatusAsMarkdown(data: any): string {
  const lines: string[] = [];
  const ov = data?.overview;
  lines.push('# JEE Preparation Live Status');
  if (data?.syncedAt) {
    lines.push(`Last Synced: ${data.syncedAt}`);
  }
  lines.push('');

  if (ov) {
    lines.push('## Overview');
    lines.push(`- Target Exam: JEE ${ov.targetExamYear} (${ov.examCountdown?.sessionLabel || ''} — ${ov.examCountdown?.daysLeft ?? '?'} days left)`);
    lines.push(`- Overall Mastery: ${ov.overallMasteryPercent}% | Avg Theory: ${ov.averageTheoryPercent}%`);
    lines.push(`- Daily Question Goal: ${ov.attemptedToday}/${ov.dailyGoalQuestions} today (${ov.dailyGoalProgressPercent}%) | Streak: ${ov.streakDays} days`);
    lines.push(`- Syllabus Status: ${ov.completedChaptersCount} Completed, ${ov.inProgressChaptersCount} In Progress, ${ov.notStartedChaptersCount} Not Started (out of ${ov.totalChapters})`);
    if (ov.weaknessDistribution) {
      const w = ov.weaknessDistribution;
      lines.push(`- Weakness Breakdown: ${w.strong} Strong, ${w.moderate} Moderate, ${w.weak} Weak, ${w.veryWeak} Very Weak`);
    }
    lines.push('');
  }

  if (Array.isArray(data?.subjects) && data.subjects.length > 0) {
    lines.push('## Subject Breakdown');
    for (const s of data.subjects) {
      lines.push(`- **${s.subject}**: Mastery ${s.masteryPercent}%, Theory ${s.theoryPercent}%, PYQs ${s.pyqAttempted} (${s.pyqAccuracyPercent}% acc), Weak/Very Weak: ${s.weakOrVeryWeakCount}/${s.chapterCount}`);
    }
    lines.push('');
  }

  if (data?.priorityFocus?.criticalAndHighWeakChapters?.length) {
    lines.push('## Priority Weak Chapters (High/Critical)');
    for (const ch of data.priorityFocus.criticalAndHighWeakChapters.slice(0, 10)) {
      lines.push(`- [${ch.subject}] ${ch.name} (${ch.priority}, ${ch.historicalWeightage || 'N/A'}) — Theory ${ch.theoryPercent}%, PYQs ${ch.pyqAttempted} (${ch.pyqAccuracyPercent}% acc), Mastery ${ch.masteryPercent}% (${ch.weaknessLevel})`);
    }
    lines.push('');
  }

  if (data?.priorityFocus?.activeStudyRoomChapter) {
    const a = data.priorityFocus.activeStudyRoomChapter;
    const durLabel = a.videoDuration || a.videoDurationFormatted || 'N/A';
    const remText = typeof a.videoRemainingMinutes === 'number' ? ` (~${a.videoRemainingMinutes}m left)` : '';
    const linkText = a.videoUrl ? ` | Video: ${a.videoUrl}` : '';
    lines.push('## Active Study Room Chapter');
    lines.push(
      `- [${a.subject}] ${a.name} — Theory ${a.theoryPercent}% | Watched ${a.videoCurrentTimeFormatted || '00:00'} / ${durLabel}${remText}${linkText}`
    );
    lines.push('');
  }

  if (data?.priorityFocus?.inProgressLectures?.length) {
    lines.push('## In-Progress Lectures');
    for (const ch of data.priorityFocus.inProgressLectures) {
      const durLabel = ch.videoDuration || ch.videoDurationFormatted || 'N/A';
      const remText = typeof ch.videoRemainingMinutes === 'number' ? ` (~${ch.videoRemainingMinutes}m left)` : '';
      const linkText = ch.videoUrl ? ` | Video: ${ch.videoUrl}` : '';
      lines.push(
        `- [${ch.subject}] ${ch.name} — Theory ${ch.theoryPercent}% | Watched ${ch.videoCurrentTimeFormatted || '00:00'} / ${durLabel}${remText}${linkText}`
      );
    }
    lines.push('');
  }

  if (data?.priorityFocus?.dueForRevision?.length) {
    lines.push('## Chapters Due for Revision');
    for (const ch of data.priorityFocus.dueForRevision.slice(0, 10)) {
      lines.push(`- [${ch.subject}] ${ch.name} — Next: ${ch.nextRevisionStep} (Mastery ${ch.masteryPercent}%)`);
    }
    lines.push('');
  }

  if (Array.isArray(data?.recentPracticeSessions) && data.recentPracticeSessions.length > 0) {
    lines.push('## Recent Practice Sessions');
    for (const p of data.recentPracticeSessions.slice(0, 8)) {
      const hasFixedSet =
        typeof p.totalQuestions === 'number' && p.totalQuestions >= p.attempted && p.totalQuestions > 0;
      const attemptPart = hasFixedSet
        ? `${p.attempted}/${p.totalQuestions} attempted (${p.skipped ?? Math.max(0, p.totalQuestions - p.attempted)} skipped, ${p.attemptRatePercent ?? Math.round((p.attempted / p.totalQuestions) * 100)}% rate)`
        : `${p.attempted} attempted (open practice, total set size not logged)`;
      const scorePart =
        hasFixedSet && typeof p.maxScore === 'number'
          ? `${p.score}/${p.maxScore} marks`
          : `${p.score} marks`;
      const timePart =
        typeof p.durationMinutes === 'number' && p.durationMinutes > 0
          ? ` | ${p.durationMinutes} mins${typeof p.avgSecondsPerQuestion === 'number' ? ` (${p.avgSecondsPerQuestion}s/Q)` : ''}`
          : '';
      lines.push(
        `- ${p.date} · [${p.subject}] ${p.chapterName} (${p.type}, ${p.source}): ${attemptPart} | ${p.correct} right (${p.accuracy}% acc) | ${scorePart}${timePart}`
      );
    }
    lines.push('');
  }

  if (data?.mockTests?.recentMocks?.length) {
    lines.push('## Recent Mock Tests');
    for (const m of data.mockTests.recentMocks.slice(0, 5)) {
      const timeUsed = m.timeTakenMinutes || m.durationMinutes;
      const timeText = timeUsed ? ` | ${timeUsed}m` : '';
      const qText =
        typeof m.totalQuestions === 'number' && typeof m.totalAttempted === 'number'
          ? ` | ${m.totalAttempted}/${m.totalQuestions} Qs`
          : '';
      lines.push(
        `- ${m.date} · ${m.title} (${m.testType}): ${m.totalScore}/${m.maxScore} (${m.overallAccuracy}% acc${qText}${timeText})`
      );
    }
    lines.push('');
  }

  if (data?.errorLogSummary) {
    lines.push(`## Error Notebook: ${data.errorLogSummary.unresolvedCount} Unresolved / ${data.errorLogSummary.totalLogged} Total`);
    if (Array.isArray(data.errorLogSummary.unresolvedItems)) {
      for (const e of data.errorLogSummary.unresolvedItems.slice(0, 8)) {
        lines.push(`- [${e.subject} · ${e.chapterName}] (${e.errorType}) ${e.correctConcept} -> Action: ${e.actionItem}`);
      }
    }
    lines.push('');
  }

  if (Array.isArray(data?.allChaptersCompact) && data.allChaptersCompact.length > 0) {
    lines.push('## All Chapters (Progress & One-Shot Videos)');
    for (const ch of data.allChaptersCompact) {
      const durText = ch.videoDuration ? ` (${ch.videoDuration})` : '';
      const linkText = ch.videoUrl ? ` | Video${durText}: ${ch.videoUrl}` : '';
      lines.push(
        `- [${ch.subject}] ${ch.name} (${ch.priority}) — Theory ${ch.theoryPercent}%, PYQs ${ch.pyqAttempted} (${ch.pyqAccuracyPercent}% acc), Mastery ${ch.masteryPercent}% (${ch.weaknessLevel})${linkText}`
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}

function filterPayload(
  payload: any,
  section: string,
  subjectFilter?: string
): Record<string, any> {
  const validSubjects = new Set(['Physics', 'Chemistry', 'Mathematics']);
  const subj = subjectFilter && validSubjects.has(subjectFilter) ? subjectFilter : null;

  const filterBySubject = (items: any[]) =>
    subj ? items.filter((item) => item?.subject === subj) : items;

  const normalized: Record<string, any> = {
    schemaVersion: payload.schemaVersion || '1.0',
    generatedAt: payload.generatedAt,
    syncedAt: payload.syncedAt,
  };

  if (section === 'all' || section === 'overview') {
    normalized.overview = payload.overview;
  }

  if (section === 'all' || section === 'subjects') {
    normalized.subjects = subj && Array.isArray(payload.subjects)
      ? payload.subjects.filter((s: any) => s.subject === subj)
      : payload.subjects;
  }

  if (section === 'all' || section === 'priorities' || section === 'revisions') {
    const pf = payload.priorityFocus || {};
    normalized.priorityFocus = {
      ...(section === 'revisions'
        ? {}
        : {
            criticalAndHighWeakChapters: filterBySubject(pf.criticalAndHighWeakChapters || []),
            inProgressLectures: filterBySubject(pf.inProgressLectures || []),
            activeStudyRoomChapter: pf.activeStudyRoomChapter || null,
          }),
      dueForRevision: filterBySubject(pf.dueForRevision || []),
    };
  }

  if (section === 'all' || section === 'practice') {
    normalized.recentPracticeSessions = filterBySubject(payload.recentPracticeSessions || []);
  }

  if (section === 'all' || section === 'mocks') {
    normalized.mockTests = payload.mockTests;
  }

  if (section === 'all' || section === 'errors') {
    if (payload.errorLogSummary) {
      normalized.errorLogSummary = {
        ...payload.errorLogSummary,
        ...(Array.isArray(payload.errorLogSummary.unresolvedItems)
          ? { unresolvedItems: filterBySubject(payload.errorLogSummary.unresolvedItems) }
          : {}),
      };
    }
  }

  if ((section === 'all' || section === 'notes') && Array.isArray(payload.studyNotesAndBookmarks)) {
    normalized.studyNotesAndBookmarks = filterBySubject(payload.studyNotesAndBookmarks);
  }

  if ((section === 'all' || section === 'chapters') && Array.isArray(payload.allChaptersCompact)) {
    normalized.allChaptersCompact = filterBySubject(payload.allChaptersCompact);
  }

  return normalized;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline security headers (iframe-compatible for AI Studio preview, popup-compatible for Google Sign-In)
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    const proto =
      typeof req.headers['x-forwarded-proto'] === 'string'
        ? req.headers['x-forwarded-proto'].split(',')[0].trim()
        : req.protocol;
    if (proto === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Rate limit all /api/* routes to prevent abuse and Firestore quota exhaustion
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'OPTIONS') {
      next();
      return;
    }
    const clientIp = getClientIp(req);
    const { allowed, retryAfterSec } = consumeRateBucket(apiRateBuckets, clientIp, 60, 60_000);
    if (!allowed) {
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Too many API requests. Please wait a moment and try again.',
      });
      return;
    }
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, service: 'jee-mastery-agent-api' });
  });

  app.use('/api/agent', (req: Request, res: Response, next: NextFunction) => {
    setAgentCorsHeaders(req, res);
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/agent/openapi.json', (req: Request, res: Response) => {
    const serverUrl = getBaseUrl(req);
    res.json({
      openapi: '3.1.0',
      info: {
        title: 'JEE Mastery Engine — Student Status Agent API',
        version: '1.0.0',
        description:
          'Read-only API allowing AI study coaches and automation agents to inspect a student’s live JEE Main & Advanced preparation status, weak chapters, mock scores, revision backlog, and mistake log.',
      },
      servers: [{ url: serverUrl }],
      security: [{ bearerAuth: [] }, { apiKeyHeader: [] }],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            description: 'Use the personal Agent API key created in Settings > AI Agent API Access.',
          },
          apiKeyHeader: {
            type: 'apiKey',
            in: 'header',
            name: 'x-api-key',
          },
        },
      },
      paths: {
        '/api/agent/status': {
          get: {
            operationId: 'getStudentJeeStatus',
            summary: 'Get live JEE preparation status summary for the student',
            parameters: [
              {
                name: 'section',
                in: 'query',
                required: false,
                schema: {
                  type: 'string',
                  enum: ['all', 'overview', 'subjects', 'priorities', 'revisions', 'practice', 'mocks', 'errors', 'notes', 'chapters'],
                  default: 'all',
                },
                description: 'Limit payload to a specific area of preparation.',
              },
              {
                name: 'subject',
                in: 'query',
                required: false,
                schema: {
                  type: 'string',
                  enum: ['Physics', 'Chemistry', 'Mathematics'],
                },
                description: 'Filter chapters, priorities, revisions, sessions, and errors to a single subject.',
              },
              {
                name: 'format',
                in: 'query',
                required: false,
                schema: {
                  type: 'string',
                  enum: ['json', 'markdown'],
                  default: 'json',
                },
                description: 'Return structured JSON (default) or a compact Markdown briefing.',
              },
            ],
            responses: {
              '200': {
                description: 'Live JEE preparation status payload.',
              },
              '400': {
                description: 'Invalid query parameter or API key format.',
              },
              '401': {
                description: 'Missing API key header.',
              },
              '403': {
                description: 'Agent API access is currently paused by the student.',
              },
              '404': {
                description: 'Invalid or revoked API key.',
              },
              '429': {
                description: 'Rate limit exceeded.',
              },
            },
          },
        },
      },
    });
  });

  const handleAgentStatus = async (req: Request, res: Response, _next: NextFunction) => {
    const clientIp = getClientIp(req);
    const { token, usedQueryParam } = extractApiToken(req);

    if (usedQueryParam && !token) {
      consumeRateBucket(authFailureBuckets, clientIp, 15, 300_000);
      res.status(401).json({
        error: 'URL query-string keys are disabled for security.',
        hint: 'Pass your key in Authorization: Bearer <token> or x-api-key header.',
      });
      return;
    }

    if (!token) {
      consumeRateBucket(authFailureBuckets, clientIp, 15, 300_000);
      res.status(401).json({
        error: 'Missing Agent API key.',
        hint: 'Pass your key in Authorization: Bearer <token> or x-api-key header.',
      });
      return;
    }

    if (!TOKEN_REGEX.test(token)) {
      const failCheck = consumeRateBucket(authFailureBuckets, clientIp, 15, 300_000);
      if (!failCheck.allowed) {
        res.setHeader('Retry-After', String(failCheck.retryAfterSec));
        res.status(429).json({ error: 'Too many invalid authentication attempts. Please try again later.' });
        return;
      }
      res.status(400).json({
        error: 'Invalid Agent API key format.',
      });
      return;
    }

    // Strict validation of query parameters before hitting upstream Firestore
    if (req.query.section !== undefined && typeof req.query.section !== 'string') {
      res.status(400).json({ error: 'Invalid section parameter.' });
      return;
    }
    if (req.query.subject !== undefined && typeof req.query.subject !== 'string') {
      res.status(400).json({ error: 'Invalid subject parameter.' });
      return;
    }
    if (req.query.format !== undefined && typeof req.query.format !== 'string') {
      res.status(400).json({ error: 'Invalid format parameter.' });
      return;
    }

    const section = typeof req.query.section === 'string' ? req.query.section.toLowerCase() : 'all';
    const subject = typeof req.query.subject === 'string' ? req.query.subject : undefined;
    const format = typeof req.query.format === 'string' ? req.query.format.toLowerCase() : 'json';

    if (!VALID_SECTIONS.has(section)) {
      res.status(400).json({ error: 'Unsupported section parameter.' });
      return;
    }
    if (subject !== undefined && !VALID_SUBJECTS.has(subject)) {
      res.status(400).json({ error: 'Unsupported subject parameter.' });
      return;
    }
    if (!VALID_FORMATS.has(format)) {
      res.status(400).json({ error: 'Unsupported format parameter.' });
      return;
    }

    const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
    const firestoreUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseConfig.projectId
    )}/databases/${encodeURIComponent(dbId)}/documents/agentFeeds/${encodeURIComponent(
      token
    )}?key=${encodeURIComponent(firebaseConfig.apiKey)}`;

    try {
      const upstream = await fetch(firestoreUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });

      if (upstream.status === 404) {
        const failCheck = consumeRateBucket(authFailureBuckets, clientIp, 15, 300_000);
        if (!failCheck.allowed) {
          res.setHeader('Retry-After', String(failCheck.retryAfterSec));
          res.status(429).json({ error: 'Too many invalid key lookups. Please try again later.' });
          return;
        }
        res.status(404).json({
          error: 'Agent API key not found or has been revoked.',
        });
        return;
      }

      if (!upstream.ok) {
        console.error('Firestore REST lookup failed with status:', upstream.status);
        res.status(502).json({
          error: 'Unable to fetch student status feed at the moment.',
        });
        return;
      }

      const docJson = (await upstream.json()) as {
        fields?: {
          enabled?: { booleanValue?: boolean };
          payloadJson?: { stringValue?: string };
          updatedAt?: { timestampValue?: string };
        };
      };

      const fields = docJson.fields;
      if (!fields) {
        res.status(404).json({ error: 'Feed document is empty.' });
        return;
      }

      if (fields.enabled?.booleanValue === false) {
        res.status(403).json({
          error: 'Agent API access is currently paused by the student in Settings.',
        });
        return;
      }

      const rawPayload = fields.payloadJson?.stringValue;
      if (!rawPayload) {
        res.status(404).json({ error: 'No published status snapshot available yet.' });
        return;
      }

      const parsedPayload = JSON.parse(rawPayload);
      parsedPayload.syncedAt = fields.updatedAt?.timestampValue || parsedPayload.generatedAt || null;

      const filtered = filterPayload(parsedPayload, section, subject);

      if (format === 'markdown' || format === 'md' || format === 'text') {
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
        res.send(formatStatusAsMarkdown(filtered));
        return;
      }

      res.json(filtered);
    } catch (err: any) {
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        res.status(504).json({ error: 'Upstream status lookup timed out.' });
        return;
      }
      console.error('Agent API error:', err?.message || 'Unknown error');
      res.status(500).json({ error: 'Internal server error fetching student status.' });
    }
  };

  app.get('/api/agent/status', handleAgentStatus);
  app.get('/api/agent/summary', handleAgentStatus);

  // Unknown /api/* routes return JSON 404 rather than HTML fallback
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      appType: 'spa',
      plugins: [
        {
          name: 'disable-vite-hmr-websocket',
          enforce: 'post',
          transform(code: string, id: string) {
            if (id.includes('vite/dist/client/client.mjs') || id.includes('@vite/client')) {
              return {
                code: code.replace(
                  /let wsTransport = createWebSocketModuleRunnerTransport\(\{[\s\S]*?\}\);/,
                  'let wsTransport = { async connect() {}, async disconnect() {}, send() {} };'
                ),
                map: null,
              };
            }
            return undefined;
          },
        },
      ],
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Final error handler to prevent leaking stack traces
  app.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (!res.headersSent) {
      res.status(500).json({ error: 'Unexpected server error.' });
    }
  });

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
