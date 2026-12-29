// Connects the mail account that sends Jaskier's confirmation and password emails.
// It asks for the password here and keeps it in supabase/.env, which is never committed.
// `npx supabase config push` then hands it to the online realm.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { connect } from 'node:tls';

const file = (path) => new URL(`../supabase/${path}`, import.meta.url);

/** The server named in the online part of the config, which may contain comments. */
function server() {
  const plain = readFileSync(file('config.jsonc'), 'utf8')
    .replace(/("(?:\\.|[^"\\])*")|\/\/.*$/gm, '$1')
    .replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(plain).remotes.production.auth.email.smtp;
}

let hush = false;
const screen = new Writable({
  write(chunk, _encoding, done) {
    if (!hush) stdout.write(chunk);
    done();
  },
});
const keyboard = createInterface({ input: stdin, output: screen, terminal: stdin.isTTY });
keyboard.on('SIGINT', () => process.exit(1));
let closed = false;
keyboard.on('close', () => (closed = true));
const typed = keyboard[Symbol.asyncIterator]();

async function ask(question, hidden = false) {
  if (closed) stdout.write(question);
  else {
    keyboard.setPrompt(question);
    keyboard.prompt();
  }
  hush = hidden;
  const { value, done } = await typed.next();
  hush = false;
  if (done) process.exit(1);
  if (hidden) stdout.write('\n');
  return value.trim();
}
/** Signs in to the mail server and leaves again. Rejects with the server's own words. */
function tryDoor({ host, port }, login, password) {
  return new Promise((ok, no) => {
    const socket = connect({ host, port, servername: host });
    const steps = ['EHLO jaskier', `AUTH PLAIN ${Buffer.from(`\0${login}\0${password}`).toString('base64')}`];
    socket.setTimeout(20_000, () => socket.destroy(new Error(`${host} does not answer`)));
    socket.on('error', no);
    createInterface({ input: socket }).on('line', (line) => {
      if (/^\d{3}-/.test(line)) return; // more lines of the same reply follow
      if (/^[45]/.test(line)) no(new Error(line));
      else if (steps.length) return void socket.write(`${steps.shift()}\r\n`);
      else ok();
      socket.end('QUIT\r\n');
    });
  });
}

function keep(values) {
  const env = file('.env');
  const lines = existsSync(env) ? readFileSync(env, 'utf8').split(/\r?\n/).filter((l) => l && !Object.keys(values).some((k) => l.startsWith(`${k}=`))) : [];
  writeFileSync(env, `${[...lines, ...Object.entries(values).map(([k, v]) => `${k}=${JSON.stringify(v)}`)].join('\n')}\n`, { mode: 0o600 });
}

const { host, port } = server();
const gmail = host === 'smtp.gmail.com';
console.log(`
  The mail account for Jaskier
  ============================
  It sends the emails that confirm an address or reset a password.
${
  gmail
    ? `
  Use a Gmail account. Everybody who signs up will see its address, and the app password
  below opens its mailbox, so an account made just for Jaskier is best.

    1. Make one, if you like:           https://accounts.google.com/signup
    2. Switch on 2-Step Verification:   https://myaccount.google.com/signinoptions/twosv
    3. Make an app password for it:     https://myaccount.google.com/apppasswords
       Name it Jaskier. Google shows 16 letters, once.
`
    : `
  Server: ${host}
`
}
  The password stays hidden while you paste it. It is kept on this computer, in supabase/.env.
`);

for (;;) {
  try {
    const address = await ask(gmail ? '  Gmail address: ' : '  Address the emails come from: ');
    if (!/^\S+@\S+\.\S+$/.test(address)) throw new Error('That is not an email address.');
    const login = gmail ? address : (await ask('  Login at the mail service (Enter if it is the same): ')) || address;
    const secret = await ask(gmail ? '  App password (paste it, then press Enter): ' : '  Password or key: ', true);
    const password = gmail ? secret.replace(/\s/g, '') : secret;
    stdout.write(`  Knocking at ${host} ... `);
    await tryDoor({ host, port }, login, password);
    keep({ JASKIER_MAIL_ADDRESS: address, JASKIER_MAIL_LOGIN: login, JASKIER_MAIL_PASSWORD: password });
    console.log('let in.\n\n  Saved. The mail account is ready.\n');
    break;
  } catch (e) {
    console.log(/^53[45]/.test(e.message) ? 'turned away.\n\n  The address or the app password is not right. Your normal password does not work here.\n' : `\n  ${e.message}\n`);
  }
}
process.exit(0);