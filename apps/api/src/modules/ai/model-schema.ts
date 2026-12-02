// Keep the provider's decoding grammar small. Lengths, ranges, formats and
// cross-field rules are enforced by the shared Zod contracts after generation.
// Repeating these constraints inside nested unions can exceed Gemini's state limit.
const validationOnlyKeywords = new Set([
  '$schema',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minProperties',
  'maxProperties',
]);
export function toGeminiResponseSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toGeminiResponseSchema);
  if (typeof value !== 'object' || value === null) return value;
  const entries = Object.entries(value);
  // Zod emits numeric literal unions as anyOf/const. One enum is sufficient.
  const alternatives = 'anyOf' in value ? value.anyOf : undefined;
  if (
    Array.isArray(alternatives) &&
    alternatives.length > 0 &&
    alternatives.every(
      (item: unknown) =>
        typeof item === 'object' &&
        item !== null &&
        'const' in item &&
        typeof item.const === 'number',
    )
  ) {
    const values = alternatives.map((item: { const: number }) => item.const);
    return {
      type: values.every(Number.isInteger) ? 'integer' : 'number',
      enum: values,
    };
  }
  return Object.fromEntries(
    entries
      .filter(([key]) => !validationOnlyKeywords.has(key))
      .map(([key, item]) =>
        key === 'const'
          ? ['enum', [item]]
          : [key === 'oneOf' ? 'anyOf' : key, toGeminiResponseSchema(item)],
      ),
  );
}

// Model output shape; final validation also checks hierarchy and dates.
const text = { type: 'string' };
const date = {
  type: ['string', 'null'],
  description: '사용자가 직접 제공한 YYYY-MM-DD만 허용. 모르면 null.',
};
const project = {
  type: 'object',
  properties: { title: text, description: text, dueDate: date },
  required: ['title', 'description', 'dueDate'],
  additionalProperties: false,
};
const task = {
  type: 'object',
  properties: {
    tempId: text,
    parentTempId: { type: ['string', 'null'] },
    title: text,
    description: text,
    weight: { type: 'integer', enum: [1, 2, 3] },
    dueDate: date,
    order: { type: 'integer' },
  },
  required: [
    'tempId',
    'parentTempId',
    'title',
    'description',
    'weight',
    'dueDate',
    'order',
  ],
  additionalProperties: false,
};
export const modelResponseSchema = {
  type: 'object',
  required: ['result'],
  additionalProperties: false,
  properties: {
    result: {
      anyOf: [
        {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['follow_up'] },
            questions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  field: {
                    type: 'string',
                    enum: [
                      'goal',
                      'deliverables',
                      'scope',
                      'deadline',
                      'constraints',
                    ],
                  },
                  question: text,
                },
                required: ['field', 'question'],
                additionalProperties: false,
              },
            },
          },
          required: ['kind', 'questions'],
          additionalProperties: false,
        },
        {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['draft'] },
            project,
            tasks: { type: 'array', items: task },
            assumptions: { type: 'array', items: text },
          },
          required: ['kind', 'project', 'tasks', 'assumptions'],
          additionalProperties: false,
        },
      ],
    },
  },
};
