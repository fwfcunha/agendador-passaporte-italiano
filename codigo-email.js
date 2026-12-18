// Lê o código de confirmação (OTP) que o Prenot@Mi manda por e-mail.
// Funciona com Gmail (senha de app) ou qualquer caixa com IMAP.
const { ImapFlow } = require('imapflow');

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

function extrairCodigo(texto) {
  const limpo = texto.replace(/<[^>]+>/g, ' ').replace(/=\r?\n/g, '').replace(/\s+/g, ' ');
  // procura um número perto de "OTP", "codice" ou "code"
  const perto = limpo.match(/(?:otp|codice|code|código)[^0-9]{0,80}(\d{4,8})/i);
  if (perto) return perto[1];
  const solto = limpo.match(/\b(\d{6})\b/);
  return solto ? solto[1] : null;
}

// Espera até `timeoutMs` por um e-mail novo do Prenot@Mi recebido depois de `desde`.
async function esperarCodigo(imapCfg, desde, timeoutMs = 180000, log = console.log) {
  const cliente = new ImapFlow({
    host: imapCfg.host || 'imap.gmail.com',
    port: imapCfg.porta || 993,
    secure: true,
    auth: { user: imapCfg.usuario, pass: process.env.IMAP_SENHA || imapCfg.senha },
    logger: false,
  });
  await cliente.connect();
  const fim = Date.now() + timeoutMs;
  try {
    while (Date.now() < fim) {
      const lock = await cliente.getMailboxLock('INBOX');
      try {
        const uids = await cliente.search({ since: new Date(desde - 86400000), from: imapCfg.remetente || 'esteri.it' }, { uid: true });
        for (const uid of (uids || []).slice(-10).reverse()) {
          const msg = await cliente.fetchOne(uid, { source: true, internalDate: true }, { uid: true });
          if (!msg || new Date(msg.internalDate).getTime() < desde - 60000) continue;
          const codigo = extrairCodigo(msg.source.toString('utf8'));
          if (codigo) return codigo;
        }
      } finally {
        lock.release();
      }
      log('Aguardando o e-mail com o código...');
      await dormir(4000);
    }
    return null;
  } finally {
    await cliente.logout().catch(() => {});
  }
}

module.exports = { esperarCodigo, extrairCodigo };

// Teste: `npm run testar-email` mostra o código do último e-mail do Prenot@Mi das últimas 24h.
if (require.main === module) {
  const cfg = require('./config.json');
  esperarCodigo(cfg.imap, Date.now() - 86400000, 10000)
    .then((c) => console.log(c ? `Conexão ok. Último código encontrado: ${c}` : 'Conexão ok. Nenhum código do Prenot@Mi nas últimas 24h.'))
    .catch((e) => { console.error('Falha ao acessar o e-mail:', e.message); process.exit(1); });
}
