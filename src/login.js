const domain = '@users.cuttingbook.invalid';

export function loginEmail(value) {
  const id = value.trim();
  if (id.includes('@')) return id;
  if (!/^[a-z0-9][a-z0-9_-]{2,31}$/i.test(id)) throw new Error('Enter a valid login ID or email.');
  return id.toLowerCase() + domain;
}

export function recoveryEmail(value) {
  const email = loginEmail(value);
  if (email.toLowerCase().endsWith(domain)) throw new Error('Login IDs have no email inbox. Contact your admin for help signing in.');
  return email;
}
