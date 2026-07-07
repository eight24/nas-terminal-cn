const state = {
  hosts: [],
  snippets: [],
  activeId: null,
  sessions: [],
  activeSessionId: null,
  toastTimer: null
};

const $ = (id) => document.getElementById(id);

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '请求失败');
  return data;
}

function activeHost() {
  return state.hosts.find((host) => host.id === state.activeId);
}

function toast(message) {
  const el = $('toast');
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

async function boot() {
  const me = await api('/api/me');
  $('login').classList.toggle('hidden', me.loggedIn);
  $('app').classList.toggle('hidden', !me.loggedIn);
  if (me.loggedIn) {
    await Promise.all([loadHosts(), loadSnippets()]);
  }
}

async function loadHosts() {
  state.hosts = await api('/api/hosts');
  if (!state.activeId && state.hosts[0]) state.activeId = state.hosts[0].id;
  renderHosts();
  renderActive();
}

async function loadSnippets() {
  state.snippets = await api('/api/snippets');
  renderSnippets();
}

function renderHosts() {
  const keyword = $('searchInput').value.trim().toLowerCase();
  const hosts = state.hosts.filter((host) => {
    const text = [host.name, host.host, host.group, ...(host.tags || [])].join(' ').toLowerCase();
    return text.includes(keyword);
  });
  $('hostList').innerHTML = hosts.length ? hosts.map((host) => `
    <article class="host-card ${host.id === state.activeId ? 'active' : ''}" data-id="${host.id}" style="--host-color:${escapeHtml(host.color || '#2f6f7e')}">
      <div class="host-title">
        <span class="host-name">${escapeHtml(host.name)}</span>
        <span class="host-status">${escapeHtml(host.group || '默认')}</span>
      </div>
      <div class="host-line">
        <code>${escapeHtml(host.username)}@${escapeHtml(host.host)}:${host.port}</code>
      </div>
      <div class="host-line">
        <span>${host.authType === 'key' ? '私钥登录' : '密码登录'}</span>
        <span>${host.hasPassword || host.hasPrivateKey ? '已保存凭据' : '未保存凭据'}</span>
      </div>
      <div class="tags">${(host.tags || []).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('')}</div>
    </article>
  `).join('') : `
    <div class="empty-state light">
      <strong>还没有主机</strong>
      <span>点击“新增主机”开始添加你的服务器。</span>
    </div>
  `;
  document.querySelectorAll('.host-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.activeId = card.dataset.id;
      renderHosts();
      renderActive();
    });
  });
}

function renderActive() {
  const host = activeHost();
  $('activeTitle').textContent = host ? host.name : '请选择一台主机';
  $('activeSub').textContent = host
    ? `${host.username}@${host.host}:${host.port} / ${host.group || '默认'}`
    : '添加服务器后，可以打开终端或浏览远程文件。';
  $('activeBadge').style.background = host?.color || '#cbd5e1';
  $('connectBtn').disabled = !host;
  $('editHostBtn').disabled = !host;
  $('listFilesBtn').disabled = !host;
  $('uploadFileBtn').disabled = !host;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

function openHostDialog(host = null) {
  $('hostDialogTitle').textContent = host ? '编辑主机' : '新增主机';
  $('hostId').value = host?.id || '';
  $('name').value = host?.name || '';
  $('group').value = host?.group || '默认';
  $('host').value = host?.host || '';
  $('port').value = host?.port || 22;
  $('username').value = host?.username || '';
  $('color').value = host?.color || '#2f6f7e';
  $('authType').value = host?.authType || 'password';
  $('password').value = '';
  $('privateKey').value = '';
  $('tags').value = (host?.tags || []).join(',');
  $('deleteHostBtn').classList.toggle('hidden', !host);
  hostDialog.showModal();
}

async function saveHost(event) {
  event.preventDefault();
  const id = $('hostId').value;
  const payload = {
    name: $('name').value,
    group: $('group').value,
    host: $('host').value,
    port: Number($('port').value || 22),
    username: $('username').value,
    color: $('color').value,
    authType: $('authType').value,
    password: $('password').value,
    privateKey: $('privateKey').value,
    tags: $('tags').value.split(',').map((tag) => tag.trim()).filter(Boolean)
  };
  if (!payload.password) delete payload.password;
  if (!payload.privateKey) delete payload.privateKey;
  const saved = id
    ? await api(`/api/hosts/${id}`, { method: 'PUT', body: payload })
    : await api('/api/hosts', { method: 'POST', body: payload });
  state.activeId = saved.id;
  hostDialog.close();
  await loadHosts();
  toast('主机已保存');
}

async function deleteHost() {
  const id = $('hostId').value;
  if (!id || !confirm('确定删除这台主机吗？')) return;
  await api(`/api/hosts/${id}`, { method: 'DELETE' });
  state.activeId = null;
  hostDialog.close();
  await loadHosts();
  toast('主机已删除');
}

function renderSessionTabs() {
  $('sessionTabs').innerHTML = state.sessions.map((session) => `
    <button class="session-tab ${session.id === state.activeSessionId ? 'active' : ''}" data-id="${session.id}">
      ${escapeHtml(session.title)} <span title="关闭" data-close="${session.id}">×</span>
    </button>
  `).join('');
  document.querySelectorAll('.session-tab').forEach((tab) => {
    tab.addEventListener('click', (event) => {
      const closeId = event.target.dataset.close;
      if (closeId) return closeSession(closeId);
      activateSession(tab.dataset.id);
    });
  });
}

function activateSession(id) {
  state.activeSessionId = id;
  document.querySelectorAll('.terminal-surface').forEach((el) => {
    el.classList.toggle('active', el.dataset.sessionId === id);
  });
  renderSessionTabs();
  const session = state.sessions.find((item) => item.id === id);
  session?.fit.fit();
  if (session) session.socket.emit('ssh:resize', { cols: session.term.cols, rows: session.term.rows });
}

function closeSession(id) {
  const session = state.sessions.find((item) => item.id === id);
  session?.socket.disconnect();
  session?.container.remove();
  state.sessions = state.sessions.filter((item) => item.id !== id);
  state.activeSessionId = state.sessions[0]?.id || null;
  renderSessionTabs();
  if (state.activeSessionId) activateSession(state.activeSessionId);
  if (!state.sessions.length) {
    $('terminalArea').innerHTML = `
      <div class="empty-state terminal-empty">
        <strong>还没有打开终端</strong>
        <span>选择左侧主机，然后点击“新建终端”。</span>
      </div>
    `;
  }
}

function createTerminalSession(host) {
  const empty = $('terminalArea').querySelector('.empty-state');
  if (empty) empty.remove();
  const id = window.crypto?.randomUUID?.() || `session-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const container = document.createElement('div');
  container.className = 'terminal-surface';
  container.dataset.sessionId = id;
  $('terminalArea').appendChild(container);
  const term = new Terminal({
    cursorBlink: true,
    fontFamily: 'Consolas, "Microsoft YaHei Mono", monospace',
    fontSize: 14,
    lineHeight: 1.28,
    theme: {
      background: '#081116',
      foreground: '#d9e7ec',
      cursor: '#43c6b6',
      selectionBackground: '#2f6f7e66'
    }
  });
  const fit = new FitAddon.FitAddon();
  const socket = io({ path: '/socket.io' });
  term.loadAddon(fit);
  term.open(container);
  fit.fit();
  term.onData((data) => socket.emit('ssh:data', data));
  const session = { id, title: host.name, hostId: host.id, socket, term, fit, container };
  state.sessions.push(session);
  socket.on('connect', () => {
    socket.emit('ssh:connect', { hostId: host.id, cols: term.cols, rows: term.rows });
  });
  socket.on('ssh:data', (data) => term.write(data));
  socket.on('ssh:status', (message) => term.writeln(`\r\n[${message}]`));
  socket.on('ssh:error', (message) => term.writeln(`\r\n[错误] ${message}`));
  term.writeln(`正在连接 ${host.username}@${host.host} ...`);
  activateSession(id);
  window.addEventListener('resize', () => {
    fit.fit();
    socket.emit('ssh:resize', { cols: session.term.cols, rows: session.term.rows });
  });
  return session;
}

function connectTerminal() {
  const host = activeHost();
  if (!host) return;
  createTerminalSession(host);
}

function renderSnippets() {
  $('snippetList').innerHTML = state.snippets.length ? state.snippets.map((snippet) => `
    <div class="snippet-item">
      <strong>${escapeHtml(snippet.name)}</strong>
      <code>${escapeHtml(snippet.command)}</code>
      <button class="ghost" data-snippet="${snippet.id}">发送到当前终端</button>
    </div>
  `).join('') : `
    <div class="empty-state light">
      <strong>暂无命令片段</strong>
      <span>保存常用运维命令，连接后可以一键发送。</span>
    </div>
  `;
  document.querySelectorAll('[data-snippet]').forEach((button) => {
    button.addEventListener('click', () => {
      const session = state.sessions.find((item) => item.id === state.activeSessionId);
      const snippet = state.snippets.find((item) => item.id === button.dataset.snippet);
      if (!session || !snippet) return toast('请先连接一个终端');
      session.socket.emit('ssh:data', snippet.command.endsWith('\n') ? snippet.command : `${snippet.command}\n`);
    });
  });
}

async function saveSnippet(event) {
  event.preventDefault();
  await api('/api/snippets', {
    method: 'POST',
    body: { name: $('snippetName').value, command: $('snippetCommand').value }
  });
  snippetDialog.close();
  $('snippetName').value = '';
  $('snippetCommand').value = '';
  await loadSnippets();
  toast('命令片段已保存');
}

function joinRemotePath(base, name) {
  if (!base || base === '.') return name;
  return `${base.replace(/\/$/, '')}/${name}`;
}

function parentRemotePath(path) {
  if (!path || path === '.' || path === '/') return '.';
  const trimmed = path.replace(/\/$/, '');
  const idx = trimmed.lastIndexOf('/');
  if (idx <= 0) return '.';
  return trimmed.slice(0, idx);
}

async function listFiles(pathOverride) {
  const host = activeHost();
  if (!host) return;
  if (pathOverride) $('remotePath').value = pathOverride;
  $('fileList').innerHTML = `
    <div class="empty-state light">
      <strong>正在读取目录</strong>
      <span>${escapeHtml($('remotePath').value || '.')}</span>
    </div>
  `;
  try {
    const data = await api('/api/sftp/list', {
      method: 'POST',
      body: { hostId: host.id, path: $('remotePath').value || '.' }
    });
    renderFiles(data.files, $('remotePath').value || '.');
  } catch (err) {
    $('fileList').innerHTML = `
      <div class="empty-state light">
        <strong>读取失败</strong>
        <span>${escapeHtml(err.message)}</span>
      </div>
    `;
  }
}

function renderFiles(files, currentPath) {
  const parent = parentRemotePath(currentPath);
  const rows = [
    currentPath !== '.' ? {
      name: '..',
      type: 'dir',
      size: null,
      modifyTime: null,
      path: parent,
      parent: true
    } : null,
    ...files
      .slice()
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1))
      .map((file) => ({ ...file, path: joinRemotePath(currentPath, file.name) }))
  ].filter(Boolean);

  $('fileList').innerHTML = rows.length ? `
    <div class="file-header">
      <div class="file-path">
        <span>当前目录</span>
        <code>${escapeHtml(currentPath)}</code>
      </div>
      <span class="file-count">${rows.filter((file) => !file.parent).length} 项</span>
    </div>
    <table class="file-table">
      <thead>
        <tr>
          <th style="width: 50%">名称</th>
          <th style="width: 12%">类型</th>
          <th style="width: 14%">大小</th>
          <th style="width: 16%">修改时间</th>
          <th style="width: 8%; text-align:right">操作</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map((file) => `
          <tr>
            <td>
              <div class="file-name">
                <span class="file-icon ${file.type === 'file' ? 'file' : ''}">${file.type === 'dir' ? '目录' : '文件'}</span>
                <span>${escapeHtml(file.name)}</span>
              </div>
            </td>
            <td>${file.type === 'dir' ? '目录' : '文件'}</td>
            <td>${file.type === 'dir' ? '-' : formatSize(file.size)}</td>
            <td>${file.modifyTime ? new Date(file.modifyTime).toLocaleString() : '-'}</td>
            <td class="file-actions">
              ${file.type === 'dir'
                ? `<button class="ghost" data-open="${escapeHtml(file.path)}">打开</button>`
                : `<button class="ghost" data-download="${escapeHtml(file.path)}">下载</button>`}
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  ` : `
    <div class="empty-state light">
      <strong>目录为空</strong>
      <span>${escapeHtml(currentPath)}</span>
    </div>
  `;

  document.querySelectorAll('[data-open]').forEach((button) => {
    button.addEventListener('click', () => listFiles(button.dataset.open));
  });
  document.querySelectorAll('[data-download]').forEach((button) => {
    button.addEventListener('click', () => downloadRemoteFile(button.dataset.download));
  });
}

async function downloadRemoteFile(remotePath) {
  const host = activeHost();
  if (!host) return;
  const data = await api('/api/sftp/download', {
    method: 'POST',
    body: { hostId: host.id, path: remotePath }
  });
  const bytes = Uint8Array.from(atob(data.contentBase64), (ch) => ch.charCodeAt(0));
  const blob = new Blob([bytes]);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = remotePath.split('/').pop() || 'download';
  link.click();
  URL.revokeObjectURL(link.href);
}

async function uploadTextFile() {
  const host = activeHost();
  if (!host) return;
  const remotePath = prompt('请输入要写入的远程文件完整路径');
  if (!remotePath) return;
  const content = prompt('请输入文本内容');
  if (content === null) return;
  const contentBase64 = btoa(unescape(encodeURIComponent(content)));
  await api('/api/sftp/upload', {
    method: 'POST',
    body: { hostId: host.id, path: remotePath, contentBase64 }
  });
  toast('上传完成');
}

function formatSize(size) {
  if (!Number.isFinite(size)) return '-';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${(size / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

$('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await api('/api/login', {
      method: 'POST',
      body: { username: $('loginUsername').value, password: $('loginPassword').value }
    });
    await boot();
  } catch (err) {
    toast(err.message);
  }
});

$('logoutBtn').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' });
  location.reload();
});

$('newHostBtn').addEventListener('click', () => openHostDialog());
$('editHostBtn').addEventListener('click', () => openHostDialog(activeHost()));
$('hostForm').addEventListener('submit', saveHost);
$('deleteHostBtn').addEventListener('click', deleteHost);
$('searchInput').addEventListener('input', renderHosts);
$('connectBtn').addEventListener('click', connectTerminal);
$('listFilesBtn').addEventListener('click', () => listFiles());
$('uploadFileBtn').addEventListener('click', uploadTextFile);
$('addSnippetBtn').addEventListener('click', () => snippetDialog.showModal());
$('snippetForm').addEventListener('submit', saveSnippet);

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab, .panel').forEach((el) => el.classList.remove('active'));
    tab.classList.add('active');
    $(tab.dataset.panel).classList.add('active');
    const session = state.sessions.find((item) => item.id === state.activeSessionId);
    session?.fit.fit();
  });
});

boot().catch((err) => toast(err.message));
