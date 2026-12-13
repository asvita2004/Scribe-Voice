// Small fetch wrapper. Adds the X-PE anti-CSRF header and turns API errors into readable messages.

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function api(method, url, body, { token } = {}) {
  const headers = { 'X-PE': '1' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['X-Exam-Token'] = token;
  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check the internet connection.');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status}).`);
  return data;
}

/** Where each staff role starts: admin / exam board → logs & sheets, teacher → papers, helper → exam room. */
export function homeFor(role) {
  return role === 'admin' ? '/admin.html' : role === 'teacher' ? '/teacher.html' : '/dashboard.html';
}

/** Show only the menu links for this role (helper: exam room and students; admin / board: papers, board, logs). */
export function showNavFor(role) {
  for (const a of document.querySelectorAll('.nav-helper')) a.hidden = role !== 'helper';
  for (const a of document.querySelectorAll('.nav-board')) a.hidden = role === 'helper';
  for (const a of document.querySelectorAll('.nav-admin')) a.hidden = role !== 'admin';
}

/** For staff pages: returns the logged-in user or redirects to the login page. */
export async function requireLogin(roles = []) {
  try {
    const { user } = await api('GET', '/api/auth/me');
    if (roles.length && !roles.includes(user.role) && user.role !== 'admin') {
      location.replace(homeFor(user.role));
      return new Promise(() => {});
    }
    showNavFor(user.role);
    return user;
  } catch {
    location.replace(`/login.html?next=${encodeURIComponent(location.pathname + location.search)}`);
    return new Promise(() => {});
  }
}

export async function logout() {
  try {
    await api('POST', '/api/auth/logout', {});
  } finally {
    location.replace('/login.html');
  }
}
