const AREAS = ['/dashboard', '/vet', '/admin'];

/**
 * Destino pós-login vindo de `?next=`. Só aceita caminhos internos das áreas
 * logadas — qualquer outra coisa (URL externa, `//host`, `/\host`) vira null.
 */
export function safeNext(next: string | null | undefined): string | null {
  if (!next || /[\\\u0000-\u001f]/.test(next)) return null;
  const path = next.split(/[?#]/)[0];
  if (path.includes('..')) return null;
  return AREAS.some(a => path === a || path.startsWith(`${a}/`)) ? next : null;
}
