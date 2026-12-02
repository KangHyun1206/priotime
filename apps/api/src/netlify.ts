import serverless from 'serverless-http';
import { isIP } from 'node:net';
import type { IncomingMessage } from 'node:http';
import type { Express } from 'express';
import { MongoStore } from 'connect-mongo';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { parseEnv } from './config/env.js';
import {
  connectDatabase,
  getServerlessDatabaseReadiness,
} from './db/connection.js';
import { User } from './db/models/user.js';
import { Project } from './db/models/project.js';
import { Friendship, Invitation } from './db/models/social.js';
import { PersonalNote, PeerReview, Message } from './db/models/teamwork.js';
import { NotificationState } from './db/models/notification-state.js';
import { AiUsage } from './db/models/ai-usage.js';
import { createGeminiProvider } from './modules/ai/gemini.js';
import { createTaskGeminiProvider } from './modules/ai/task-assistant.js';
import { createReplanGeminiProvider } from './modules/ai/replanning.js';

export interface NetlifyEvent {
  path: string;
  httpMethod: string;
  headers: Record<string, string | undefined>;
  body?: string | null;
  isBase64Encoded?: boolean;
  rawUrl?: string;
  queryStringParameters?: Record<string, string> | null;
  multiValueQueryStringParameters?: Record<string, string[]> | null;
}
export function adaptNetlifyApp(app: Express) {
  // Only this Netlify entry establishes HTTPS; the general Node server keeps its trust policy.
  app.set('trust proxy', false);
  const wrapped = serverless(app, {
    request: (req: IncomingMessage, event: NetlifyEvent) => {
      Object.defineProperty(req.socket, 'encrypted', {
        value: true,
        configurable: true,
      });
      const supplied = event.headers['x-nf-client-connection-ip'];
      const ip = supplied && isIP(supplied) ? supplied : '127.0.0.1';
      Object.defineProperty(req, 'ip', { value: ip, configurable: true });
      Object.defineProperty(req.socket, 'remoteAddress', {
        value: ip,
        configurable: true,
      });
    },
  });
  return (
    event: NetlifyEvent,
    context: { callbackWaitsForEmptyEventLoop?: boolean } = {},
  ) => {
    context.callbackWaitsForEmptyEventLoop = false;
    const path = event.path.startsWith('/.netlify/functions/api')
      ? '/api' + event.path.slice('/.netlify/functions/api'.length)
      : event.path;
    const headers = Object.fromEntries(
      Object.entries(event.headers ?? {}).map(([key, value]) => [
        key.toLowerCase(),
        value,
      ]),
    );
    delete headers['x-forwarded-for'];
    delete headers['x-forwarded-proto'];
    return wrapped({ ...event, path, rawPath: path, headers }, context);
  };
}
let initialized: ReturnType<typeof initialize> | undefined;
async function initialize() {
  const env = parseEnv({ ...process.env, NODE_ENV: 'production' });
  await connectDatabase(env.MONGODB_URI!);
  await Promise.all([
    User.init(),
    Project.init(),
    Friendship.init(),
    Invitation.init(),
    PersonalNote.init(),
    PeerReview.init(),
    Message.init(),
    NotificationState.init(),
    AiUsage.init(),
  ]);
  const store = MongoStore.create({
    client: mongoose.connection.getClient(),
    touchAfter: 24 * 60 * 60,
    ttl: 7 * 24 * 60 * 60,
  });
  store.on('error', () => console.error('세션 저장소 연결 오류'));
  return adaptNetlifyApp(
    createApp(
      getServerlessDatabaseReadiness,
      {
        store,
        origin: env.APP_ORIGIN,
        sessionSecret: env.SESSION_SECRET!,
        secureCookies: true,
      },
      {
        provider: createGeminiProvider(env.GEMINI_API_KEY, env.GEMINI_MODEL),
        taskProvider: createTaskGeminiProvider(
          env.GEMINI_API_KEY,
          env.GEMINI_MODEL,
        ),
        replanProvider: createReplanGeminiProvider(
          env.GEMINI_API_KEY,
          env.GEMINI_MODEL,
        ),
        dailyLimit: env.AI_DAILY_LIMIT,
      },
    ),
  );
}
export async function handler(
  event: NetlifyEvent,
  context: { callbackWaitsForEmptyEventLoop?: boolean } = {},
) {
  try {
    initialized ??= initialize();
    const run = await initialized;
    return await run(event, context);
  } catch (error: unknown) {
    // Log only the failure category; driver messages may contain credentials.
    console.error('API_INITIALIZATION_FAILED', {
      type: error instanceof Error ? error.name : 'Unknown',
      location:
        error instanceof Error
          ? error.stack?.split('\n').slice(1, 3)
          : undefined,
      environmentInvalid:
        error instanceof Error &&
        error.message.startsWith('환경변수 설정 오류:'),
    });
    initialized = undefined;
    return {
      statusCode: 503,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
      body: JSON.stringify({
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: '서버 설정 또는 데이터베이스 연결을 확인하세요.',
        },
      }),
    };
  }
}
