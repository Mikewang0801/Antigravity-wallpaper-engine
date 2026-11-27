import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';

let cachedIsWsl = null;

export function isWsl() {
  if (cachedIsWsl !== null) return cachedIsWsl;
  if (process.platform !== 'linux') {
    cachedIsWsl = false;
    return false;
  }
  if (process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP) {
    cachedIsWsl = true;
    return true;
  }
  try {
    cachedIsWsl = /microsoft|wsl/i.test(readFileSync('/proc/version', 'utf8'));
  } catch {
    cachedIsWsl = false;
  }
  return cachedIsWsl;
}

export function winPathToWsl(winPath) {
  const raw = String(winPath || '').trim();
  const match = raw.match(/^([A-Za-z]):[\\/](.*)$/);
  if (!match) return null;
  return `/mnt/${match[1].toLowerCase()}/${match[2].replaceAll('\\', '/')}`;
}

export function discoverWslSteamCandidates() {
  if (!isWsl()) return [];
  const candidates = new Set();
  let drives = ['c', 'd', 'e', 'f'];
  try {
    const mntEntries = readdirSync('/mnt', { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^[a-z]$/i.test(e.name))
      .map((e) => e.name.toLowerCase());
    if (mntEntries.length) drives = mntEntries;
  } catch {}
  for (const drive of drives) {
    const base = `/mnt/${drive}`;
    for (const sub of ['Program Files (x86)/Steam', 'Program Files/Steam', 'Steam', 'SteamLibrary', 'Games/Steam', 'Games/SteamLibrary']) {
      const full = path.posix.join(base, sub);
      if (existsSync(full)) candidates.add(full);
    }
  }
  return [...candidates];
}

export function readWslDevToolsPort() {
  if (!isWsl()) return null;
  const candidates = [];
  try {
    const usersDir = '/mnt/c/Users';
    if (existsSync(usersDir)) {
      for (const entry of readdirSync(usersDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (['Public', 'Default', 'Default User', 'All Users'].includes(entry.name)) continue;
        const portFile = path.posix.join(usersDir, entry.name, 'AppData', 'Roaming', 'Antigravity', 'DevToolsActivePort');
        if (!existsSync(portFile)) continue;
        try {
          const st = statSync(portFile);
          const firstLine = readFileSync(portFile, 'utf8').split(/\r?\n/)[0]?.trim();
          const port = Number(firstLine);
          if (Number.isInteger(port) && port > 0 && port <= 65535) {
            candidates.push({ port, mtimeMs: st.mtimeMs, file: portFile });
          }
        } catch {}
      }
    }
  } catch {}
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates[0]?.port || null;
}

export function findWindowsNodeExe() {
  if (!isWsl()) return null;
  const paths = [];
  // 1. Check PATH for node.exe
  for (const dir of String(process.env.PATH || '').split(':')) {
    if (!dir) continue;
    const candidate = path.posix.join(dir, 'node.exe');
    if (existsSync(candidate)) paths.push(candidate);
  }
  // 2. Check Antigravity embedded agy-node.exe
  try {
    const usersDir = '/mnt/c/Users';
    if (existsSync(usersDir)) {
      for (const entry of readdirSync(usersDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const agyNode = path.posix.join(usersDir, entry.name, 'AppData', 'Roaming', 'Antigravity', 'bin', 'agy-node.exe');
        if (existsSync(agyNode)) paths.push(agyNode);
      }
    }
  } catch {}
  // 3. Common install locations
  for (const fallback of ['/mnt/c/Program Files/nodejs/node.exe', '/mnt/d/APP/node.js/node.exe', '/mnt/d/nodejs/node.exe']) {
    if (existsSync(fallback)) paths.push(fallback);
  }
  return paths[0] || null;
}

// Multiplexed TCP-over-stdio relay executed by Windows node.exe
// Frame format: [type:1][connId:4BE][len:4BE][payload:len]
// Types: 1=OPEN(payload:2B portBE), 2=DATA, 3=END, 4=CLOSE, 5=READY
const WIN_BRIDGE_SCRIPT = [
  "const net=require('net');",
  "const conns=new Map();",
  "let buf=Buffer.alloc(0);",
  "function send(type,id,payload){",
  "  const data=payload?Buffer.from(payload):Buffer.alloc(0);",
  "  const head=Buffer.allocUnsafe(9);",
  "  head[0]=type;head.writeUInt32BE(id>>>0,1);head.writeUInt32BE(data.length>>>0,5);",
  "  process.stdout.write(data.length?Buffer.concat([head,data]):head);",
  "}",
  "function drop(id,notify){",
  "  const s=conns.get(id);if(!s)return;conns.delete(id);",
  "  try{s.destroy();}catch{}",
  "  if(notify)send(4,id);",
  "}",
  "process.stdin.on('data',chunk=>{",
  "  buf=buf.length?Buffer.concat([buf,chunk]):chunk;",
  "  while(buf.length>=9){",
  "    const type=buf[0],id=buf.readUInt32BE(1),len=buf.readUInt32BE(5);",
  "    if(buf.length<9+len)break;",
  "    const payload=buf.subarray(9,9+len);",
  "    buf=buf.subarray(9+len);",
  "    if(type===1){",
  "      const port=payload.length>=2?payload.readUInt16BE(0):0;",
  "      if(port<1||port>65535){send(4,id);continue;}",
  "      const s=net.createConnection({host:'127.0.0.1',port});",
  "      s.setNoDelay(true);",
  "      conns.set(id,s);",
  "      s.on('data',d=>send(2,id,d));",
  "      s.on('end',()=>send(3,id));",
  "      s.on('error',()=>drop(id,true));",
  "      s.on('close',()=>{if(conns.delete(id))send(4,id);});",
  "    }else if(type===2){",
  "      const s=conns.get(id);if(s&&!s.destroyed)s.write(payload);",
  "    }else if(type===3){",
  "      const s=conns.get(id);if(s&&!s.destroyed)s.end();",
  "    }else if(type===4){",
  "      drop(id,false);",
  "    }",
  "  }",
  "});",
  "process.stdin.on('end',()=>{for(const s of conns.values()){try{s.destroy();}catch{}}process.exit(0);});",
  "send(5,0);"
].join('');

function encodeFrame(type, id, payload = null) {
  const data = payload ? (Buffer.isBuffer(payload) ? payload : Buffer.from(payload)) : Buffer.alloc(0);
  const head = Buffer.allocUnsafe(9);
  head[0] = type;
  head.writeUInt32BE(id >>> 0, 1);
  head.writeUInt32BE(data.length >>> 0, 5);
  return data.length ? Buffer.concat([head, data]) : head;
}

export function rewriteWsPort(rawUrl, fromPort, toPort) {
  if (!rawUrl || !fromPort || !toPort || fromPort === toPort) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if ((parsed.protocol === 'ws:' || parsed.protocol === 'wss:') &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) &&
        Number(parsed.port) === Number(fromPort)) {
      parsed.hostname = '127.0.0.1';
      parsed.port = String(toPort);
      return parsed.toString();
    }
  } catch {}
  return rawUrl;
}

export function createWslCdpBridge() {
  let server = null;
  let localPort = 0;
  let targetPort = 0;
  let worker = null;
  let workerReady = null;
  let rxBuf = Buffer.alloc(0);
  let nextId = 1;
  let closed = false;
  const sockets = new Map();

  function teardownSockets() {
    for (const sock of sockets.values()) {
      try { sock.destroy(); } catch {}
    }
    sockets.clear();
  }

  function handleWorkerOutput(chunk) {
    rxBuf = rxBuf.length ? Buffer.concat([rxBuf, chunk]) : chunk;
    while (rxBuf.length >= 9) {
      const type = rxBuf[0];
      const id = rxBuf.readUInt32BE(1);
      const len = rxBuf.readUInt32BE(5);
      if (rxBuf.length < 9 + len) break;
      const payload = rxBuf.subarray(9, 9 + len);
      rxBuf = rxBuf.subarray(9 + len);
      if (type === 2) {
        const sock = sockets.get(id);
        if (sock && !sock.destroyed) sock.write(payload);
      } else if (type === 3) {
        const sock = sockets.get(id);
        if (sock && !sock.destroyed) sock.end();
      } else if (type === 4) {
        const sock = sockets.get(id);
        if (sock) {
          sockets.delete(id);
          try { sock.destroy(); } catch {}
        }
      }
    }
  }

  function ensureWorker() {
    if (closed) return Promise.reject(new Error('WSL CDP 桥接已关闭'));
    if (worker && !worker.killed && worker.exitCode === null && workerReady) return workerReady;
    const winNode = findWindowsNodeExe();
    if (!winNode) return Promise.reject(new Error('未找到 Windows 端 node.exe，无法建立 WSL2 CDP 桥接'));
    rxBuf = Buffer.alloc(0);
    const child = spawn(winNode, ['-e', WIN_BRIDGE_SCRIPT], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });
    worker = child;
    workerReady = new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { child.kill(); } catch {}
        reject(new Error('WSL CDP 桥接启动超时'));
      }, 6000);
      const finish = (ok, err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (ok) resolve(child); else reject(err);
      };
      child.stdout.on('data', (chunk) => {
        if (!settled) {
          rxBuf = rxBuf.length ? Buffer.concat([rxBuf, chunk]) : chunk;
          if (rxBuf.length >= 9 && rxBuf[0] === 5 && rxBuf.readUInt32BE(5) === 0) {
            rxBuf = rxBuf.subarray(9);
            finish(true);
            if (rxBuf.length) handleWorkerOutput(Buffer.alloc(0));
            return;
          }
          if (rxBuf.length >= 9) {
            finish(true);
            handleWorkerOutput(Buffer.alloc(0));
          }
          return;
        }
        handleWorkerOutput(chunk);
      });
      child.on('error', (err) => {
        if (worker === child) { worker = null; workerReady = null; }
        teardownSockets();
        finish(false, err);
      });
      child.on('exit', () => {
        if (worker === child) { worker = null; workerReady = null; }
        teardownSockets();
        finish(false, new Error('WSL CDP 桥接已退出'));
      });
    });
    return workerReady;
  }

  function ensureServer() {
    if (server && localPort) return Promise.resolve(localPort);
    return new Promise((resolve, reject) => {
      const srv = createServer((sock) => {
        sock.setNoDelay(true);
        const port = targetPort;
        if (!port || closed) { sock.destroy(); return; }
        const id = nextId++;
        if (nextId >= 0x7fffffff) nextId = 1;
        sockets.set(id, sock);
        const portBuf = Buffer.allocUnsafe(2);
        portBuf.writeUInt16BE(port, 0);
        const pendingChunks = [];
        let opened = false;
        let endedBeforeOpen = false;
        const writeFrame = (frame) => {
          if (worker?.stdin && !worker.stdin.destroyed) worker.stdin.write(frame);
        };
        sock.on('data', (chunk) => {
          if (!opened) pendingChunks.push(chunk);
          else writeFrame(encodeFrame(2, id, chunk));
        });
        sock.on('end', () => {
          if (!opened) endedBeforeOpen = true;
          else writeFrame(encodeFrame(3, id));
        });
        sock.on('error', () => {
          if (sockets.delete(id) && opened) writeFrame(encodeFrame(4, id));
        });
        sock.on('close', () => {
          if (sockets.delete(id) && opened) writeFrame(encodeFrame(4, id));
        });
        ensureWorker().then(() => {
          if (!sockets.has(id) || sock.destroyed) return;
          opened = true;
          writeFrame(encodeFrame(1, id, portBuf));
          for (const chunk of pendingChunks) writeFrame(encodeFrame(2, id, chunk));
          pendingChunks.length = 0;
          if (endedBeforeOpen) writeFrame(encodeFrame(3, id));
        }).catch(() => {
          sockets.delete(id);
          try { sock.destroy(); } catch {}
        });
      });
      srv.on('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        localPort = srv.address().port;
        server = srv;
        resolve(localPort);
      });
    });
  }

  return {
    async endpointFor(winPort) {
      targetPort = Number(winPort);
      await ensureWorker();
      const port = await ensureServer();
      return {
        endpoint: `http://127.0.0.1:${port}`,
        rewriteTargets(targets) {
          return targets.map((t) => (t?.webSocketDebuggerUrl
            ? { ...t, webSocketDebuggerUrl: rewriteWsPort(t.webSocketDebuggerUrl, targetPort, port) }
            : t));
        },
      };
    },
    async close() {
      closed = true;
      teardownSockets();
      if (worker) {
        const child = worker;
        worker = null;
        workerReady = null;
        try { child.stdin?.end(); } catch {}
        try { child.kill(); } catch {}
      }
      if (server) {
        const srv = server;
        server = null;
        localPort = 0;
        await new Promise((resolve) => srv.close(() => resolve()));
      }
    },
  };
}
