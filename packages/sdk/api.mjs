export { api } from '../types/routes.mjs';

export function usernameOf(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function setupIssue({ username, password, pin }) {
  if (!/^[\p{L}\p{M}\d_.@+ -]{2,80}$/u.test(usernameOf(username)))
    return ['username', '用户名请用 2 至 80 个字符，可用中文、字母、数字、空格或邮箱格式。'];
  if (typeof password !== 'string' || password.length < 8 || password.length > 128)
    return ['password', '登录密码需要 8 至 128 个字符。'];
  if (typeof pin !== 'string' || !/^\d{4,8}$/.test(pin)) return ['pin', '模式 PIN 需要 4 至 8 位数字。'];
  if (password === pin) return ['pin', '模式 PIN 不能和登录密码相同，请换一个 PIN。'];
}
