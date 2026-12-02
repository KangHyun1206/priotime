import { NotificationState } from './db/models/notification-state.js';
import { PersonalNote, PeerReview, Message } from './db/models/teamwork.js';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import MongoStore from 'connect-mongo';
import { User } from './db/models/user.js';
import { Project } from './db/models/project.js';
import { Friendship, Invitation } from './db/models/social.js';
import { SESSION_LIFETIME_MS } from './modules/auth/session.js';
import { createApp } from './app.js';
import { createGeminiProvider } from './modules/ai/gemini.js';
import { createTaskGeminiProvider } from './modules/ai/task-assistant.js';
import { createReplanGeminiProvider } from './modules/ai/replanning.js';
import { parseEnv } from './config/env.js';
import {
  connectDatabase,
  disconnectDatabase,
  getDatabaseReadiness,
} from './db/connection.js';

dotenv.config({
  path: fileURLToPath(new URL('../../../.env', import.meta.url)),
  quiet: true,
});

async function main() {
  const env = parseEnv(process.env);
  if (env.MONGODB_URI) {
    try {
      await connectDatabase(env.MONGODB_URI);
      console.info('MongoDB 연결 완료');
    } catch {
      // 드라이버 오류에는 자격증명이 있을 수 있으므로 원문을 출력하지 않습니다.
      throw new Error(
        'MongoDB 연결 실패: MONGODB_URI와 DB 실행 상태를 확인하세요.',
      );
    }
  } else {
    console.warn(
      'MongoDB 미설정: API 상태 확인만 가능합니다. /api/ready는 503을 반환합니다.',
    );
  }
  let sessionStore: MongoStore | undefined;
  if (env.MONGODB_URI && env.SESSION_SECRET) {
    await Promise.all([
      NotificationState.init(),
      PersonalNote.init(),
      PeerReview.init(),
      Message.init(),
      User.init(),
      Project.init(),
      Friendship.init(),
      Invitation.init(),
    ]);
    sessionStore = MongoStore.create({
      mongoUrl: env.MONGODB_URI,
      collectionName: 'sessions',
      ttl: SESSION_LIFETIME_MS / 1000,
    });
    sessionStore.on('error', () =>
      console.error('세션 저장소 연결 오류가 발생했습니다.'),
    );
  } else {
    console.warn(
      '인증 미설정: MongoDB 및 32자 이상의 SESSION_SECRET을 설정하세요. 인증 API는 503을 반환합니다.',
    );
  }
  const auth =
    sessionStore && env.SESSION_SECRET
      ? {
          store: sessionStore,
          sessionSecret: env.SESSION_SECRET,
          origin: env.APP_ORIGIN,
          secureCookies: env.NODE_ENV === 'production',
        }
      : undefined;
  const server = createApp(
    () => getDatabaseReadiness(Boolean(env.MONGODB_URI)),
    auth,
    {
      provider: createGeminiProvider(env.GEMINI_API_KEY, env.GEMINI_MODEL),
      replanProvider: createReplanGeminiProvider(
        env.GEMINI_API_KEY,
        env.GEMINI_MODEL,
      ),
      taskProvider: createTaskGeminiProvider(
        env.GEMINI_API_KEY,
        env.GEMINI_MODEL,
      ),
      dailyLimit: env.AI_DAILY_LIMIT,
    },
    env.NODE_ENV === 'production'
      ? {
          staticRoot: fileURLToPath(
            new URL('../../web/dist/', import.meta.url),
          ),
        }
      : undefined,
  ).listen(env.PORT, '127.0.0.1', () => {
    console.info(`PrioTime API: http://localhost:${env.PORT}`);
  });
  server.on('error', () => {
    console.error('API 시작 실패: 포트 사용 여부를 확인하세요.');
    process.exitCode = 1;
    void Promise.allSettled([sessionStore?.close(), disconnectDatabase()]);
  });
  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    const timeout = setTimeout(() => process.exit(1), 10000).unref();
    server.close(() => {
      void Promise.allSettled([
        sessionStore?.close(),
        disconnectDatabase(),
      ]).finally(() => {
        clearTimeout(timeout);
      });
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

void main().catch((error: unknown) => {
  console.error(
    error instanceof Error &&
      (error.message.startsWith('환경변수 설정 오류:') ||
        error.message.startsWith('MongoDB 연결 실패:'))
      ? error.message
      : '서버 시작 실패: DB·세션 설정과 실행 환경을 확인하세요.',
  );
  process.exitCode = 1;
  void disconnectDatabase();
});
