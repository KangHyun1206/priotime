import { z } from 'zod';

export const handleSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z][a-z0-9_]{2,31}$/,
    '아이디는 영문으로 시작하는 3~32자의 영문 소문자·숫자·밑줄로 입력하세요.',
  );
export const personSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{24}$/i),
  handle: handleSchema,
  displayName: z.string(),
  battery: z.number().int().min(0).max(100).nullable().optional(),
  reviewCount: z.number().int().nonnegative().optional(),
});
export const peopleResponseSchema = z.object({ data: z.array(personSchema) });
export const friendResponseSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      status: z.enum(['pending', 'accepted']),
      direction: z.enum(['incoming', 'outgoing']),
      user: personSchema,
    }),
  ),
});
export const invitationsResponseSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      projectId: z.string(),
      projectTitle: z.string(),
      inviter: personSchema,
      expiresAt: z.string(),
    }),
  ),
});
export const collaborationResponseSchema = z.object({
  data: z.object({
    role: z.enum(['owner', 'member']),
    owner: personSchema,
    members: z.array(personSchema),
    pending: z.array(
      z.object({ id: z.string(), user: personSchema, expiresAt: z.string() }),
    ),
  }),
});
export type Person = z.infer<typeof personSchema>;
