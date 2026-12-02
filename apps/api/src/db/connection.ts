import mongoose from 'mongoose';
import type { Readiness } from '@priotime/shared';

export function getDatabaseReadiness(configured: boolean): Readiness {
  if (!configured)
    return {
      ready: false,
      database: 'unconfigured',
      message:
        'MongoDB 주소가 설정되지 않았습니다. 루트 .env의 MONGODB_URI를 설정하세요.',
    };
  if (mongoose.connection.readyState === 1)
    return {
      ready: true,
      database: 'connected',
      message: 'MongoDB가 연결되어 있습니다.',
    };
  if (mongoose.connection.readyState === 2)
    return {
      ready: false,
      database: 'connecting',
      message: 'MongoDB에 연결하고 있습니다.',
    };
  return {
    ready: false,
    database: 'disconnected',
    message:
      'MongoDB 연결을 확인하세요. 데이터 저장 기능은 사용할 수 없습니다.',
  };
}

export async function connectDatabase(uri: string) {
  mongoose.set('bufferCommands', false);
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
    maxIdleTimeMS: 60000,
    minPoolSize: 0,
    maxPoolSize: 10,
  });
}

// Lambda containers suspend heartbeats while idle. A stale heartbeat alone is
// not proof of an outage: verify the existing driver's connection before 503.
export async function getServerlessDatabaseReadiness(): Promise<Readiness> {
  const state = getDatabaseReadiness(true);
  if (state.ready) return state;
  try {
    if (!mongoose.connection.db) return state;
    await mongoose.connection.db.command({ ping: 1 });
    return {
      ready: true,
      database: 'connected',
      message: 'MongoDB가 연결되어 있습니다.',
    };
  } catch {
    return state;
  }
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
}
