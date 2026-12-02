import { batteryTier, type Person } from '@priotime/shared';
import { HelpTip } from '../../app/HelpTip';
import './workspace.css';
export function Battery({ person }: { person: Person }) {
  const tier = batteryTier(person.battery);
  const text = person.battery == null ? '평가 없음' : `${person.battery}%`;
  return (
    <span className={`battery-icon battery-${tier}`} data-battery-tier={tier}>
      <HelpTip
        label={`${person.displayName} 배터리 ${text} 안내`}
        icon={
          <svg aria-hidden="true" width="36" height="28" viewBox="0 0 28 24">
            <rect
              x="2"
              y="5"
              width="21"
              height="14"
              rx="3"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeDasharray={tier === 'empty' ? '2 2' : undefined}
            />
            <path
              d="M25 10v4"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
            {person.battery != null && person.battery > 0 && (
              <rect
                x="4"
                y="7"
                width={(17 * person.battery) / 100}
                height="10"
                rx="1"
                fill="currentColor"
              />
            )}
          </svg>
        }
      >
        {`협업 배터리 ${text}. 초록 70~100%, 노랑 40~69%, 빨강 0~39%, 빈 점선은 평가 없음입니다. 종료 프로젝트에서 받은 동료 평가 ${person.reviewCount ?? 0}건의 6개 항목 평균을 반영하며 (평균−1)÷9×100으로 계산합니다. 동료의 주관적인 협업 경험이며 실력을 확정하는 점수는 아닙니다.`}
      </HelpTip>
    </span>
  );
}
