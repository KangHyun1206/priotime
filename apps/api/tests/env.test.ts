import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';
import { getDatabaseReadiness } from '../src/db/connection.js';

describe('환경 설정', () => {
  it('키 없이 개발 환경을 시작할 수 있다', () => {
    expect(parseEnv({}).PORT).toBe(4000);
    expect(
      parseEnv({ PORT: '', NODE_ENV: '', MONGODB_URI: '' }).MONGODB_URI,
    ).toBeUndefined();
  });
  it.each(['0', '65536', 'abc'])(
    '유효하지 않은 포트를 거부한다: %s',
    (PORT) => {
      expect(() => parseEnv({ PORT })).toThrow('PORT');
    },
  );
  it('운영 환경의 필수 설정을 검사한다', () => {
    expect(() => parseEnv({ NODE_ENV: 'production' })).toThrow('MONGODB_URI');
  });
  it('잘못된 DB 주소와 짧은 비밀값을 거부한다', () => {
    expect(() => parseEnv({ MONGODB_URI: 'https://example.com' })).toThrow(
      'MONGODB_URI',
    );
    expect(() => parseEnv({ SESSION_SECRET: 'secret' })).toThrow(
      'SESSION_SECRET',
    );
  });
  it('운영 설정은 HTTPS 출처를 요구한다', () => {
    const config = {
      NODE_ENV: 'production',
      MONGODB_URI: 'mongodb://localhost/test',
      SESSION_SECRET: 'test-only-secret-at-least-32-characters',
    };
    expect(() => parseEnv(config)).toThrow('APP_ORIGIN');
    expect(
      parseEnv({ ...config, APP_ORIGIN: 'https://priotime.example' })
        .APP_ORIGIN,
    ).toBe('https://priotime.example');
  });
  it('환경 오류에 비밀값을 포함하지 않는다', () => {
    try {
      parseEnv({ MONGODB_URI: 'private-sensitive-input' });
    } catch (error) {
      expect(String(error)).not.toContain('private-sensitive-input');
    }
  });
  it('미설정 DB와 연결되지 않은 DB를 구별한다', () => {
    expect(getDatabaseReadiness(false).database).toBe('unconfigured');
    expect(getDatabaseReadiness(true).database).toBe('disconnected');
    expect(getDatabaseReadiness(true).ready).toBe(false);
  });
});
