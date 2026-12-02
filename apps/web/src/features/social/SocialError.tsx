export function SocialError({ error }: { error: Error | null }) {
  return error ? (
    <p className="form-alert" role="alert">
      {error instanceof TypeError
        ? '서버 연결을 확인하고 다시 시도하세요.'
        : error.message}
    </p>
  ) : null;
}
