import { NotificationState } from '../apps/api/src/db/models/notification-state.js';
import {
  PersonalNote,
  PeerReview,
  Message,
} from '../apps/api/src/db/models/teamwork.js';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server';
import MongoStore from 'connect-mongo';
import { createApp } from '../apps/api/src/app.js';
import { User } from '../apps/api/src/db/models/user.js';
import {
  connectDatabase,
  disconnectDatabase,
  getDatabaseReadiness,
} from '../apps/api/src/db/connection.js';
import {
  testProvider,
  testTaskProvider,
  testReplanProvider,
} from './provider.js';
import { Project } from '../apps/api/src/db/models/project.js';
import { Friendship, Invitation } from '../apps/api/src/db/models/social.js';

const db = await MongoMemoryServer.create({
  binary: { downloadDir: '.cache/mongodb' },
});
await connectDatabase(db.getUri());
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
const store = MongoStore.create({ mongoUrl: db.getUri() });
const server = createApp(
  () => getDatabaseReadiness(true),
  {
    store,
    origin: 'http://127.0.0.1:4173',
    secureCookies: false,
    sessionSecret: randomBytes(48).toString('hex'),
    // 전체 PC·모바일 시나리오가 한 IP를 공유하며 계정을 반복 생성합니다.
    // 운영 제한은 그대로 두고 테스트 서버의 누적 요청 한도만 분리합니다.
    authRequestLimit: 1000,
    sessionRequestLimit: 10000,
    socialRequestLimit: 10000,
  },
  {
    provider: testProvider,
    taskProvider: testTaskProvider,
    replanProvider: testReplanProvider,
    dailyLimit: 100,
  },
  { staticRoot: resolve('apps/web/dist') },
).listen(4173, '127.0.0.1', () =>
  console.info(
    '로컬 데모 http://127.0.0.1:4173 · 임시 DB · AI Mock · 직접 회원가입 · 종료 시 데이터 소멸',
  ),
);

let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  await new Promise<void>((done) => server.close(() => done()));
  await store.close();
  await disconnectDatabase();
  await db.stop();
}
process.once('SIGINT', () => {
  void close();
});
process.once('SIGTERM', () => {
  void close();
});
server.once('error', () => {
  console.error('데모 시작 실패: 4173 포트를 확인하세요.');
  process.exitCode = 1;
  void close();
});
