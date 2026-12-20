import { setupKey } from './account.mjs';
import { devices, revoke } from './store.mjs';

const [, , command, value] = process.argv;
if (command === 'setup') {
  console.log(setupKey());
} else if (command === 'devices') {
  console.table(devices());
} else if (command === 'revoke' && value && revoke(value)) {
  console.log('Device revoked');
} else {
  console.error('Usage: node apps/server/manage.mjs setup | devices | revoke <id>');

  process.exitCode = 1;
}
