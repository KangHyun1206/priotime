import { useQuery } from '@tanstack/react-query';

declare const __APP_BUILD_ID__: string;

export function AppUpdateNotice() {
  const version = useQuery({
    queryKey: ['app-version'],
    enabled: import.meta.env.PROD,
    queryFn: async ({ signal }) => {
      const response = await fetch('/app-version.json', {
        signal,
        cache: 'no-store',
      });
      if (!response.ok) return null;
      const value: unknown = await response.json();
      return typeof value === 'object' &&
        value !== null &&
        'version' in value &&
        typeof value.version === 'string'
        ? value.version
        : null;
    },
    staleTime: 60000,
    refetchInterval: 60000,
    retry: false,
  });
  if (!version.data || version.data === __APP_BUILD_ID__) return null;
  return (
    <aside className="app-update-notice" role="status">
      <div>
        <strong>새 버전이 준비되었습니다.</strong>
        <p>
          작성 중인 내용을 저장한 뒤 새로고침하면 새 기능을 사용할 수 있습니다.
        </p>
      </div>
      <button className="button" onClick={() => window.location.reload()}>
        새 버전 적용하기
      </button>
    </aside>
  );
}
