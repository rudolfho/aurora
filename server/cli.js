'use strict';
/*
 * Account rescue from the server's shell:
 *   docker compose exec app node server/cli.js add-user <username> <admin|viewer|manager> [name]
 *   docker compose exec app node server/cli.js set-password <username>
 *   docker compose exec app node server/cli.js list
 * The password is asked for on the terminal and never shown.
 */
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'aurora.db'));

function hashPass(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `s1$${salt.toString('base64')}$${key.toString('base64')}`;
}
function askHidden(q) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = s => { if (s.startsWith(q)) process.stdout.write(q); };
    rl.question(q, a => { rl.close(); process.stdout.write('\n'); resolve(a); });
  });
}
(async () => {
  const [cmd, username, role, name] = process.argv.slice(2);
  if (cmd === 'list') { console.table(db.prepare('SELECT id,username,name,role,created_at FROM users').all()); return; }
  if (cmd === 'add-user') {
    if (!username || !['admin', 'viewer', 'manager'].includes(role)) throw new Error('usage: add-user <username> <admin|viewer|manager> [name]');
    const pw = await askHidden('Password (8+ characters): ');
    if (pw.length < 8) throw new Error('password too short');
    db.prepare('INSERT INTO users (username,name,role,pass,created_at) VALUES (?,?,?,?,?)').run(username, name || username, role, hashPass(pw), new Date().toISOString());
    console.log('added', username, role); return;
  }
  if (cmd === 'set-password') {
    const u = db.prepare('SELECT id FROM users WHERE username=?').get(username || '');
    if (!u) throw new Error('no such user');
    const pw = await askHidden('New password (8+ characters): ');
    if (pw.length < 8) throw new Error('password too short');
    db.prepare('UPDATE users SET pass=? WHERE id=?').run(hashPass(pw), u.id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
    console.log('password changed for', username); return;
  }
  console.log('commands: list | add-user <username> <role> [name] | set-password <username>');
})().catch(e => { console.error(e.message); process.exit(1); });
