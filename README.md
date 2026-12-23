# Agendador do passaporte italiano (Prenot@Mi)

Robô que entra no Prenot@Mi, espera a abertura das vagas (segunda às 16h), escolhe a
primeira data e horário livres, lê o código de confirmação no seu e-mail e confirma.
Tudo controlado por uma tela simples no navegador.

O CAPTCHA continua com você: se aparecer, o robô avisa e espera você resolver na janela.

## Instalar (uma vez)
Precisa de **Google Chrome** e **Node.js** (https://nodejs.org) no Mac.

```bash
git clone https://github.com/fwfcunha/agendador-passaporte-italiano.git
```

## Usar
1. No Finder, dê dois cliques em **`Iniciar.command`** (na primeira vez ele instala o que precisa).
   Se o Mac bloquear, clique com o botão direito > Abrir. Também dá para rodar `npm start`.
2. Abre a tela `http://localhost:4321`. Preencha:
   - e-mail e senha do Prenot@Mi;
   - link do serviço de passaporte (aba Prenota, botão direito em PRENOTA > copiar link);
   - seu Gmail e uma **senha de app** (crie em https://myaccount.google.com/apppasswords) para o robô ler o código.
3. Clique **Testar e-mail** para conferir o acesso.
4. Clique **▶ Play**. O robô faz login e espera a abertura. Deixe a janela do Chrome aberta.
   **Tentar agora** começa na hora (bom para testar fora do horário).
5. Para rodar sozinho toda segunda, marque **Rodar sozinho toda segunda-feira**.
   Para o Mac acordar sozinho antes, rode uma vez no Terminal:
   `sudo pmset repeat wakeorpoweron M 15:45:00`

O modo de segunda roda de uma cópia em `~/Library/Application Support/AgendadorPassaporte`,
porque o macOS não deixa tarefas agendadas abrirem arquivos em Documentos, Mesa ou Downloads.
A tela atualiza essa cópia sozinha quando você salva os dados ou abre o `Iniciar.command`.
O log do modo de segunda fica em `~/Library/Application Support/AgendadorPassaporte/agendador.log`
e aparece na tela quando você abre o agendador.

O que o robô faz aparece na própria tela. No fim ele salva um print `agendamento-*.png`.

## Atualizar para uma versão nova
Feche a tela (Ctrl+C no Terminal) e, na pasta do agendador, rode:
```bash
git pull
npm install
```
Depois abra o `Iniciar.command` de novo. Seus dados (`config.json`) e o login salvo (`perfil/`)
não são apagados, porque não fazem parte do repositório.
Se você baixou o ZIP em vez de usar git: baixe o novo ZIP, extraia e copie para a pasta nova
o `config.json` e a pasta `perfil` da antiga.

## Segurança
Seus dados ficam só no seu Mac, em `config.json`, que não vai para o GitHub.
A tela só abre no seu computador (localhost).

## Cuidados
- O intervalo entre tentativas é de 5 a 9 segundos. Não diminua: acesso demais pode bloquear a conta.
- Os nomes dos campos do site foram estimados. Se algo não for reconhecido, o robô toca alarme
  para você terminar na janela, e a tela mostra em que passo parou.
