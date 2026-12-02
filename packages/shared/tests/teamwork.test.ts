import { describe, expect, it } from 'vitest';
import {
  batteryScore,
  personalNoteSchema,
  reviewInputSchema,
} from '../src/teamwork.js';
describe('동료 평가와 개인 메모 기준', () => {
  it('배터리는 평가 없음과 0~100%를 구분하고 모든 평가를 동일 비중으로 반영한다', () => {
    expect(batteryScore([])).toBeNull();
    expect(batteryScore([{ scores: [1, 1, 1, 1, 1, 1] }])).toBe(0);
    expect(batteryScore([{ scores: [10, 10, 10, 10, 10, 10] }])).toBe(100);
    expect(
      batteryScore([
        { scores: [1, 1, 1, 1, 1, 1] },
        { scores: [10, 10, 10, 10, 10, 10] },
      ]),
    ).toBe(50);
  });
  it('한글은 NFC 기준 20자까지 허용하고 정확한 6개 정수 점수만 허용한다', () => {
    expect(personalNoteSchema.safeParse('가'.repeat(20)).success).toBe(true);
    expect(personalNoteSchema.safeParse('가'.repeat(21)).success).toBe(false);
    expect(
      personalNoteSchema.safeParse('가'.normalize('NFD').repeat(20)).success,
    ).toBe(true);
    for (const scores of [
      [1, 2, 3],
      [0, 1, 1, 1, 1, 1],
      [11, 1, 1, 1, 1, 1],
      [1.5, 1, 1, 1, 1, 1],
    ])
      expect(
        reviewInputSchema.safeParse({ targetId: 'a'.repeat(24), scores })
          .success,
      ).toBe(false);
  });
});
