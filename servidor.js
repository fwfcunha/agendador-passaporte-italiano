// Interface do agendador: abre http://localhost:4321 com os campos e o botão de play.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFile } = require('child_process');

const DIR = __dirname;
const PORTA = 4321;
const CONFIG = path.join(DIR, 'config.json');
const LOG = path.join(DIR, 'agendador.log');
const PLIST = path.join(os.homedir(), 'Library/LaunchAgents/com.agendador.passaporte.plist');

let robo = null;          // processo do robô rodando pela interface
let linhas = [];          // últimas linhas de log
const ouvintes = new Set();

function registrar(texto) {
  for (const l of String(texto).split('\n').filter(Boolean)) {
    linhas.push(l);
    if (linhas.length > 500) linhas.shift();
    for (const res of ouvintes) res.write(`data: ${JSON.stringify(l)}\n\n`);
  }
}

function lerConfig() {
  const base = JSON.parse(fs.readFileSync(path.join(DIR, 'config.example.json'), 'utf8'));
  if (!fs.existsSync(CONFIG)) return base;
  const c = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  return { ...base, ...c, imap: { ...base.imap, ...(c.imap || {}) } };
}

function corpoJson(req) {
  return new Promise((ok, erro) => {
    let s = '';
    req.on('data', (d) => (s += d));
    req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { erro(e); } });
  });
}

function responder(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function iniciar(agora) {
  if (robo) return false;
  const args = [path.join(DIR, 'agendador.js')];
  if (agora) args.push('--agora');
  robo = spawn(process.execPath, args, { cwd: DIR });
  registrar(`▶ Robô iniciado ${agora ? '(tentando agora)' : '(esperando a abertura)'}`);
  robo.stdout.on('data', registrar);
  robo.stderr.on('data', registrar);
  robo.on('exit', (code) => { registrar(`■ Robô parou (código ${code}).`); robo = null; });
  return true;
}

function agendamentoSemanal(ativar) {
  return new Promise((ok) => {
    execFile('launchctl', ['unload', PLIST], () => {
      if (!ativar) { fs.rmSync(PLIST, { force: true }); return ok(); }
      const c = lerConfig();
      const [h, m] = c.horaAbertura.split(':').map(Number);
      const inicio = new Date(2000, 0, 1, h, m - 10);
      fs.mkdirSync(path.dirname(PLIST), { recursive: true });
      fs.writeFileSync(PLIST, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.agendador.passaporte</string>
  <key>ProgramArguments</key><array><string>${process.execPath}</string><string>${path.join(DIR, 'agendador.js')}</string></array>
  <key>WorkingDirectory</key><string>${DIR}</string>
  <key>StartCalendarInterval</key><dict>
    <key>Weekday</key><integer>1</integer>
    <key>Hour</key><integer>${inicio.getHours()}</integer>
    <key>Minute</key><integer>${inicio.getMinutes()}</integer>
  </dict>
  <key>StandardOutPath</key><string>${LOG}</string>
  <key>StandardErrorPath</key><string>${LOG}</string>
</dict></plist>`);
      execFile('launchctl', ['load', PLIST], () => ok());
    });
  });
}

const servidor = http.createServer(async (req, res) => {
  try {
    const url = req.url.split('?')[0];
    if (req.method === 'GET' && url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(DIR, 'public/index.html')));
    }
    if (req.method === 'GET' && url === '/api/estado') {
      return responder(res, 200, { config: lerConfig(), rodando: !!robo, semanal: fs.existsSync(PLIST) });
    }
    if (req.method === 'POST' && url === '/api/config') {
      fs.writeFileSync(CONFIG, JSON.stringify(await corpoJson(req), null, 2));
      registrar('✔ Dados salvos.');
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url === '/api/iniciar') {
      const { agora } = await corpoJson(req);
      return responder(res, 200, { ok: iniciar(!!agora) });
    }
    if (req.method === 'POST' && url === '/api/parar') {
      if (robo) robo.kill('SIGTERM');
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url === '/api/semanal') {
      const { ativar } = await corpoJson(req);
      await agendamentoSemanal(!!ativar);
      registrar(ativar ? '✔ Agendado para toda segunda (o Mac precisa estar ligado).' : '✔ Agendamento semanal desligado.');
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url === '/api/testar-email') {
      registrar('… Testando acesso ao e-mail');
      const p = spawn(process.execPath, [path.join(DIR, 'codigo-email.js')], { cwd: DIR });
      p.stdout.on('data', registrar);
      p.stderr.on('data', registrar);
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url === '/api/log') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      for (const l of linhas) res.write(`data: ${JSON.stringify(l)}\n\n`);
      ouvintes.add(res);
      req.on('close', () => ouvintes.delete(res));
      return;
    }
    responder(res, 404, { erro: 'não encontrado' });
  } catch (e) {
    responder(res, 500, { erro: e.message });
  }
});

// mostra também o que o robô escreveu quando rodou sozinho na segunda
if (fs.existsSync(LOG)) registrar(fs.readFileSync(LOG, 'utf8').split('\n').slice(-40).join('\n'));

servidor.listen(PORTA, '127.0.0.1', () => {
  const endereco = `http://localhost:${PORTA}`;
  console.log(`Interface aberta em ${endereco} (Ctrl+C para fechar)`);
  execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [endereco], () => {});
});
