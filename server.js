const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const express = require('express');
const http = require('http');
const cookie = require('cookie');
const { Server } = require('socket.io');
const { Client } = require('ssh2');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { path: '/socket.io' });

const PORT = Number(process.env.PORT || 8122);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const HOSTS_FILE = path.join(DATA_DIR, 'hosts.json');
const SNIPPETS_FILE = path.join(DATA_DIR, 'snippets.json');
const AUDIT_FILE = path.join(DATA_DIR, 'audit.log');
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'change-me-now';
const APP_SECRET = process.env.APP_SECRET || 'please-change-this-secret';
const SESSION_COOKIE = 'nas_terminal_session';

app.use(express.json({ limit: '2mb' }));
app.use('/vendor/xterm.css', express.static(path.join(__dirname, 'node_modules/@xterm/xterm/css/xterm.css')));
app.use('/vendor/xterm.js', express.static(path.join(__dirname, 'node_modules/@xterm/xterm/lib/xterm.js')));
app.use('/vendor/addon-fit.js', express.static(path.join(__dirname, 'node_modules/@xterm/addon-fit/lib/addon-fit.js')));
app.use(express.static(path.join(__dirname, 'public')));

function secretKey() {
  return crypto.createHash('sha256').update(APP_SECRET).digest();
}

function encryptText(value) {
  if (!value) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', secretKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]).toString('base64');
}

function decryptText(value) {
  if (!value) return '';
  const raw = Buffer.from(value, 'base64');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ciphertext = raw.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', secretKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', APP_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verify(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', APP_SECRET).update(body).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (!payload.exp || payload.exp < Date.now()) return null;
  return payload;
}

function getSession(req) {
  const cookies = cookie.parse(req.headers.cookie || '');
  return verify(cookies[SESSION_COOKIE]);
}

function requireAuth(req, res, next) {
  if (!getSession(req)) return res.status(401).json({ error: '未登录' });
  next();
}

async function ensureDataFile() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    await fs.access(HOSTS_FILE);
  } catch {
    await fs.writeFile(HOSTS_FILE, '[]\n', 'utf8');
  }
  try {
    await fs.access(SNIPPETS_FILE);
  } catch {
    await fs.writeFile(SNIPPETS_FILE, JSON.stringify([
      { id: crypto.randomUUID(), name: '查看系统负载', command: 'uptime\n' },
      { id: crypto.randomUUID(), name: '磁盘占用', command: 'df -h\n' },
      { id: crypto.randomUUID(), name: '内存占用', command: 'free -h\n' }
    ], null, 2) + '\n', 'utf8');
  }
}

async function readHostsRaw() {
  await ensureDataFile();
  return JSON.parse(await fs.readFile(HOSTS_FILE, 'utf8'));
}

async function writeHostsRaw(hosts) {
  await ensureDataFile();
  await fs.writeFile(HOSTS_FILE, `${JSON.stringify(hosts, null, 2)}\n`, 'utf8');
}

async function readSnippetsRaw() {
  await ensureDataFile();
  return JSON.parse(await fs.readFile(SNIPPETS_FILE, 'utf8'));
}

async function writeSnippetsRaw(snippets) {
  await ensureDataFile();
  await fs.writeFile(SNIPPETS_FILE, `${JSON.stringify(snippets, null, 2)}\n`, 'utf8');
}

async function audit(event, details = {}) {
  const line = JSON.stringify({
    at: new Date().toISOString(),
    event,
    ...details
  });
  await fs.appendFile(AUDIT_FILE, `${line}\n`, 'utf8').catch(() => {});
}

function publicHost(host) {
  return {
    id: host.id,
    name: host.name,
    host: host.host,
    port: host.port,
    username: host.username,
    group: host.group || '默认',
    tags: host.tags || [],
    color: host.color || '#2563eb',
    authType: host.authType || 'password',
    hasPassword: Boolean(host.passwordEnc),
    hasPrivateKey: Boolean(host.privateKeyEnc),
    createdAt: host.createdAt,
    updatedAt: host.updatedAt
  };
}

function normalizeHost(input, existing = {}) {
  const now = new Date().toISOString();
  const authType = input.authType === 'key' ? 'key' : 'password';
  const next = {
    ...existing,
    id: existing.id || crypto.randomUUID(),
    name: String(input.name || input.host || '未命名主机').trim(),
    host: String(input.host || '').trim(),
    port: Number(input.port || 22),
    username: String(input.username || '').trim(),
    group: String(input.group || existing.group || '默认').trim() || '默认',
    tags: Array.isArray(input.tags) ? input.tags.map(String).slice(0, 8) : [],
    color: String(input.color || existing.color || '#2563eb'),
    authType,
    createdAt: existing.createdAt || now,
    updatedAt: now
  };
  if (!next.host || !next.username) {
    const err = new Error('主机地址和用户名不能为空');
    err.status = 400;
    throw err;
  }
  if (input.password) next.passwordEnc = encryptText(input.password);
  if (input.privateKey) next.privateKeyEnc = encryptText(input.privateKey);
  if (input.clearSecret) {
    delete next.passwordEnc;
    delete next.privateKeyEnc;
  }
  return next;
}

function buildSshConfig(host, overrides = {}) {
  const cfg = {
    host: host.host,
    port: host.port || 22,
    username: host.username,
    readyTimeout: 20000,
    keepaliveInterval: 15000
  };
  const password = overrides.password || decryptText(host.passwordEnc);
  const privateKey = overrides.privateKey || decryptText(host.privateKeyEnc);
  if (host.authType === 'key') {
    cfg.privateKey = privateKey;
    if (password) cfg.passphrase = password;
  } else {
    cfg.password = password;
  }
  return cfg;
}

app.post('/api/login', (req, res) => {
  if (String(req.body.username || '') !== ADMIN_USERNAME || String(req.body.password || '') !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: '用户名或密码不正确' });
  }
  const token = sign({ sub: 'admin', exp: Date.now() + 7 * 24 * 60 * 60 * 1000 });
  res.setHeader('Set-Cookie', cookie.serialize(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60
  }));
  res.json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  res.setHeader('Set-Cookie', cookie.serialize(SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0
  }));
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => {
  res.json({ loggedIn: Boolean(getSession(req)) });
});

app.get('/api/hosts', requireAuth, async (req, res, next) => {
  try {
    const hosts = await readHostsRaw();
    res.json(hosts.map(publicHost));
  } catch (err) {
    next(err);
  }
});

app.post('/api/hosts', requireAuth, async (req, res, next) => {
  try {
    const hosts = await readHostsRaw();
    const host = normalizeHost(req.body);
    hosts.push(host);
    await writeHostsRaw(hosts);
    res.status(201).json(publicHost(host));
  } catch (err) {
    next(err);
  }
});

app.put('/api/hosts/:id', requireAuth, async (req, res, next) => {
  try {
    const hosts = await readHostsRaw();
    const idx = hosts.findIndex((host) => host.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: '主机不存在' });
    hosts[idx] = normalizeHost(req.body, hosts[idx]);
    await writeHostsRaw(hosts);
    res.json(publicHost(hosts[idx]));
  } catch (err) {
    next(err);
  }
});

app.delete('/api/hosts/:id', requireAuth, async (req, res, next) => {
  try {
    const hosts = await readHostsRaw();
    await writeHostsRaw(hosts.filter((host) => host.id !== req.params.id));
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.get('/api/snippets', requireAuth, async (req, res, next) => {
  try {
    res.json(await readSnippetsRaw());
  } catch (err) {
    next(err);
  }
});

app.post('/api/snippets', requireAuth, async (req, res, next) => {
  try {
    const snippets = await readSnippetsRaw();
    const snippet = {
      id: crypto.randomUUID(),
      name: String(req.body.name || '未命名片段').trim(),
      command: String(req.body.command || '')
    };
    snippets.push(snippet);
    await writeSnippetsRaw(snippets);
    res.status(201).json(snippet);
  } catch (err) {
    next(err);
  }
});

app.delete('/api/snippets/:id', requireAuth, async (req, res, next) => {
  try {
    const snippets = await readSnippetsRaw();
    await writeSnippetsRaw(snippets.filter((snippet) => snippet.id !== req.params.id));
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.post('/api/sftp/list', requireAuth, async (req, res, next) => {
  let conn;
  try {
    const hosts = await readHostsRaw();
    const host = hosts.find((item) => item.id === req.body.hostId);
    if (!host) return res.status(404).json({ error: '主机不存在' });
    const remotePath = req.body.path || '.';
    conn = new Client();
    const result = await new Promise((resolve, reject) => {
      conn.on('ready', () => {
        conn.sftp((err, sftp) => {
          if (err) return reject(err);
          sftp.readdir(remotePath, (readErr, list) => {
            if (readErr) return reject(readErr);
            resolve(list.map((entry) => ({
              name: entry.filename,
              type: entry.longname?.startsWith('d') ? 'dir' : 'file',
              size: entry.attrs.size,
              modifyTime: entry.attrs.mtime ? new Date(entry.attrs.mtime * 1000).toISOString() : null
            })));
          });
        });
      });
      conn.on('error', reject);
      conn.connect(buildSshConfig(host, req.body));
    });
    res.json({ path: remotePath, files: result });
  } catch (err) {
    next(err);
  } finally {
    if (conn) conn.end();
  }
});

app.post('/api/sftp/download', requireAuth, async (req, res, next) => {
  let conn;
  try {
    const hosts = await readHostsRaw();
    const host = hosts.find((item) => item.id === req.body.hostId);
    if (!host) return res.status(404).json({ error: '主机不存在' });
    if (!req.body.path) return res.status(400).json({ error: '远程文件路径不能为空' });
    conn = new Client();
    const data = await new Promise((resolve, reject) => {
      conn.on('ready', () => {
        conn.sftp((err, sftp) => {
          if (err) return reject(err);
          sftp.readFile(req.body.path, (readErr, buffer) => {
            if (readErr) return reject(readErr);
            resolve(buffer.toString('base64'));
          });
        });
      });
      conn.on('error', reject);
      conn.connect(buildSshConfig(host, req.body));
    });
    await audit('sftp_download', { hostId: host.id, host: host.host, path: req.body.path });
    res.json({ path: req.body.path, contentBase64: data });
  } catch (err) {
    next(err);
  } finally {
    if (conn) conn.end();
  }
});

app.post('/api/sftp/upload', requireAuth, async (req, res, next) => {
  let conn;
  try {
    const hosts = await readHostsRaw();
    const host = hosts.find((item) => item.id === req.body.hostId);
    if (!host) return res.status(404).json({ error: '主机不存在' });
    if (!req.body.path) return res.status(400).json({ error: '远程文件路径不能为空' });
    const buffer = Buffer.from(req.body.contentBase64 || '', 'base64');
    conn = new Client();
    await new Promise((resolve, reject) => {
      conn.on('ready', () => {
        conn.sftp((err, sftp) => {
          if (err) return reject(err);
          sftp.writeFile(req.body.path, buffer, (writeErr) => {
            if (writeErr) return reject(writeErr);
            resolve();
          });
        });
      });
      conn.on('error', reject);
      conn.connect(buildSshConfig(host, req.body));
    });
    await audit('sftp_upload', { hostId: host.id, host: host.host, path: req.body.path, bytes: buffer.length });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  } finally {
    if (conn) conn.end();
  }
});

io.use((socket, next) => {
  const cookies = cookie.parse(socket.handshake.headers.cookie || '');
  if (!verify(cookies[SESSION_COOKIE])) return next(new Error('未登录'));
  next();
});

io.on('connection', (socket) => {
  let conn;
  let stream;

  socket.on('ssh:connect', async (payload = {}) => {
    try {
      const hosts = await readHostsRaw();
      const host = hosts.find((item) => item.id === payload.hostId);
      if (!host) return socket.emit('ssh:error', '主机不存在');
      conn = new Client();
      conn.on('ready', () => {
        audit('ssh_connect', { hostId: host.id, host: host.host, username: host.username });
        socket.emit('ssh:status', `已连接 ${host.username}@${host.host}`);
        conn.shell({
          term: 'xterm-256color',
          cols: payload.cols || 120,
          rows: payload.rows || 32
        }, (err, sshStream) => {
          if (err) return socket.emit('ssh:error', err.message);
          stream = sshStream;
          stream.on('data', (data) => socket.emit('ssh:data', data.toString('utf8')));
          stream.stderr.on('data', (data) => socket.emit('ssh:data', data.toString('utf8')));
          stream.on('close', () => socket.emit('ssh:status', '连接已关闭'));
        });
      });
      conn.on('error', (err) => socket.emit('ssh:error', err.message));
      conn.on('close', () => socket.emit('ssh:status', '连接已断开'));
      conn.connect(buildSshConfig(host, payload));
    } catch (err) {
      socket.emit('ssh:error', err.message);
    }
  });

  socket.on('ssh:data', (data) => {
    if (stream) stream.write(data);
  });

  socket.on('ssh:resize', ({ cols, rows }) => {
    if (stream && cols && rows) stream.setWindow(rows, cols, 0, 0);
  });

  socket.on('disconnect', () => {
    if (stream) stream.end();
    if (conn) conn.end();
  });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || '服务器错误' });
});

ensureDataFile().then(() => {
  server.listen(PORT, HOST, () => {
    console.log(`NAS Terminal CN listening on ${HOST}:${PORT}`);
  });
});
