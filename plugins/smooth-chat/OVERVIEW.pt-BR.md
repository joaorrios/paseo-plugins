# Smooth Chat

Antes Chat Plus (ID `session-comments`). Desde a 2.0.0 o ID é `smooth-chat`.

Um plugin para tudo que acontece no chat do Paseo. Cada recurso tem um interruptor próprio na tela do Smooth Chat nas configurações do plugin; desligado, o recurso não registra nada no app. A escolha vale para cada app (este navegador, esta janela, este celular) e não passa pelo host.

| Recurso                | O que faz                                                                                             | Começa    |
| ---------------------- | ----------------------------------------------------------------------------------------------------- | --------- |
| Markdown no composer   | formatação enquanto você digita, controles e atalhos                                                  | ligado    |
| Comentários em trechos | comentar ou perguntar sobre trechos de respostas e mensagens enviadas; funciona com ou sem o Markdown | ligado    |
| Anotar em iframes      | **Anotar elemento** no navegador do Paseo também escolhe elementos dentro de iframes do mesmo site    | ligado    |
| Host antes do projeto  | na tela de novo workspace, o seletor de host vem antes do de projeto                                  | ligado    |
| Prévias de menções     | arquivos do workspace e links do GitHub nas mensagens mostram uma prévia ao passar o mouse ou tocar   | ligado    |
| Contexto               | explica de onde veio um trecho da conversa, com citações que levam à mensagem de origem               | ligado    |
| Sugestões de prompt    | o Claude Code sugere a próxima mensagem; **Tab** no composer vazio usa a sugestão                     | desligado |

## Comentários em trechos

Selecione texto das respostas, ou das suas próprias mensagens enviadas, para anexar comentários numerados ao próximo prompt. O botão **Comentar** aparece quando você termina a seleção; **⌘L** (Ctrl+L no Windows e no Linux) faz o mesmo. Sem seleção, o atalho continua focando o composer, como no Paseo. Uma bolha verde numerada identifica cada comentário no texto. Clique nela ou no anexo para editar: o trecho fica grifado e o popover oferece uma lixeira. Se o trecho estiver fora de vista, o popover mostra a citação sem perder o que você está escrevendo.

Cada anexo compacto leva o trecho original e sua observação, com as duas linhas no mesmo tamanho de fonte; o **x** no canto superior esquerdo, que aparece ao passar o ponteiro sobre o anexo, como nos anexos do Paseo, remove o anexo. Você pode consultar o contexto no histórico depois de enviar. Sem texto junto, os comentários enviados ficam dentro do balão da mensagem, como com texto. Os comentários vão no texto da mensagem, depois do que você digitou; por isso o app Android também os mostra, dobrados sob o número, no balão da mensagem. A citação preserva a numeração de listas e títulos.

Com o Side Chat Plus (`side-chat-plus`) ou, na falta dele, o Side Chat (`paseo-sidechat`) ativo no host da conversa, a seleção também oferece **Perguntar no chat lateral**, ou **⇧⌘L** (Ctrl+Shift+L no Windows e no Linux). Abre o mesmo popover dos comentários, com o trecho citado: escreva a pergunta e escolha **Perguntar**, ou tecle ⌘Enter. A pergunta vai direto para o chat lateral, com o trecho como citação, e a aba ou o painel dele abre; o composer, o rascunho e os anexos ficam como estavam. No Side Chat Plus, a pergunta aparece no balão do chat lateral como uma pílula recolhível **Question 1** / **Pergunta 1**, que abre o trecho e a pergunta, igual a um comentário. Se o chat lateral não responder em 45 segundos, o popover mostra um erro em vez de girar sem fim. Sem nenhum dos dois, a opção não aparece, e dentro de um chat lateral do Side Chat Plus também não, para não abrir um chat lateral de outro.

Os textos do complemento seguem o idioma do Paseo: português, chinês simplificado ou inglês nos outros idiomas. A troca de idioma vale na hora, sem recarregar. No Paseo anterior ao 0.14.0, que não tem escolha de idioma, os textos ficam em inglês. O bloco enviado ao agente não muda com o idioma e, desde a 1.6.1, fica todo em inglês (`## Comment N`, `### Selected text`, `### User comment`). Desde a 1.7.0, uma pergunta ao chat lateral vai como `## Question N`, `### Selected text`, `### User question`, numerada à parte dos comentários. Mensagens antigas com `## Comentário N` continuam aparecendo como comentários. Um aparelho com o complemento anterior à 1.6.0 mostra as mensagens novas como texto cru até ser atualizado.

## Contexto de um trecho

Em conversas longas, selecione um trecho e escolha **Pedir contexto** na barra da seleção, ou tecle **⌥⌘L** (Ctrl+Alt+L no Windows e no Linux). Um cartão abre junto ao trecho com poucas linhas curtas: a que o trecho se refere, por que surgiu, o que foi achado e o que ainda está em aberto. Não é um dicionário: o cartão explica o trecho pela própria conversa.

As linhas aparecem no cartão enquanto são escritas. Você pode clicar em outro lugar ou rolar o chat enquanto isso: a consulta continua. Quando a resposta fica pronta, o cartão abre junto ao trecho se ele estiver à vista; se não estiver, uma pílula **Contexto pronto** com uma seta aparece na borda de cima ou de baixo do chat, do lado onde o trecho está. Clicar nela rola até o trecho e abre o cartão; rolar até o trecho por conta própria faz o mesmo. Quando a consulta não acha contexto, a pílula leva ao cartão com esse aviso; quando falha, ela diz **O contexto falhou** e o cartão oferece tentar de novo.

Cada linha termina com números pequenos. Clicar num número rola até a mensagem de onde aquilo veio e a destaca, mesmo quando ela está muito acima do que o chat carregou: o rodapé do cartão mostra "Carregando essa mensagem…" enquanto o Smooth Chat traz aquela parte da conversa, como faz o índice do chat do Paseo. O cartão fica fixo no canto do chat enquanto isso. O cartão só cita mensagens que existem na conversa; quando não acha o contexto, ele diz isso em vez de inventar.

Quando o salto rola o chat, uma pílula **Voltar** aparece no pé do chat e devolve o chat ao ponto exato de antes do salto. Vários saltos seguidos guardam o primeiro ponto. A pílula fica até você clicar nela ou fechá-la no **x**.

Ao fechar, o trecho fica com um sublinhado pontilhado. Parar o ponteiro sobre ele reabre o cartão, sem nova consulta, também depois de recarregar a janela. O cartão não abre enquanto o ponteiro só passa por cima, com um botão do mouse apertado, nem quando o composer ou outro painel cobre o trecho. A lixeira do cartão apaga a explicação e o sublinhado. **Continuar no chat lateral** abre o Side Chat Plus com o trecho e a explicação, pelo mesmo caminho de **Perguntar no chat lateral**.

A explicação roda neste host, com o login do provedor, por um agente sem ferramentas. Ele lê a conversa recente inteira e, de antes dela, as mensagens que usam as palavras raras do trecho, para explicar o que foi definido muito acima. O agente roda sem as configurações pessoais do Claude Code (hooks e plugins), que dobravam o tempo de cada consulta, e fica aberto por 10 minutos depois da resposta, ou até 8 perguntas: a próxima pergunta no mesmo chat manda só o que mudou e sai mais rápido. Depois disso ele é arquivado. O modelo padrão é o Claude Haiku 5.5 (cerca de US$ 0,004 por uso; cerca de 13 segundos na primeira pergunta de um chat e de 5 a 10 nas seguintes); a tela do Smooth Chat permite trocar para o Claude Sonnet 5.5 ou para o próprio modelo do chat. A resposta vem no idioma da conversa. As explicações ficam no host em `plugin-data/smooth-chat/context/`, até 200 por conversa.

## Markdown no composer

O composer aplica Markdown enquanto você escreve ou cola: negrito, itálico, títulos, listas, citações, código e links.

Selecione texto para abrir os controles flutuantes ou use o botão compacto **Aa**, fixo à direita do composer. O aviso de atalho aparece à sua esquerda, alinhado verticalmente. O menu de estilo alterna entre texto normal e títulos H1 a H6; o elo de corrente insere links. Os controles ficam fora da rolagem do prompt.

Ao escolher um comando, uma skill, um arquivo ou uma pasta na lista que abre com **/** ou **@**, o item vira um bloco destacado, com ícone do tipo. O agente recebe o mesmo texto de antes, como `/review` ou `"src/app.ts"`. **Backspace** logo depois do bloco apaga o bloco inteiro e deixa só a **/** ou o **@**, que reabre a lista; **Cmd+Z** traz o bloco de volta. Texto digitado ou colado continua comum. Os blocos voltam quando você reabre o rascunho.

No app de computador, links da web nas respostas dos agentes abrem no navegador do próprio Paseo com **⌘+clique** (Ctrl+clique no Windows e no Linux) ou pelo botão direito, em **Abrir no navegador do Paseo**. O primeiro link divide o workspace e abre à direita; os seguintes viram novas abas nessa divisão, sem criar outras. Se você fechar a divisão, o próximo link a recria. O menu do botão direito também oferece **Abrir no navegador padrão** e **Copiar endereço do link**. O clique simples continua abrindo no navegador padrão, e links de arquivo seguem como antes. Em janela estreita, a aba abre no painel atual.

Com envio por Enter ativado, **Enter** envia e **Shift+Enter** cria um parágrafo ou o próximo item da lista. **Tab** aumenta o recuo de itens e citações; **Shift+Tab** reduz. No começo da linha, **Backspace** remove um nível de lista ou citação e reduz títulos de H3 para H2, H1 e texto normal. Shift+Tab também reduz títulos quando o cursor está no começo da linha. Fora dessas estruturas, o atalho original do Paseo continua disponível.

## Anotar em iframes

No navegador do Paseo (app de computador), **Anotar elemento** normalmente trata um `<iframe>` como um elemento só. Com este recurso, a marcação entra nos iframes do mesmo site: o elemento escolhido lá dentro vai para o agente como qualquer outro. Iframes de outro site continuam como um elemento só, e os números que o Paseo desenha sobre elementos já anotados não aparecem dentro dos iframes. Depende do script interno do marcador do Paseo; uma versão nova pode desligá-lo sem aviso.

## Prévias de menções

Nas mensagens do chat, um arquivo do workspace ou um link do GitHub mostra uma prévia ao passar o mouse, num cartão preso à menção:

- **Imagem** (PNG, JPEG, GIF, WebP, SVG e outras): a miniatura, com caminho, dimensões e tamanho.
- **Código e texto:** as primeiras linhas com cores, ou as linhas em volta quando a menção cita uma linha (`app.ts:40`); embaixo, caminho, número de linhas e tamanho.
- **GitHub:** pull request e issue com título, estado (aberto, mesclado, fechado, rascunho), autor, data e linhas somadas e removidas; commit com a mensagem e o autor; arquivo com as primeiras linhas, ou as citadas no link (`#L10-L20`); repositório com a descrição.

Clicar no cartão abre: o arquivo no painel de arquivos do Paseo, o link como o Paseo abre links. Na web numa tela de toque, o primeiro toque mostra o cartão e um toque nele abre.

No app Android, as prévias valem para as respostas do agente. O primeiro toque numa menção mostra o cartão perto dela; **Abrir**, ou um segundo toque na mesma menção, abre como o Paseo abriria; um toque fora fecha. Planos, prévias de arquivo e outros textos em Markdown abrem os links direto, como antes.

Valem os caminhos que o Paseo já transforma em link e também nomes que ele deixa como texto, como `docs/tela.png` ou `logo.png`; esses ganham a cor de link. Um nome que não existe no workspace perde a cor no primeiro hover. Só arquivos dentro da pasta do workspace são lidos. O host lê o arquivo, ou pergunta ao GitHub pelo `gh` já autenticado nele (sem `gh`, pela API pública, que só vê repositórios públicos); nenhum token sai do host. Nada é lido antes do hover, e cada prévia fica guardada por um minuto. Precisa do Smooth Chat no host da conversa; funciona no app de computador, na web e no app Android 0.16. Numa versão do app Android cujo código de Markdown mudou, o recurso não liga e os links abrem como antes.

## Host antes do projeto

O host decide quais projetos existem, por isso o seletor de host passa para antes do de projeto na tela de novo workspace. A ordem do Tab do teclado continua a do Paseo.

## Sugestões de prompt

Depois de cada turno, o Claude Code pode sugerir a próxima mensagem. Com este recurso ligado, a sugestão aparece no lugar do texto de exemplo do composer vazio, com a tecla **Tab** à direita. **Tab** põe a sugestão no rascunho, para enviar como está ou editar. Ela some enquanto há texto no composer; enviar uma mensagem ou usar a sugestão a esconde até o próximo turno. O Claude Code não sugere em todo turno, nem no começo da conversa ou no modo de plano.

Vale só para o Claude Code, e só para conversas abertas depois de ligar. Cada sugestão é mais uma requisição curta ao modelo. Funciona em hosts macOS e Linux.

O Paseo não pede nem guarda essas sugestões. Ligar o recurso troca o comando do Claude no host (`agents.providers.claude.command` na configuração do daemon) por um lançador do plugin, que inicia o Claude de sempre com `--prompt-suggestions` e guarda a última sugestão de cada conversa. A saída do Claude passa sem mudança. Se o host já tinha um comando próprio para o Claude, o lançador roda esse comando. Desligar o recurso pelo interruptor devolve o comando anterior. A troca vale para o host inteiro: os outros apps ligados a ele também passam a iniciar o Claude pelo lançador, mas só mostram a sugestão se tiverem o recurso ligado. Remover o complemento sem desligar o recurso deixa o lançador no lugar, e o Claude continua iniciando por ele.

## No celular (Android)

No app Android o Smooth Chat liga **Comentários em trechos**, **Host antes do projeto** e **Biblioteca**. Markdown no composer e Anotar em iframes dependem do app de computador e não aparecem na tela do Smooth Chat no celular. Os três recursos leem partes internas do app; numa versão do app que o Smooth Chat ainda não conhece, a tela avisa e eles ficam desligados até uma atualização do complemento.

- **Comentar:** o app não deixa o plugin ler uma seleção de texto, então a pílula **Comentar**, acima do composer, abre uma folha com a última resposta do agente dividida em trechos. As setas trocam de resposta. Um toque num trecho abre o campo do comentário já focado, com o trecho citado acima e o botão de anexar ao lado, os dois visíveis sobre o teclado. O lápis ajusta a citação. O comentário entra no rascunho sem mexer no texto que você digitou e vai no texto da mensagem ao enviar, como no computador.
- **Vários comentários:** todos ficam num anexo só, **N comentários**. Toque nele para ver a lista: toque num comentário para editar, na lixeira para remover, ou em **Comentar outro trecho**. O **x** do canto do anexo é do Paseo e remove todos com um toque.
- **Contexto:** ainda não existe no celular. O app não entrega a seleção de texto nem deixa desenhar sublinhados no texto, então o trecho teria de vir da folha de trechos do **Comentar**, o cartão seria uma folha nativa com as citações em lista, e o sublinhado daria lugar a uma marca no trecho dentro da folha.
- **Biblioteca:** fica no menu **+** do painel lateral (o mesmo de Arquivos e Alterações). Tocar num item abre uma folha com **Abrir** (links), **Anexar à mensagem** e **Copiar**. Links entram no rascunho como anexo; arquivos, como o anexo de arquivo do Paseo.

## Separador de anexos

O agente recebe a mensagem e cada anexo de texto em blocos seguidos. Com o Smooth Chat ativo, cada anexo de texto (arquivo do workspace, item da Biblioteca, anexo de outro plugin) começa com uma linha `---`, no computador e no celular, para o agente não ler o anexo como continuação da mensagem. O balão enviado não muda. Issues e pull requests anexados são montados pelo host e ficam como estão.

## Instalação

Pelo Git: `paseo plugin install git:joaorrios/paseo-plugins:plugins/smooth-chat`. Na instalação direta pelo repositório Git, o host precisa de Node.js 22.13 ou posterior e npm. A preparação declarada instala as dependências pelo lockfile, com scripts de dependências desativados, e compila o cliente do plugin. Os pacotes ZIP prontos já incluem esse cliente e não executam essa preparação.

Com o Paseo Desktop oficial aberto no macOS, extraia o pacote e abra `Instalar.command`. O instalador usa o próprio Paseo e copia o complemento para `~/.paseo/local-extensions/smooth-chat`. A pasta instalada contém tudo que ele precisa; o clone e os servidores de desenvolvimento podem permanecer fechados. O ID da instalação é `smooth-chat`.

### Vindo do Chat Plus

O instalador desliga o Chat Plus (`session-comments`) antes de ligar o Smooth Chat e o liga de novo se algo falhar. Depois, recarregue a janela. Na primeira vez, o Smooth Chat copia o que o ID antigo deixou: os comentários salvos no host, as respostas de contexto, as sugestões do Claude, os interruptores e os blocos de cada rascunho. Rascunhos com comentários continuam com seus comentários. Os dados do ID antigo ficam onde estão; para voltar, `paseo plugin disable smooth-chat && paseo plugin enable session-comments` e recarregue a janela.

O complemento fica fora de `Paseo.app`. As atualizações oficiais preservam sua instalação e os comentários salvos no host. A tela do Smooth Chat nas configurações traz os interruptores dos recursos e informa a compatibilidade do editor. Uma interface diferente usa o editor original até receber uma atualização do complemento. Você continua com seus rascunhos.

Desativar o complemento devolve o editor original. Ao atualizar o código do complemento, recarregue a janela do Paseo para carregar a nova implementação.

## Dados e segurança

Ao adicionar, editar, responder sim ou não ou remover um comentário, o chip muda na hora e o host grava em segundo plano; um pequeno indicador no chip mostra a gravação, e você pode continuar trabalhando, fechar o cartão ou clicar fora. Se a gravação falhar, o chip fica com o texto, mostra o erro e oferece **Tentar de novo**. Remover apaga o registro temporário no host antes de retirar o anexo; até lá o chip fica esmaecido, e volta com o erro se o host recusar; se você enviar a mensagem nesse meio tempo, esse comentário não vai junto. Os comentários já enviados continuam no histórico; os outros rascunhos e anexos em fila permanecem independentes dessa exclusão. Uma vez por dia, o host apaga os registros de comentários enviados há mais de 30 dias; o texto deles continua na mensagem enviada, e um comentário ainda não enviado nunca é apagado. Em mensagens enviadas antes da versão 1.5.0, que não levam os comentários no texto, os chips desses comentários somem junto.

O host distribui o cliente do plugin aos aplicativos conectados. Por isso, instalar em um host pode fazer o Markdown aparecer em mais de um computador. Os comentários usam o armazenamento do host da conversa, que precisa ter o plugin instalado.

O editor usa uma adaptação interna não documentada, permitida pelo alcance dos plugins confiáveis. Ela altera funções na memória e não modifica os arquivos do aplicativo. Isso não transforma esses pontos internos em uma API com suporte dos mantenedores. Plugins executam com permissões amplas; manter o pacote privado não substitui tratar textos e arquivos como entradas não confiáveis.

## Desenvolvimento

No código-fonte do complemento, `npm install` e `npm run package` geram somente o complemento. Não compilam o Paseo. O arquivo gerado em `dist/` contém o cliente pronto, os contratos do servidor e as licenças. Quem instala esse pacote não precisa instalar dependências nem executar a compilação.

As adaptações privadas ficam em `client/host-contracts.ts` e nos módulos `.web.*`. A interface original só é acessada após conferir o SHA-256 de seu arquivo JavaScript. Numa versão fora da lista, `client/module-discovery.ts` procura os módulos pelo que exportam e só ativa se achar exatamente um para cada; se faltar algum, o editor original continua. Os blocos do autocomplete usam mais dois módulos, `useAgentAutocomplete` e `useAgentCommandsQuery`, que existem a partir do 0.12.0; sem eles, o editor funciona sem blocos. Os links no navegador do Paseo usam `createWorkspaceBrowser`, `openWorkspaceTargetBeside` e `parseHostWorkspaceRouteFromPathname`, também a partir do 0.12.0; sem algum deles, os links abrem como no Paseo. Antes de ampliar a lista, rode `node scripts/check-module-discovery.mjs <bundle>` e valide o fluxo no aplicativo oficial.
