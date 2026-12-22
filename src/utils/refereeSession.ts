export const REFEREE_SESSION_KEY = 'varena:refereeSession';
export const REFEREE_LAST_CLUB_PATH_KEY = 'varena:refereeLastClubPath';

function isClubPath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('/referee') && !path.startsWith('/live');
}

export function saveRefereeLastClubPath(path: string): void {
  try {
    if (!isClubPath(path)) return;
    window.localStorage.setItem(REFEREE_LAST_CLUB_PATH_KEY, path);
  } catch {
    // Ignore storage errors.
  }
}

export function getRefereeLastClubPath(): string {
  try {
    const path = window.localStorage.getItem(REFEREE_LAST_CLUB_PATH_KEY) || '';
    return isClubPath(path) ? path : '';
  } catch {
    return '';
  }
}

export function getRefereeSession(): string {
  try {
    return window.localStorage.getItem(REFEREE_SESSION_KEY) || '';
  } catch {
    return '';
  }
}

export function setRefereeSession(token: string): void {
  try {
    window.localStorage.setItem(REFEREE_SESSION_KEY, token);
  } catch {
    // Ignore storage errors.
  }
}

export function clearRefereeSession(): void {
  try {
    window.localStorage.removeItem(REFEREE_SESSION_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function navigateApp(path: string): void {
  if (window.location.pathname + window.location.search !== path) {
    window.history.pushState({}, '', path);
  }
  window.dispatchEvent(new Event('varena:pathchange'));
  window.scrollTo({ top: 0 });
}
