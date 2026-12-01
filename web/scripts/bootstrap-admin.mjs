import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { createOperationsStore } from '../lib/platform-api.mjs';
import { hashPassword, validPassword } from '../lib/passwords.mjs';

// Passwords are read from a TTY with echo disabled, never from args or files.
function secret(prompt) {
  return new Promise((resolve,reject) => {
    const input=process.stdin; let value='';
    process.stdout.write(prompt); input.setRawMode(true); input.resume(); input.setEncoding('utf8');
    function done(error) { input.off('data',onData); input.setRawMode(false); input.pause(); process.stdout.write('\n'); error ? reject(error) : resolve(value); }
    function onData(chunk) {
      for (const ch of chunk) {
        if (ch === '\u0003') return done(new Error('Cancelled.'));
        if (ch === '\r' || ch === '\n') return done();
        if (ch === '\u007f' || ch === '\b') value = [...value].slice(0,-1).join('');
        else if (ch >= ' ' && Buffer.byteLength(value + ch,'utf8') <= 256) value += ch;
      }
    }
    input.on('data',onData);
  });
}
async function main() {
  const address = (process.argv[2] || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || address.length > 254 || !process.env.OPERATIONS_DATABASE_URL || !process.stdin.isTTY) throw new Error('Usage: OPERATIONS_DATABASE_URL=... node scripts/bootstrap-admin.mjs <admin-email> (interactive terminal required).');
  const first = await secret('Initial administrator password (not echoed): ');
  const second = await secret('Confirm password: ');
  if (first !== second || !validPassword(first)) throw new Error('Passwords must match and contain at least 12 characters (maximum 256 UTF-8 bytes).');
  const passwordHash = await hashPassword(first), pool = new Pool({connectionString:process.env.OPERATIONS_DATABASE_URL,connectionTimeoutMillis:3000});
  try {
    const store = createOperationsStore(pool);
    await store.transaction(async db => {
      // Serialize bootstrap attempts; it cannot be used to create later admins.
      await db.query('SELECT pg_advisory_xact_lock(75843842)');
      if ((await db.query("SELECT id FROM users WHERE role='admin' LIMIT 1")).rows.length) throw new Error('An administrator already exists; bootstrap is disabled.');
      const uid = randomUUID();
      await db.query("INSERT INTO users (id,tenant_id,email,role) VALUES ($1,NULL,$2,'admin')",[uid,address]);
      await db.query('INSERT INTO web_credentials (user_id,password_hash,must_change_password) VALUES ($1,$2,false)',[uid,passwordHash]);
      await db.query("INSERT INTO platform_events (id,actor_user_id,action,subject_id) VALUES ($1,$2,'admin.bootstrap',$2)",[randomUUID(),uid]);
    });
    console.log('Initial administrator created.');
  } finally { await pool.end(); }
}
main().catch(error => { console.error(error.message); process.exitCode=1; });
