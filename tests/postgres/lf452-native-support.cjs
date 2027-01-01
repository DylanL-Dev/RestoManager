'use strict';

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

async function privatePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function startNative({ bin, output }) {
  assert.ok(path.isAbsolute(bin) && path.isAbsolute(output), 'Use absolute native PG17 and output paths');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG/i.test(key)));
  const executable = name => path.join(bin, process.platform === 'win32' ? name + '.exe' : name);
  const version = spawnSync(executable('postgres'), ['--version'], { env, encoding: 'utf8' });
  assert.match(version.stdout ?? '', /PostgreSQL\) 17\./);
  const dir = fs.mkdtempSync(path.join(output, 'pg17-'));
  const data = path.join(dir, 'data');
  const log = path.join(dir, 'postgres.log');
  function control(name, args) {
    const fd = fs.openSync(path.join(dir, 'pg-control.log'), 'a');
    try {
      const result = spawnSync(executable(name), args, {
        env, stdio: ['ignore', fd, fd], timeout: 60000, windowsHide: true
      });
      if (result.status !== 0) throw Error(`${name} failed, see ${dir}`, { cause: result.error });
    } finally { fs.closeSync(fd); }
  }
  const port = await privatePort();
  const passwords = new Map([['postgres', randomUUID()]]);
  function sqlAs(role, query, { database = 'rm012', onData } = {}) {
    assert.ok(passwords.has(role), 'Expected only a synthetic provisioned role');
    return new Promise((resolve, reject) => {
      const child = spawn(executable('psql'), [
        '-X', '-qAtw', '-h', '127.0.0.1', '-p', String(port), '-U', role, '-d', database,
        '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose'
      ], { env: { ...env, PGCONNECT_TIMEOUT: '5', PGPASSWORD: passwords.get(role) }, windowsHide: true });
      let stdout = '', stderr = '';
      const deadline = setTimeout(() => child.kill(), 45000);
      child.stdout.on('data', chunk => { stdout += chunk; onData?.(stdout); });
      child.stderr.on('data', chunk => { stderr += chunk; });
      child.on('error', reject);
      child.on('close', code => {
        clearTimeout(deadline);
        resolve({ code, stdout: stdout.replaceAll('\r\n', '\n'), stderr: stderr.replaceAll('\r\n', '\n') });
      });
      child.stdin.on('error', error => { if (error.code !== 'EPIPE') reject(error); });
      child.stdin.end(query);
    });
  }
  const sql = (query, onData) => sqlAs('postgres', query, { onData });
  async function addLogin(role) {
    assert.match(role, /^lfqa_(operator|worker)$/);
    const password = randomUUID();
    const added = await sql(`CREATE ROLE ${role} LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION CONNECTION LIMIT 2 PASSWORD '${password}';`);
    assert.equal(added.code, 0, 'Synthetic login creation failed');
    passwords.set(role, password);
  }
  let started = false;
  function stop() {
    if (!started) return;
    control('pg_ctl', ['-D', data, '-m', 'fast', '-w', '-t', '15', 'stop']);
    started = false;
  }
  const passwordFile = path.join(dir, 'init-password');
  try {
    fs.writeFileSync(passwordFile, passwords.get('postgres') + '\n');
    try {
      control('initdb', ['-D', data, '-U', 'postgres', '-A', 'scram-sha-256', '--no-locale', '--encoding=UTF8', '--pwfile=' + passwordFile]);
    } finally { fs.rmSync(passwordFile, { force: true }); }
    fs.appendFileSync(path.join(data, 'postgresql.conf'),
      `\nlisten_addresses = '127.0.0.1'\nunix_socket_directories = ''\nport = ${port}\n`);
    fs.writeFileSync(path.join(data, 'pg_hba.conf'), [
      'host postgres postgres 127.0.0.1/32 scram-sha-256',
      'host rm012 postgres,lfqa_operator,lfqa_worker 127.0.0.1/32 scram-sha-256', ''
    ].join('\n'));
    control('pg_ctl', ['-D', data, '-l', log, '-w', '-t', '15', 'start']);
    started = true;
    const probe = await sqlAs('postgres', "SELECT current_setting('data_directory'), current_setting('server_version_num'), current_setting('listen_addresses'), inet_server_addr()", { database: 'postgres' });
    assert.equal(probe.code, 0, probe.stderr);
    const [directory, serverVersion, listen, address] = probe.stdout.trim().split('|');
    assert.equal(path.resolve(directory), data);
    assert.match(serverVersion, /^17\d{4}$/);
    assert.equal(listen, '127.0.0.1');
    assert.equal(address, '127.0.0.1');
    assert.equal((await sqlAs('postgres', 'CREATE DATABASE rm012;', { database: 'postgres' })).code, 0);
    return { dir, sql, sqlAs, addLogin, stop };
  } catch (error) {
    stop();
    throw error;
  }
}

async function nativeOptions(args) {
  if (args[0] !== '--native-pg17') return undefined;
  assert.equal(args.length, 3, 'Pass --native-pg17 <bin> <evidence directory>');
  const localCluster = await startNative({ bin: path.resolve(args[1]), output: path.resolve(args[2]) });
  console.log('Private cluster: ' + localCluster.dir);
  return { localCluster };
}

module.exports = { startNative, nativeOptions };
