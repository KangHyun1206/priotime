import { z } from 'zod';

const optionalText = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().optional(),
);
const withDefault = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema);
const envSchema = z
  .object({
    NODE_ENV: withDefault(
      z.enum(['development', 'test', 'production']).default('development'),
    ),
    PORT: withDefault(z.coerce.number().int().min(1).max(65535).default(4000)),
    APP_ORIGIN: withDefault(
      z
        .url()
        .refine(
          (value) =>
            ['http:', 'https:'].includes(new URL(value).protocol) &&
            new URL(value).origin === value,
          'APP_ORIGIN은 경로 없이 정확한 HTTP(S) 출처를 입력하세요.',
        )
        .default('http://localhost:5173'),
    ),
    MONGODB_URI: optionalText.refine(
      (value) =>
        !value ||
        value.startsWith('mongodb://') ||
        value.startsWith('mongodb+srv://'),
      'MongoDB 연결 주소 형식을 확인하세요.',
    ),
    SESSION_SECRET: optionalText.refine(
      (value) => !value || value.length >= 32,
      '세션 비밀값은 32자 이상이어야 합니다.',
    ),
    GEMINI_API_KEY: optionalText,
    GEMINI_MODEL: optionalText,
    AI_DAILY_LIMIT: withDefault(
      z.coerce.number().int().min(1).max(1000).default(20),
    ),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      if (!env.APP_ORIGIN.startsWith('https://'))
        ctx.addIssue({
          code: 'custom',
          path: ['APP_ORIGIN'],
          message: '운영 환경에서는 HTTPS 출처를 설정하세요.',
        });
      for (const key of ['MONGODB_URI', 'SESSION_SECRET'] as const) {
        if (!env[key])
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: '운영 환경에서 필수입니다.',
          });
      }
    }
  });

export function parseEnv(input: Record<string, unknown>) {
  const result = envSchema.safeParse(input);
  if (!result.success) {
    // 비밀값과 연결 문자열은 오류에 포함하지 않습니다.
    throw new Error(
      `환경변수 설정 오류: ${result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join(', ')}`,
    );
  }
  return result.data;
}
