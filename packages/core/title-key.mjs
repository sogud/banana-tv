import { setPriority } from 'node:os';
export function osPriority() {
  setPriority(0, 10);
}
export const normalizeTitle = (name) =>
  name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s·:：-]+/gu, '')
    .trim();
