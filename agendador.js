// Assistente de agendamento no Prenot@Mi (prenotami.esteri.it)
//
// O que ele faz:
//   1. Abre um Chrome com perfil próprio (guarda o login entre as execuções).
//   2. Faz login com seu e-mail e senha. Se aparecer CAPTCHA, ele avisa e espera você resolver.
//   3. Fica esperando até poucos minutos antes da abertura (segunda, 16h).
//   4. A partir daí abre a página do serviço de passaporte repetidamente, com intervalo
//      educado (5 a 9 s), até a vaga aparecer.
//   5. Quando a vaga abre, ele preenche o formulário, escolhe a primeira data e horário
//      livres, lê o código de confirmação na sua caixa de e-mail (IMAP) e confirma.
//      Se alguma etapa falhar, toca alarme para você terminar na janela.
//
// Ele NÃO tenta burlar CAPTCHA: se aparecer um, ele avisa e espera você resolver.
//
// Uso:
//   node agendador.js          -> espera o horário da abertura
//   node agendador.js --agora  -> começa a tentar imediatamente (bom para testar)

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { chromium } = require('playwright');
const { esperarCodigo } = require('./codigo-email');

const DIR = __dirname;
const cfg = JSON.parse(fs.readFileSync(path.join(DIR, 'config.json'), 'utf8'));
const senha = process.env.PRENOTAMI_SENHA || cfg.senha;
const AGORA = process.argv.includes('--agora');

const BASE = 'https://prenotami.esteri.it';
const TEXTOS_SEM_VAGA = [
  // italiano
  'esauriti',                        // "i posti disponibili per il servizio scelto sono esauriti"
  'non ci sono date disponibili',    // "Al momento non ci sono date disponibili per il servizio richiesto"
  'riprovare domani',
  // inglês
  'currently booked',                // "Sorry, all appointments for this service are currently booked"
  'check again tomorrow',
  'no dates available',
  'fully booked',
  'sold out',
  // português
  'esgotad',
  'não há datas disponíveis',
  'nao ha datas disponiveis',
  'no momento não há',
  'tente novamente amanhã',
];

// Formato aceito para o link do serviço
const FORMATO_LINK = /^https:\/\/prenotami\.esteri\.it\/Services\/Booking\/\d+\/?$/i;

const log = (...a) => console.log(new Date().toLocaleTimeString('pt-BR'), '-', ...a);
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const aleatorio = (min, max) => min + Math.random() * (max - min);

function avisar(titulo, texto, falar) {
  const esc = (s) => String(s).replace(/"/g, '\\"');
  execFile('osascript', ['-e', `display notification "${esc(texto)}" with title "${esc(titulo)}" sound name "Glass"`], () => {});
  if (falar) execFile('say', ['-v', 'Luciana', falar], () => execFile('say', [falar], () => {}));
}

function horarioAlvo() {
  const [h, m] = cfg.horaAbertura.split(':').map(Number);
  const alvo = new Date();
  alvo.setHours(h, m, 0, 0);
  return alvo;
}

async function estaLogado(page) {
  const url = page.url();
  if (/\/(UserArea|Services)/i.test(url)) return true;
  return (await page.locator('a[href*="Logout"], a[href*="logout"]').count()) > 0;
}

async function fazerLogin(page) {
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  if (await estaLogado(page)) { log('Já estava logado.'); return; }

  const email = page.locator('#login-email, input[name="Email"], input[type="email"]').first();
  const pass = page.locator('#login-password, input[name="Password"], input[type="password"]').first();
  try {
    await email.waitFor({ timeout: 15000 });
    await email.fill(cfg.email);
    if (senha) {
      await pass.fill(senha);
      await page.locator('button[type="submit"], input[type="submit"]').first().click();
    }
  } catch (e) {
    log('Não achei o formulário de login automaticamente:', e.message);
  }

  if (!(await estaLogado(page))) {
    avisar('Prenot@Mi', 'Termine o login (CAPTCHA ou senha) na janela do Chrome.', 'Termine o login no Prenotami');
    log('Esperando você completar o login na janela (CAPTCHA, senha)...');
  }
  for (let i = 0; i < 600 && !(await estaLogado(page)); i++) await dormir(1000);
  if (!(await estaLogado(page))) throw new Error('Login não concluído em 10 minutos.');
  log('Login ok.');
}

async function semVaga(page) {
  const corpo = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
  return TEXTOS_SEM_VAGA.some((t) => corpo.includes(t));
}

// Tira e-mails, números longos e nomes depois de "Benvenuto/Welcome" antes de ir para o log.
function semDadosPessoais(texto) {
  return texto
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[e-mail]')
    .replace(/\d{5,}/g, '[número]')
    .replace(/(benvenut[oa]|welcome|bem-vind[oa])[^\n.]*/gi, '$1 [nome]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

// Texto do aviso aberto (janela modal, alerta) para entender uma página inesperada.
async function textoDoAviso(page) {
  const aviso = page.locator('.modal.show, .modal.in, .jconfirm-box, [role="dialog"]:visible, [role="alertdialog"]:visible, .alert:visible, .swal2-popup, .toast.show').first();
  let t = '';
  if (await aviso.count()) t = await aviso.innerText().catch(() => '');
  if (!t) t = await page.locator('main, #main, .container, body').first().innerText().catch(() => '');
  return semDadosPessoais(t || '(sem texto)');
}

async function voltouParaLogin(page) {
  return (await page.locator('#login-email, input[type="password"]').count()) > 0;
}

async function temFormularioOuCalendario(page) {
  if (!/\/Services\/Booking\//i.test(page.url())) return false;
  const n = await page.locator('form input, form select, form textarea, #datetimepicker, .calendario, [class*="calendar"]').count();
  return n > 0;
}

async function prepararFormulario(page) {
  try {
    if (cfg.marcarPrivacidade) {
      const priv = page.locator('#PrivacyCheck, input[type="checkbox"][name*="rivacy"]').first();
      if (await priv.count()) await priv.check({ force: true });
    }
    if (cfg.notas) {
      const nota = page.locator('textarea').first();
      if (await nota.count()) await nota.fill(cfg.notas);
    }
  } catch (e) {
    log('Pré-preenchimento parcial:', e.message);
  }
}

// Clica no primeiro botão visível cujo texto bate com algum dos textos.
async function clicarBotao(page, textos) {
  for (const t of textos) {
    const b = page.locator(`button:visible, input[type="submit"]:visible, a.btn:visible`).filter({ hasText: new RegExp(t, 'i') }).first();
    if (await b.count()) { await b.click(); return true; }
    const inp = page.locator(`input[type="submit"][value*="${t}" i]:visible`).first();
    if (await inp.count()) { await inp.click(); return true; }
  }
  return false;
}

async function escolherPrimeiraData(page) {
  // dias livres no calendário do Prenot@Mi aparecem marcados como disponíveis
  const dia = page.locator('.availableDay, td.day.available, td[class*="available"]:not(.disabled), .day:not(.disabled):not(.old):not(.new):not(.unavailable)[data-date]').first();
  await dia.waitFor({ timeout: 20000 });
  log('Escolhendo o dia:', (await dia.innerText().catch(() => '?')).trim());
  await dia.click();
  // horários aparecem como opções depois de clicar no dia
  const hora = page.locator('input[type="radio"]:not([disabled]):visible, [id*="slot" i]:not(.disabled):visible, .timeSlot:visible').first();
  await hora.waitFor({ timeout: 15000 });
  await hora.click({ force: true });
  log('Horário escolhido.');
}

async function preencherCodigo(page, desde) {
  const campo = page.locator('#otp-input, input[name*="otp" i], input[id*="otp" i], input[placeholder*="OTP" i], input[name*="codice" i]').first();
  await campo.waitFor({ timeout: 30000 });
  log('Campo do código apareceu. Lendo o e-mail...');
  const codigo = await esperarCodigo(cfg.imap, desde, 180000, log);
  if (!codigo) throw new Error('O código não chegou no e-mail em 3 minutos.');
  log('Código recebido:', codigo);
  await campo.fill(codigo);
}

// Faz o agendamento inteiro: formulário -> calendário -> código do e-mail -> confirmação.
async function agendarSozinho(page) {
  await prepararFormulario(page);
  const desde = Date.now();

  // 1. formulário com os dados (pode não existir em alguns consulados)
  if (!(await page.locator('.availableDay, td.day, [class*="calendar"]').count())) {
    await clicarBotao(page, ['Avanti', 'Next', 'Prenota', 'Continua']);
    await page.waitForLoadState('domcontentloaded').catch(() => {});
  }

  // 2. calendário
  await escolherPrimeiraData(page);
  await clicarBotao(page, ['Prenota', 'Conferma', 'Avanti', 'Confirm', 'Book']);

  // 3. código por e-mail
  await preencherCodigo(page, desde);
  await clicarBotao(page, ['Conferma', 'Prenota', 'Avanti', 'Confirm', 'Invia']);

  // 4. checa se deu certo
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  const texto = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
  const ok = /prenotazione (effettuata|confermata)|booking confirmed|riepilogo|confermata/.test(texto);
  await page.screenshot({ path: path.join(DIR, `agendamento-${Date.now()}.png`), fullPage: true }).catch(() => {});
  return ok;
}

(async () => {
  if (!FORMATO_LINK.test(String(cfg.urlServico || '').trim())) {
    log('Link do serviço inválido. Use o link do botão PRENOTA do passaporte, no formato https://prenotami.esteri.it/Services/Booking/1234');
    process.exit(2);
  }
  const contexto = await chromium.launchPersistentContext(path.join(DIR, 'perfil'), {
    channel: 'chrome',          // usa o Google Chrome instalado no Mac
    headless: false,
    viewport: null,
    locale: 'it-IT',
  });
  const page = contexto.pages()[0] || (await contexto.newPage());

  await fazerLogin(page);

  if (!AGORA) {
    const inicio = new Date(horarioAlvo().getTime() - cfg.comecarMinutosAntes * 60000);
    log('Aguardando até', inicio.toLocaleTimeString('pt-BR'), 'para começar.');
    while (Date.now() < inicio.getTime()) {
      // mantém a sessão viva a cada ~4 min sem martelar o site
      await dormir(Math.min(240000, inicio.getTime() - Date.now()));
      if (Date.now() < inicio.getTime()) {
        await page.goto(BASE + '/Services', { waitUntil: 'domcontentloaded' }).catch(() => {});
        if (await voltouParaLogin(page)) await fazerLogin(page);
      }
    }
  }

  const limite = (AGORA ? Date.now() : horarioAlvo().getTime()) + cfg.pararAposMinutos * 60000;
  let tentativa = 0;
  log('Começando as tentativas em', cfg.urlServico);

  while (Date.now() < limite) {
    tentativa++;
    try {
      await page.goto(cfg.urlServico, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});

      if (await voltouParaLogin(page)) {
        log('Sessão caiu, refazendo login.');
        await fazerLogin(page);
        continue;
      }
      if (await semVaga(page)) {
        log(`Tentativa ${tentativa}: sem vaga ainda.`);
      } else if (await temFormularioOuCalendario(page)) {
        log('VAGA ABERTA! Agendando sozinho...');
        avisar('VAGA NO PRENOT@MI', 'Vaga aberta, o robô está agendando.', 'Vaga aberta! Agendando.');
        let ok = false;
        try {
          ok = await agendarSozinho(page);
        } catch (e) {
          log('Não consegui terminar sozinho:', e.message.split('\n')[0]);
        }
        if (ok) {
          log('AGENDAMENTO CONFIRMADO. Print salvo na pasta. Confira o e-mail de confirmação.');
          avisar('PASSAPORTE AGENDADO', 'Agendamento confirmado! Confira o e-mail.', 'Passaporte agendado com sucesso!');
        } else {
          log('Não tenho certeza se confirmou. Termine na janela do Chrome.');
          avisar('VAGA NO PRENOT@MI', 'Termine o agendamento na janela do Chrome AGORA!', 'Preciso de ajuda, termine o agendamento no computador!');
        }
        log('A janela fica aberta. Feche o terminal (Ctrl+C) quando quiser.');
        await new Promise(() => {}); // não fecha a janela
      } else {
        // Não trata como "sem vaga": pode ser link errado ou aviso novo do site.
        log(`Tentativa ${tentativa}: página inesperada (${page.url().split('?')[0]}). Aviso na tela: "${await textoDoAviso(page)}"`);
      }
    } catch (e) {
      log(`Tentativa ${tentativa}: erro ${e.message.split('\n')[0]}`);
    }
    await dormir(aleatorio(cfg.intervaloMinSegundos, cfg.intervaloMaxSegundos) * 1000);
  }

  log('Tempo esgotado sem vaga. Tento de novo na próxima segunda.');
  avisar('Prenot@Mi', 'Sem vaga hoje. Nova tentativa na próxima segunda.', null);
  await contexto.close();
})().catch((e) => {
  log('Erro fatal:', e);
  avisar('Prenot@Mi', 'O agendador parou com erro. Veja o terminal.', 'O agendador parou com erro');
  process.exit(1);
});
