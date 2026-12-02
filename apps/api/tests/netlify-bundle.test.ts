import { build } from 'esbuild';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';

it('Netlify CommonJS 번들이 DB·세션을 초기화하고 Secure 쿠키로 세션을 유지한다', async () => {
  const cache = resolve('.cache');
  await mkdir(cache, { recursive: true });
  const temporary = await mkdtemp(join(cache, 'netlify-bundle-'));
  let database: MongoMemoryServer | undefined;
  try {
    database = await MongoMemoryServer.create({
      binary: { downloadDir: '.cache/mongodb' },
    });
    const bundle = join(temporary, 'api.cjs');
    await build({
      entryPoints: ['apps/api/src/netlify.ts'],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      outfile: bundle,
      external: [
        'express',
        'mongoose',
        'connect-mongo',
        '@google/genai',
        'serverless-http',
      ],
    });
    const code = `
      (async () => {
        const { handler } = require(${JSON.stringify(bundle)});
        const event = (path, cookie) => ({ path, httpMethod: 'GET', headers: {
          host: 'netlify-test.example', ...(cookie ? { cookie } : {}),
        }});
        const ready = await handler(event('/api/ready'));
        const first = await handler(event('/api/auth/csrf'));
        const cookies = first.multiValueHeaders?.['set-cookie'] || [];
        const cookie = cookies.map(value => value.split(';')[0]).join('; ');
        const second = await handler(event('/api/auth/csrf', cookie));
        const mongoose = require('mongoose');
        // Reproduce a warm Lambda resumed after its heartbeat timer was frozen.
        mongoose.connection._lastHeartbeatAt = Date.now() - 120000;
        const stale = mongoose.connection.readyState === 0;
        const resumed = await handler(event('/api/auth/csrf', cookie));
        const mutate = (path, data) => handler({ ...event(path, cookie), httpMethod: 'POST', headers: {
          ...event(path, cookie).headers, origin: 'https://netlify-test.example',
          'content-type': 'application/json', 'x-csrf-token': JSON.parse(first.body).data.csrfToken,
        }, body: JSON.stringify(data) });
        const credentials = { email: 'lambda-resume@example.com', displayName: '점검', password: 'lambda-test-password' };
        mongoose.connection._lastHeartbeatAt = Date.now() - 120000;
        const registered = await mutate('/api/auth/register', credentials);
        mongoose.connection._lastHeartbeatAt = Date.now() - 120000;
        const loggedIn = await mutate('/api/auth/login', credentials);
        console.log(JSON.stringify({
          readyStatus: ready.statusCode,
          connected: JSON.parse(ready.body).data?.ready === true,
          csrfStatus: first.statusCode,
          secure: cookies.some(value => value.includes('Secure') && value.includes('HttpOnly')),
          persisted: JSON.parse(first.body).data?.csrfToken === JSON.parse(second.body).data?.csrfToken,
          stale,
          resumedStatus: resumed.statusCode,
          resumedPersisted: JSON.parse(first.body).data?.csrfToken === JSON.parse(resumed.body).data?.csrfToken,
          registerStatus: registered.statusCode,
          loginStatus: loggedIn.statusCode,
        }));
        process.exit(0);
      })().catch(error => { console.error(error.name); process.exit(1); });
    `;
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['-e', code],
      {
        env: {
          ...process.env,
          NODE_ENV: 'production',
          APP_ORIGIN: 'https://netlify-test.example',
          MONGODB_URI: database.getUri(),
          SESSION_SECRET:
            'netlify-bundle-test-only-secret-more-than-32-characters',
          GEMINI_API_KEY: '',
          GEMINI_MODEL: '',
        },
        timeout: 30000,
      },
    );
    expect(JSON.parse(stdout.trim())).toEqual({
      readyStatus: 200,
      connected: true,
      csrfStatus: 200,
      secure: true,
      persisted: true,
      stale: true,
      resumedStatus: 200,
      resumedPersisted: true,
      registerStatus: 201,
      loginStatus: 200,
    });
  } finally {
    await database?.stop();
    if (dirname(temporary) === cache)
      await rm(temporary, { recursive: true, force: true });
  }
}, 60000);
