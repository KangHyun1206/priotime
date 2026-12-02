export function safeReturnPath(value: unknown): string {
  if (typeof value !== 'string') return '/app/projects';
  if (
    [
      '/app/projects',
      '/app/settings',
      '/app/people',
      '/app/projects/new',
      '/app/projects/new?mode=ai',
    ].includes(value)
  )
    return value;
  return /^\/app\/projects\/[a-f0-9]{24}$/i.test(value)
    ? value
    : '/app/projects';
}
