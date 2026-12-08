O Smooth Chat permite responder a um agente ponto a ponto, perguntar o que qualquer trecho quer dizer e escrever prompts em Markdown, direto no chat do Paseo. Os comentários vão dentro da sua próxima mensagem como blocos numerados, e o agente lê cada citação ao lado da sua observação.

## Como funciona

O Smooth Chat funciona dentro do chat do próprio Paseo, no host que roda o chat. Cada recurso tem seu interruptor em **Configurações → Plugins → Smooth Chat**, e todos começam ligados, menos Sugestões de prompt.

### Lendo respostas

- **Contexto:** selecione um trecho e tecle ⌥⌘L (Ctrl+Alt+L). Um cartão explica em poucas linhas a que o trecho se refere, por que surgiu e o que ainda está em aberto. Cada linha termina com números que levam à mensagem de origem, mesmo muito acima do que o chat carregou; **Voltar** devolve você ao ponto onde estava. O trecho fica com um sublinhado pontilhado que reabre o cartão.
- **Prévias de menções:** passe o mouse sobre um pull request ou issue do GitHub para ver estado, autor e comentários; sobre um commit ou repositório para o resumo; sobre um arquivo do workspace para a miniatura da imagem ou as primeiras linhas, ou as citadas, do código.
- **Links no navegador do Paseo:** ⌘+clique (Ctrl+clique) num link da web numa resposta abre o link no navegador do Paseo, numa divisão ao lado do chat.
- **Biblioteca:** uma aba do painel lateral com as mídias, os documentos e os links do chat, marcados pelo que o agente fez com cada um. Abra, copie ou anexe um item à próxima mensagem.
- **Perguntar no chat lateral:** com um plugin de chat lateral no host, ⇧⌘L manda uma pergunta sobre o trecho direto para o chat lateral, e o composer fica como estava.

### Escrevendo mensagens

- **Comentar um trecho:** selecione texto de uma resposta ou de uma mensagem sua e escolha **Comentar**, ou tecle ⌘L (Ctrl+L). Cada comentário ganha um marcador numerado no texto e um anexo compacto no composer. Clique em qualquer um dos dois para editar ou remover.
- **Enviar:** os comentários vão na mensagem depois do que você digitou, como blocos `## Comment N` com a citação e sua observação. Todo app mostra os comentários dobrados sob o número no balão enviado.
- **Comentar pelo celular:** a pílula **Comentar** abre a última resposta dividida em trechos; toque num, escreva, anexe. Vários comentários ficam num anexo só, que você pode revisar. Só no Android.
- **Anotar em iframes:** Anotar elemento no navegador do Paseo também escolhe elementos dentro de iframes do mesmo site.
- **Markdown enquanto você digita:** listas, negrito, código na linha e blocos de código, e links aparecem formatados enquanto você escreve ou cola, junto com itálico, citações e títulos. Os controles flutuantes e o botão **Aa** formatam uma seleção; Tab e Shift+Tab mudam o recuo de listas e citações.
- **Blocos:** comandos, skills, arquivos e pastas escolhidos nas listas de / e @ viram blocos destacados. O agente recebe o mesmo texto de antes.
- **Sugestões de prompt:** liga as sugestões de prompt do próprio Claude Code, o mesmo recurso que o Claude Code mostra no terminal e que lá funciona do mesmo jeito. Depois de um turno, o Claude Code sugere sua próxima mensagem; Tab no composer vazio usa a sugestão.

### Rodando comandos

- **Rodar no terminal:** um botão sob cada bloco de código `bash`, `sh`, `shell` ou `zsh` de uma resposta pronta do agente. O clique abre um terminal ao lado do chat e roda esse bloco no workspace do chat, no host do chat, com o seu usuário de lá. O terminal mostra o que rodou e o código de saída, e depois fica aberto com o seu shell na pasta do workspace. Tem seu próprio interruptor.

### Criando um workspace

- **Host primeiro:** em **Novo workspace**, escolha o host antes do projeto, já que ele decide quais projetos estão disponíveis.

## Instalação

- **Requisitos:** Paseo 0.11.2 ou posterior, num host com Git, Node.js 22.13 ou posterior e npm. Recarregue a janela depois de instalar ou atualizar.
- **Um host, todos os apps:** o host entrega o plugin a todo app conectado a ele, então computador, web e celular recebem tudo de uma instalação só.
- **Por app:** cada app guarda seus interruptores (este navegador, esta janela, este celular), não o host.
- **Versões do Paseo:** alguns recursos se desligam em builds do Paseo que o plugin ainda não reconhece.

## Dados

- **Comentários:** ficam nas configurações do plugin no host do chat. Os registros de comentários enviados são apagados depois de 30 dias; o texto deles continua na mensagem.
- **Contexto:** Claude Haiku 5.5 por padrão (cerca de US$ 0,004 por uso, de 5 a 13 segundos); Claude Sonnet 5.5 ou o próprio modelo do chat nas configurações. As respostas, até 200 por chat, ficam na pasta de dados do plugin.
- **O que o Contexto envia:** só quando você pede o Contexto, o trecho selecionado e o histórico do chat em volta dele (suas mensagens, as respostas do agente e os relatórios dos agentes que ele criou, até cerca de 70.000 caracteres, mais algumas mensagens mais antigas que usam palavras do trecho) vão para o provedor do modelo escolhido nas configurações, pela configuração desse provedor no host. Por padrão é a Anthropic (Claude); com o próprio modelo do chat, é o provedor do chat. Os termos desse provedor valem para esses dados.
- **Arquivos:** a Biblioteca mostra a prévia de um arquivo só onde o próprio Paseo o abriria para este chat: o workspace dele, os worktrees do Paseo e as pastas de imagens coladas e anexos. Imagens fora dessas pastas aparecem pelo nome, sem prévia. As prévias de menções leem só arquivos do workspace do chat.
- **Prévias do GitHub:** usam o `gh` já autenticado no host ou, sem ele, a API pública do GitHub.
- **Comando do Claude:** ligar Sugestões de prompt aponta o comando do Claude do host para um pequeno lançador na pasta de dados do plugin; ele inicia o Claude Code com `--prompt-suggestions` e guarda a última sugestão de cada chat. Desligar, ou desativar ou remover o plugin, devolve o comando anterior. Se o plugin não estiver mais lá, o lançador roda o Claude Code como antes. Para desfazer à mão, remova `agents.providers.claude.command` do `config.json` do Paseo no host.

## Limites

- **Android:** sem Markdown no composer, Contexto, anotação em iframes e Rodar no terminal.
- **iPhone:** ainda não testado.
- **Rodar no terminal:** precisa do Paseo 0.16 ou posterior e de um host macOS ou Linux. Um `cd` dentro do bloco não passa para o shell que fica aberto.
- **Sugestões de prompt:** só Claude Code, em hosts macOS e Linux; o lançador vale para o host inteiro.
