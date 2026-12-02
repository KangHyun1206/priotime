import { expect, it } from 'vitest';
import { z } from 'zod';
import {
  replanResultSchema,
  taskAssistantResultSchema,
} from '@priotime/shared';
import { toGeminiResponseSchema } from '../src/modules/ai/model-schema.js';

it.each([replanResultSchema, taskAssistantResultSchema])(
  '복잡한 검증 조건은 모델 문법에서 제외하고 결과 계약은 유지한다',
  (schema) => {
    const encoded = JSON.stringify(
      toGeminiResponseSchema(z.toJSONSchema(schema)),
    );
    for (const keyword of [
      '$schema',
      'const',
      'oneOf',
      'minLength',
      'maxLength',
      'minimum',
      'maximum',
      'minItems',
      'maxItems',
      'pattern',
      'format',
    ]) {
      expect(encoded).not.toContain(`"${keyword}"`);
    }
    expect(encoded).toContain('"required"');
    expect(encoded).toContain('"additionalProperties":false');
    expect(encoded).toContain('"enum":[1,2,3]');
  },
);

it('형식을 단순화해도 서버의 길이·난이도 검증은 여전히 거부한다', () => {
  const invalid = {
    summary: '계획',
    project: { title: '제목', description: '', dueDate: null },
    changes: [
      {
        action: 'add',
        ref: 'new_1',
        parentRef: null,
        title: 'x'.repeat(121),
        description: '',
        weight: 4,
        dueDate: null,
        reason: '작업 추가',
      },
    ],
    warnings: [],
  };
  expect(replanResultSchema.safeParse(invalid).success).toBe(false);
});
