# GestorFin

Gestor de despesas pessoais. Uso pessoal, um único utilizador (Tiago).
Interface em português europeu.

## Stack

- **Frontend**: HTML + CSS + JavaScript vanilla, módulos ES (`type="module"`). Sem build step, sem framework, sem bundler.
- **Bibliotecas** (todas via CDN, carregadas como `<script>` no `index.html`): Supabase JS SDK, `xlsx-js-style`, Chart.js.
  ⚠️ O CDN pode mudar caminhos sem aviso e a app parte em silêncio: em
  01/09/2026 o `xlsx-js-style/dist/xlsx-js-style.min.js` passou a devolver
  404 e a importação morria com `XLSX is not defined`. O caminho certo é
  `dist/xlsx.bundle.js` (o `bundle` traz o `cpexcel`, preciso para os
  acentos do extrato). Perante um erro de "não está definido", confirmar
  primeiro se o ficheiro do CDN ainda existe.
- **Backend**: Supabase (PostgreSQL + Auth + RLS + Edge Functions em Deno).
- **Hosting**: GitHub Pages, servido da raiz do repositório.
- **Banco**: ActivoBank (extrato `.xlsx`; integração open banking via Enable Banking em curso).

## Estrutura

```
index.html              # entrada principal
manifest.webmanifest    # PWA — torna a app instalável no Android
sw.js                   # service worker SEM cache (ver secção PWA)
icons/                  # ícones da PWA (192, 512 e maskable 512)
diagnostico.html        # página isolada de testes (não tocar ao mexer na app)
css/styles.css          # tokens de tema + estilos
js/
  config.js             # ⚠️ credenciais Supabase — NUNCA substituir sem confirmar
  auth.js               # cliente Supabase + magic link
  db.js                 # leituras/escritas
  state.js              # estado partilhado e cálculos derivados
  categories.js         # consultas sobre state.categories + DEFAULT_RULES
  import.js             # parser do extrato Activo Bank + categorize() e ordem das regras
  transactions.js       # tabela e edição inline
  dashboard.js          # painel: donut, lista por grupo, evolução anual
  export.js             # exportação Excel
  theme.js              # tema claro/escuro (auto-inicializável)
  ui.js                 # toasts, modais, spinners
  utils.js              # datas, formatação, hashes
  openbanking.js        # ligação ao banco, sincronização, secção "Banco ligado"
  contas.js             # listagem de contas e contas manuais
  categorias-page.js    # página de categorias (separadores Categorias | Regras)
  regras.js             # regras: criar, alterar, apagar, aplicar aos pendentes, avaliar
  regras-page.js        # área de regras na página de categorias
  icones.js             # botões só com ícone, partilhados pelas duas áreas
  resumo-grupo.js       # quadro de resumo de um grupo, na página de movimentos
  prendas.js            # página Prendas
  seletor-categoria.js  # folha de escolha de categoria, com pesquisa
  pwa.js                # regista o service worker
  app.js                # arranque e navegação
supabase/
  migrations/           # SQL aditivo, corrido à mão no SQL Editor
  functions/            # cópia de referência das Edge Functions
```

Não existe `schema.sql` completo no repositório — o esquema real vive no
Supabase. As migrações em `supabase/migrations/` são aditivas e idempotentes.

## Regras que não se quebram

1. **Nomes de colunas na base de dados em inglês.** Nunca em português. A interface é que traduz.
2. **O SDK do Supabase carrega como `<script>` estático no `index.html`.** Nunca carregar dinamicamente via `document.createElement("script")` — provoca race conditions em que o listener de auth nunca resolve.
3. **Nunca `display: flex` num `<td>`.** Parte o alinhamento da linha. Usar um `<div>` dentro da célula.
4. **Segredos nunca no frontend.** A chave privada do Enable Banking vive apenas nos secrets do Supabase e é usada só dentro de Edge Functions. A anon key do Supabase no `config.js` é pública por design — a segurança vem do RLS.
5. **`js/config.js` contém credenciais reais.** Não sobrepor ao entregar alterações.
6. **Ao alterar `css/styles.css`, incrementar o `?v=N` no link do `index.html`.** O GitHub Pages guarda CSS em cache de forma agressiva.
7. **Eliminar é sempre soft delete** (`deleted_at`), nunca `DELETE`.
8. **O mês de um movimento é determinado pela `value_date`**, não pela `movement_date`. Vale para dashboard, gráficos, exportação e filtros.
9. **As categorias são dados, não constantes.** Vivem em `fin_categories` e
   `fin_category_groups`; `js/categories.js` só as consulta a partir de
   `state.categories`. Nunca voltar a pôr listas de categorias no código.
10. **Movimentos e regras apontam para `category_id`, nunca para o nome.**
    É isso que permite renomear uma categoria sem tocar no histórico. A coluna
    `category_legacy` deixou de existir na migração 014 (22/10/2026).
11. **Nunca criar índices únicos sobre expressões** (`upper(x)`) se o código faz
    upsert por colunas. O `ON CONFLICT` não consegue associá-los e o upsert
    falha em silêncio. Normalizar no código e indexar a coluna simples.

## Convenções de código

- Comentários e strings da interface em **português europeu**.
- Nomes de variáveis e funções em inglês; nomes de domínio (categorias) em português.
- Depois de gravar no Supabase, atualizar o estado local em vez de refazer o fetch completo.
- Guardas defensivas antes de tocar no DOM (`if (!el) return;`) — a app troca de página sem recarregar.
- Toda a saída para o utilizador passa por `toast()` ou `confirmModal()`, nunca `alert()`.
- Erros: `console.error` com contexto + mensagem legível ao utilizador. Nunca engolir silenciosamente.
- **Terminações de linha: manter as de cada ficheiro.** Quase tudo é CRLF; o
  `seletor-categoria.js` e as migrações são LF. Reescrever um ficheiro noutra
  terminação faz o commit mostrá-lo inteiro como mudado e esconde a alteração
  verdadeira — comparar o diff com produção antes de publicar.

## Formato do extrato Activo Bank

Ficheiro `.xlsx` com 7 linhas de metadados; cabeçalho na linha 8:

```
Data Lanc. | Data Valor | Descrição | Valor | Saldo
```

Valores negativos são despesas. O parser deteta o cabeçalho dinamicamente
em vez de assumir posições fixas — manter esse comportamento.

## Contas

Desde 27/08/2026 os movimentos pertencem sempre a uma conta.

- A tabela e' `fin_bank_accounts`, com `kind` a distinguir `bank`
  (open banking) de `manual` (cartao refeicao, dinheiro, outra conta).
- **Divida de nomenclatura:** a tabela chama-se "bank_accounts" mas ja
  guarda contas que nao sao bancarias. Renomear obriga a republicar a
  mao as Edge Functions `eb-auth-callback` e `eb-sync`, que a referem
  pelo nome. Corrigir quando houver outro motivo para lhes tocar.
- `identification_hash` so existe nas contas de open banking — e' o
  que permite reassocia-las ao reautorizar. E' nulo nas manuais.
- **O filtro de conta esta sempre ativo e nao tem opcao "todas".**
  Juntar contas somaria saldos que devem ficar separados. Por isso um
  movimento sem `bank_account_id` nao aparece em lado nenhum: o
  `app.js` avisa no arranque se encontrar algum.
- `js/contas.js` trata da listagem e das contas manuais;
  `js/openbanking.js` trata so da conversa com o banco. O openbanking
  avisa por evento `contas-changed` em vez de importar o contas.js —
  um ciclo de imports entre os dois seria fragil.

## GitHub Pages: o build pode falhar em silencio

O repositorio tem `.nojekyll` desde 27/08/2026. Sem ele o Pages passa
o site pelo Jekyll, que este projeto nao usa, e um build falhado
**nao da erro visivel**: o site continua simplesmente a servir a
versao anterior.

Se uma alteracao nao aparecer depois de publicada, verificar o estado
do build antes de suspeitar de cache:

```
GET /repos/SotiInveste/gestor-financeiro/pages/builds
```

Nunca remover o `.nojekyll`.

## PWA (Android)

Instalável desde 10/09/2026. Só para Android — é o único telemóvel onde a
app vai ser usada.

**O `sw.js` não interceta pedidos, e isso é deliberado.** Não tem handler
de `fetch`: o browser vai sempre à rede pelo HTML, JS e CSS. Um service
worker com cache servia a versão guardada mesmo depois de uma publicação
nova — uma segunda camada de cache, mais teimosa que a do GitHub Pages que
já prendeu versões antigas neste projeto. E offline não serve para nada:
dados financeiros desactualizados não se usam, e há sempre rede.

**Não acrescentar cache ao service worker** sem reabrir esta decisão. Ele
existe para a app ser instalável e, na Fase 3, para receber notificações
push (consentimento do banco a expirar, lembrete de fim de mês).

- Caminhos **relativos** no manifesto (`start_url` e `scope` = `./`): a app
  vive em `/gestor-financeiro/`, não na raiz. Com `/` o ícone abria uma
  página em branco.
- `register("sw.js", { updateViaCache: "none" })` — o próprio `sw.js` é
  sempre pedido à rede, para uma versão nova entrar sem esperar pela cache.
- A cor da barra de estado (`theme-color`) segue o **tema escolhido**, não
  só o do sistema: é posta pelo script do `<head>` e actualizada no
  `applyTheme()` do `theme.js`.
- Ícone: monograma «GF» a imitar o logótipo, F no azul do tema escuro. O
  maskable tem as letras dentro do círculo interior de 80%, que é o único
  garantido de sobreviver à máscara do launcher.

**Feito:** Fase 2 — os Movimentos (v1.7) e as Prendas (17/11/2026) passam a
cartões abaixo dos 640 px. **Adiado por decisão do Tiago a 17/11/2026:** Fase 3
(notificações). Sincronizar no servidor sem abrir a app fica parado com ela:
só compensa junto com as notificações.

## Unicidade: a autoridade é a base de dados

Erro cometido tres vezes em 26/08/2026, sempre com o mesmo formato:
usar o estado local do cliente para garantir uma unicidade que so o
indice pode garantir.

1. `source_hash` escrito nas linhas da API — o hash nao distingue dois
   movimentos legitimos iguais no mesmo dia.
2. Filtro de `entry_reference` sobre `state.transactions` — que so tem
   os movimentos **nao apagados**, enquanto o indice conta tambem os
   apagados por soft delete.
3. Filtro de `source_hash` com o mesmo defeito.

**Regra:** para deduplicar a escrita, usar `upsert` com
`ignoreDuplicates` sobre um indice unico. Um filtro no cliente serve
para poupar trafego, nunca como garantia.

**Cuidado com indices parciais:** um indice com `WHERE` nao pode ser
alvo de `ON CONFLICT` — o Postgres nao o consegue inferir a partir das
colunas. Se for preciso fazer upsert, o indice tem de ser total. Os
nulos sao distintos entre si por omissao, portanto um indice total
sobre `(bank_account_id, entry_reference)` nao interfere com as linhas
de Excel, que tem ambos nulos. Ver a migracao 007.

## RLS — lição de 26/08/2026

A política `own rules` do `fin_rules` existia mas **sem expressão**: `qual` e
`with_check` ambos nulos em `pg_policies`. Uma política assim não concede nada.

Sintomas, os dois ao mesmo tempo:

- gravar → `new row violates row-level security policy`
- ler → **lista vazia**, sem erro nenhum

O segundo é o perigoso: uma tabela vazia parece um estado legítimo. A tabela
esteve vazia desde sempre e ninguém deu por isso — a categorização automática
andou meses só com as `DEFAULT_RULES`, e cada tentativa de guardar uma regra
falhava em silêncio porque o `catch` do `transactions.js` engolia o erro.

**Ao suspeitar de RLS, conferir com:**

```sql
select tablename, policyname, cmd, qual, with_check
from pg_policies where schemaname = 'public' and tablename like 'fin_%';
```

O que falta a uma política depende do comando — `INSERT` só tem `WITH CHECK`,
`SELECT` só tem `USING`, `FOR ALL` tem de ter os dois. Ver a auditoria no fim
de `supabase/migrations/006_rls_fin_rules.sql`.

**Regra que daqui decorre:** nunca escrever `catch {}` sem `console.error`.
Foi o que transformou um bug de uma linha em meses de comportamento errado.

## Categorização

Duas camadas, por esta ordem:

1. `fin_rules` — regras do utilizador (têm prioridade).
2. `DEFAULT_RULES` em `categories.js` — regras base.

É esta aprendizagem que reduz o trabalho mensal — não a remover.

**As regras só atuam nos movimentos que chegam do banco ou do Excel.** Os
lançados à mão (cartão refeição, dinheiro) são categorizados à mão e nunca
passam por elas. Qualquer análise de regras tem de os deixar de fora — com
eles, o Pingo Doce parecia em conflito quando a diferença era só o cartão
com que se pagou.

### Precedência: a mais específica ganha

`ordemDasRegras()` (no `import.js`) tenta as regras do utilizador da palavra
**mais comprida para a mais curta**; em empate fica a ordem que vinha. Era a
ordem alfabética da consulta, e com ela «IKEA» ganhava sempre a «IKEA
ALFRAGIDE IKEA FOO» — a regra do restaurante nunca chegava a decidir. Tudo o
que pergunta «que regra decide este movimento» usa esta função: o
`categorize()`, o seletor e a avaliação das regras.

### Criar uma regra

No próprio seletor de categoria, antes de tocar na categoria (ver o seletor
mais abaixo), ou na área de regras. As duas usam o `guardarRegra()` do
`js/regras.js`, e por isso fazem o mesmo:

- **A palavra proposta é a que distingue o comerciante** — `palavraChave()`
  no `categories.js`. Experimenta uma palavra, depois duas e três seguidas,
  e fica com a mais curta que não apanhe movimentos já arrumados em
  categorias diferentes. Descarta as palavras genéricas (`COMPRA`, `TRF`,
  `MB`, `WAY`, …). Dá «CONTINENTE» e não «CONTINENTE MODELO OEIRAS», e «MAE»
  numa transferência MB WAY em vez de «TRF MB WAY».
- **A proposta é sempre um pedaço literal da descrição.** As regras comparam
  com `includes()`. O `suggestKeyword()` antigo reconstruía as palavras sem a
  pontuação, e em «UBER \*TRIP HELP.UBER.COM» propunha «UBER TRIP HELP» —
  uma regra que **nunca batia certo**. É a causa provável da maior parte
  das 9 regras sem efeito (de 29) encontradas a 18/11/2026 — não verificado
  regra a regra.
- **Ao guardar, os pendentes que a regra apanha ficam logo arrumados**, num
  só pedido (`db.categorizeMany`). Antes a regra só valia para as
  sincronizações seguintes. Os já arrumados não são tocados.

### Nota da regra (migração 015)

Uma regra pode levar uma nota (`fin_rules.note`), escrita nos movimentos que
ela arruma: os que chegam do banco ou do Excel, os pendentes arrumados ao
criá-la e o movimento de onde foi criada. Ex.: SENTIMENTAL JOURNEY → Beleza,
nota «Primor» — a descrição do banco não diz que loja é.

- **Nunca escreve por cima de uma nota que já exista** — só preenche vazias.
- **`nota` undefined quer dizer «não mexer»**: o `upsertRule` só manda a
  coluna quando foi mexida. Assim, uma regra antiga fica com a nota que tinha
  e as regras sem nota gravam mesmo sem a migração corrida.
- Apagar a nota tira-a da regra mas não dos movimentos já anotados.
- ⚠️ O título de uma prenda vem da nota do movimento: uma regra com nota em
  compras do grupo Prendas põe o nome da loja como título da prenda.

### Área de regras (`js/regras-page.js`)

Separador **Regras** na página de categorias, desde 18/11/2026: todas as
regras, com pesquisa, criar, editar e apagar. Editar muda pelo **id**
(`db.updateRule`) — pelo upsert da palavra, mudar a palavra criava uma regra
nova e deixava a antiga.

Cada regra mostra um **estado**, calculado pelo `analisarRegras()` sobre os
movimentos não manuais, com o porquê escrito à vista (no telemóvel não há
rato para um `title`):

| Estado | Quando |
| --- | --- |
| Em conflito | em mais de 20% do que decide, a categoria final é outra |
| Tapada | apanha movimentos, mas outra regra decide antes |
| Sem efeito | nunca apanhou nenhum movimento |
| Redundante | sem ela ficava tudo igual, e não tem nota a acrescentar |
| Nova | criada há menos de 60 dias, ainda sem uso |
| Útil | decide, e de acordo com o que o Tiago escolhe |

«Sem efeito» e «redundante» dependem do que já entrou: uma despesa anual
(seguro, IRS) pode ainda não ter voltado a aparecer.

## Categorias

Migradas de constantes para tabelas em 26/08/2026 (migrações 002 a 004).

- `fin_category_groups` — 15 grupos, com `emoji` e `sort_order`.
- `fin_categories` — 59 categorias de raiz, com `kind`
  (`income`/`expense`/`saving`), `sort_order`, `archived_at` e `is_system`.
- **Espaços de códigos separados:** os 15 grupos semeados ocupam 11..25 e
  as 59 categorias semeadas 100..158. Tudo o que se cria na aplicação
  continua em `max(code) + 1` dentro do seu espaço — grupos a partir de 26,
  categorias a partir de 159.
- **`code`** — inteiro curto e estável, **nunca reutilizado**. É a chave que o
  bot do Telegram usa no `callback_data`, para criar ou reordenar categorias
  não deslocar mensagens já enviadas.
- **`is_system`** — só «Outros». Destino por omissão do importador; não pode
  ser apagada nem arquivada.
- **Arquivar, não apagar.** Arquivar tira dos seletores e mantém o histórico.
  Apagar só é oferecido quando nada aponta para a categoria.
- O seletor mostra sempre a categoria atual do movimento a ser editado, mesmo
  arquivada — senão desapareceria do próprio seletor.

**Fase 6 concluída a 22/10/2026** (migração 014): a `category_legacy` saiu
do `fin_transactions` e do `fin_rules`.

Porque saiu, e não por arrumação: depois de meses de uso o texto antigo
estava desactualizado **por desenho** — categorias renomeadas e, sobretudo,
dezenas de movimentos que entraram no destino por omissão («Outros») e foram
arrumados depois. A coluna tinha deixado de ser testemunha e passara a ser
uma armadilha para quem a lesse a pensar que dizia a verdade.

Antes do corte ficou provado que **0 movimentos e 0 regras** apontavam para
categorias inexistentes ou estavam sem `category_id`. Essa é a verificação
que interessa; comparar o texto antigo com o nome actual **não serve** — dá
divergências legítimas aos montes.

**Lição de 22/10/2026 — uma exportação não é um backup sem se contar as
linhas.** O CSV de salvaguarda da coluna saiu do SQL Editor do Supabase com
apenas as **100 primeiras linhas** (o botão exporta só o que está no ecrã),
cobrindo até 12/03 de dados que iam até Outubro. Só se deu por isso depois
do `drop`, e o resto não se recupera. Conferir sempre a contagem antes de
tratar uma exportação como cópia de segurança.

## Poupança e o saldo

Terceiro tipo, a par de receita e despesa, desde 29/08/2026. Cor dourada.

- **Uma entrega para a poupança é um valor negativo** — sai da conta, tal
  como uma despesa. Um valor positivo numa categoria de poupança é lido
  como um **levantamento** e reduz o total poupado. O formulário manual
  força o sinal; movimentos do banco e regras não.
- A poupança sai do saldo (`balance = income - expense - saving`): o
  dinheiro saiu mesmo da conta e o saldo tem de continuar a bater certo
  com o do banco. O que se separa é a natureza da saída.

**Lição de 03/09/2026 — o saldo do mês é a soma pura dos `amount`.**
Aquela fórmula simplifica algebricamente para `Σ amount`, seja qual for o
`kind`. Mudar um movimento de despesa para poupança move os KPIs mas
**não mexe no saldo**. Logo, um saldo errado nunca é um problema de
classificação: ou faltam/sobram linhas, ou há um sinal trocado. Verificar
isso primeiro poupa horas.

**Armadilha das regras.** As regras de categorização comparam só o texto
da descrição e **nunca olham para o sinal**. Uma palavra-chave que sirva
nos dois sentidos — `SORAIA` apanha tanto `TRF P/ Soraia` (saída) como
`TRF DE SORAIA` (entrada) — manda entradas para uma categoria de
poupança, onde passam a contar como levantamentos e inflacionam o saldo.

## Arquivo de movimentos

Interruptor "Ver arquivados" na lista, desde 02/09/2026, com acção de repor.

- Os arquivados **vivem em `state.archived`, fora de `state.transactions`**.
  O painel, os totais, a exportação e o saldo do cabeçalho leem
  `state.transactions`; um arquivado que aparecesse aí voltava a contar
  para o saldo.
- `currentMonthTransactions()` só os devolve com `{ incluirArquivados: true }`,
  e o único que pede isso é a tabela, para os desenhar. **Os totais do
  rodapé saem sempre dos activos**, ligado ou desligado o interruptor.
- São carregados à primeira vez que são pedidos (`db.fetchArchivedTransactions`)
  e ficam em memória até ao fim da sessão.
- Um movimento arquivado não se edita: a linha não leva `data-action`
  nenhum, só o botão de repor.

## Resumo por grupo

Quadro por baixo dos totais, na página de movimentos (`js/resumo-grupo.js`).

- **O grupo é identificado pelo `code`, nunca pelo nome nem pelo id.** O
  nome muda a qualquer momento na página de categorias e o id é um uuid
  diferente em cada base de dados. A constante é `GRUPO_CODE` no topo do
  módulo — hoje 27, o «Despesas Wheelt».
- **Soma todas as contas**, ao contrário dos totais logo acima, que
  respeitam o filtro. Por isso lista a conta de origem de cada movimento
  e o subtítulo diz «todas as contas» — sem isso seria uma armadilha.
- Usa `noPeriodo()` do `state.js`, que é o filtro de período sem o filtro
  de conta. Foi extraído do `currentMonthTransactions` por causa disto.
- Se o código não existir, esconde-se e escreve na consola a lista de
  grupos com os respectivos códigos.
- **Subtotais por categoria** ao fundo, antes do total, por ordem de peso
  (desde 22/10/2026). Vão todos juntos no fim e não intercalados na lista:
  intercalá-los obrigava a ordenar os movimentos por categoria e perdia-se
  a leitura por data, que é como se confere um extracto. Com uma categoria
  só não aparecem — seria a linha do total, escrita duas vezes.

### Visto «Pago» (migração 013)

Caixa na linha de total que marca o **mês inteiro** do grupo como pago. É
por período e não por movimento.

- Vive em `fin_group_paid`, uma linha por `(group_code, year, month)`. **A
  presença da linha é que significa pago** — desmarcar apaga-a, em vez de
  gravar um `false`. Não há estado intermédio e não ficam linhas mortas.
- **O mês é guardado 1..12, não o 0..11 do JavaScript**, para a tabela se
  ler em SQL sem armadilhas. A conversão está num único sítio
  (`chavePeriodo()` e `alternarPago()` no `resumo-grupo.js`) — mexer num
  sem o outro desalinha Janeiro com Fevereiro.
- **Não aparece no modo Anual.** Um único visto para doze meses entraria em
  contradição com os vistos mensais por marcar.
- Tem uma **coluna própria** à direita da do valor. Metido dentro da célula
  do valor, empurrava o total para a esquerda e desalinhava-o das linhas
  de cima.
- Enquanto o estado não chega do servidor a caixa aparece **desactivada**,
  e não em branco — em branco estaria a afirmar "por pagar" sem saber.
- Se a migração faltar, o quadro funciona na mesma, só sem o visto.

## Categorizar: o filtro e o seletor

### Filtro «Só por categorizar»

Interruptor na lista de movimentos, ao lado do «Ver arquivados».

- O critério é o **`is_confirmed`**, que fica a `false` exactamente quando
  nenhuma regra acertou (ver `categorize()`). É o mesmo sinal que já pinta o
  crachá a laranja: **o filtro mostra as linhas que a lista já destacava**,
  não inventa um critério novo.
- **Sobrepõe-se ao «Ver arquivados»** em vez de o excluir: são perguntas
  diferentes e podem valer as duas ao mesmo tempo.
- **Os totais do rodapé continuam a ser do mês inteiro**, ligado ou
  desligado. Se encolhessem com a lista, deixavam de servir para conferir.
- Não é guardado entre sessões: abrir a app com a lista filtrada sem dar por
  isso seria pior do que voltar a ligá-lo.

### Seletor de categoria (`js/seletor-categoria.js`)

Folha com pesquisa, em vez do `<select>` nativo — com 59 categorias em 15
grupos, a lista nativa obrigava a percorrer tudo com o polegar.

- **O valor está nas sugestões, não na pesquisa.** Até quatro, com o motivo
  à vista: `regra` (o que a app faria sozinha), `da última vez` (descrição
  parecida já categorizada) e `frequente`. Nos casos comuns é um toque.
  Uma sugestão sem explicação é um palpite; com explicação é um argumento.
- **As sugestões saem do mesmo `categorize()`** que o importador e a
  sincronização usam. Se a app sugerisse aqui uma coisa e arrumasse outra
  sozinha, deixava de haver uma resposta única para "em que categoria é que
  isto cai".
- **No telemóvel a pesquisa não recebe foco** — só com `(pointer: fine)`: o teclado
  subia logo e tapava as sugestões, que são o caminho mais curto.
- Pesquisa sem acentos; procurar pelo nome do grupo traz as categorias dele.
- Se a marcação faltar na página, cai no `<select>` de antes em vez de
  deixar de dar para categorizar.
- **Faixa «Criar regra para [palavra]»** no topo, fora do `#cat-sheet-corpo`
  (esse é refeito a cada letra da pesquisa). Marca-se antes de tocar na
  categoria e a escolha leva a regra. Substituiu o aviso de oito segundos com
  um modal que aparecia depois de categorizar.
  - Vem **marcada só** quando o movimento está por categorizar, a palavra se
    repete (noutros pendentes ou no histórico) e ainda não há regra para ela.
    Um comerciante novo não ganha regra sozinho.
  - Se já há uma regra tua que apanha o movimento, é **essa** que se propõe
    («Atualizar regra»), com a nota que tem — senão criava-se uma segunda
    regra para o mesmo comerciante.
  - Escrever na palavra ou na nota marca a caixa: pelo `input`, e não só pelo
    `focus`, que nem sempre dispara.
- Escolher a **mesma categoria** que um movimento por categorizar já tem
  confirma-o. Antes não fazia nada e ele ficava a laranja para sempre.

### Marca «Mês fechado»

Ao lado da contagem de movimentos, a verde, quando o período tem movimentos
**e** nenhum por validar. As duas condições contam: um mês vazio também não
tem nada por validar, e a marca seria uma mentira animadora. Segue o filtro
de conta, tal como a contagem ao lado. No modo anual diz «Ano fechado».

## Painel

Dois cartões, desde 22/10/2026: **«Despesas por grupo — Gráfico»** (o donut)
e **«Despesas por grupo»** (a lista). O donut das categorias desapareceu —
dizia o mesmo que a lista, em pior.

### A lista, três níveis

Grupo → categorias do grupo → movimentos da categoria, em `<details>`
encaixados, com um botão **Expandir tudo / Fechar tudo** no cabeçalho que
abre e fecha os três de uma vez (o rótulo diz o que vai fazer, não o estado
em que está).

- **Sem corte**: aparecem todos os grupos. A lista antiga parava nos 9
  maiores e o resto do mês ficava invisível.
- **As percentagens são sempre sobre a despesa do período**, nunca sobre o
  grupo. Assim uma categoria vale o mesmo número onde quer que apareça e
  podem comparar-se linhas de grupos diferentes. Uma casa decimal, aqui e
  no centro do donut: com zero casas, várias fatias pequenas apareciam
  todas como «2%».
- Os `<details>` fecham-se a cada repintura, de propósito: abre-se pela
  vista geral.
- A mesma função serve o painel mensal e o anual — o id do destino é
  argumento (`renderGruposComCategorias`, `ligarExpandirTudo`).

No **anual**, a lista aparece por baixo do gráfico de barras e os movimentos
de cada categoria vêm **por data, com o mês à cabeça** (nome, quantos
movimentos, quanto somou). No ano, por ordem de valor não se percebia quando
é que o dinheiro saiu. No mensal mantém-se a ordem por valor: ali o período
já é um mês e separá-lo por mês não dizia nada.

### O donut, e o que o Chart.js não documenta

Um anel só. Em repouso há **um arco por grupo**; ao apontar um grupo, só
esse se parte nas suas categorias, em tons da cor do grupo (a maior com a
cor pura, as seguintes a clarear). Os outros grupos esbatem-se para 32% de
opacidade, em vez de desaparecerem.

Tudo o que se segue foi **medido**, não lido na documentação:

- **O `spacing` não afasta os arcos.** Os ângulos ficam colados e o efeito é
  pintado no desenho, encolhido nas fatias pequenas para elas não
  desaparecerem — daí umas ficarem com mais espaço do que outras. O
  intervalo verdadeiro é um **contorno da cor do cartão** com
  `borderAlign: "inner"`: 2 px entre grupos e 1 px entre categorias do mesmo
  grupo, e o espaço entre duas vizinhas é o dobro disso. Mais do que 2 e as
  fatias pequenas somem-se: a este raio, um grupo com 1% do mês mede 10 px
  de arco.
- **O `spacing` também não é aplicável por fatia** — um array é passado
  inteiro a cada arco.
- **O `radius` tem de ser em pixéis, não em percentagem.** O controlador
  desconta o maior `offset` do espaço disponível, e o anel inteiro encolhia
  13 px ao destacar uma fatia. Com o raio fixo, mede o mesmo nos dois
  estados — e tem de ser recalculado à mão no `onResize`.
- **Não existe raio por fatia.** O crescimento do grupo apontado é feito no
  `beforeDatasetDraw` e desfeito no `afterDatasetDraw`, senão o controlador
  apaga-o na repintura seguinte.
- **O salto não é o `offset`.** O `offset` empurra cada fatia na direcção do
  meio *dela própria*: com o grupo aberto em categorias, a fatia grande ia
  para um lado e as pequenas para outro, e o grupo desfazia-se. O
  deslocamento é feito no mesmo plugin, com o **vector do meio do grupo**
  aplicado a todas as fatias dele.
- **O rato é lido pelo ângulo, e no sítio onde a fatia está desenhada.** O
  índice do arco muda quando um grupo se abre; o ângulo não. E o grupo
  apontado é medido a partir do centro para onde saltou — medido do centro
  do anel, dava o ângulo do sítio onde a fatia *estaria* se não tivesse
  saltado, e anunciava-se a categoria do lado.
- **O salto é pequeno (12 px) e o grupo cresce também para dentro, o mesmo
  que salta.** Com 26 px, a fatia fugia debaixo do cursor e ficava a
  mostrar-se um valor com o rato em cima de fundo. Para fora cresce 16,
  nunca menos do que o salto, porque nas pontas do grupo o deslocamento é
  quase todo de lado. Medição de controlo: em 1080 pontos sobre o anel,
  952 caem exactamente na fatia anunciada, 128 no intervalo entre duas
  (anuncia-se uma das vizinhas) e **nenhum numa fatia diferente**.

O centro do anel é **HTML sobreposto**, não pintado na tela: herda as cores
e a letra do tema e muda com o claro/escuro sem redesenhar nada. Tem
`pointer-events: none`, senão o próprio texto roubava o rato à fatia por
baixo. Mostra o total do mês em repouso, o grupo quando se aponta um, e a
categoria quando o grupo está aberto — nesse caso com o nome e o total do
grupo numa etiqueta por cima, porque aberto o grupo todos os pontos do anel
são categorias e o total dele deixaria de se poder ver.

## Período: mês ou ano

`state.month` vale 0..11 para os meses e depois dois sentinelas:

- **`ANUAL` (12)** — o ano inteiro. O painel anual mostra os KPIs do ano, a
  evolução mensal e, por baixo dela, a lista de despesas por grupo (ver
  «Painel»); o gráfico de evolução saiu dos painéis mensais, onde se
  repetia em todos os meses.
- **`PRENDAS` (13)** — abre a página Prendas.

O conjunto `ANO_INTEIRO` no `state.js` diz quais destes abrangem o ano, e é
o que o `noPeriodo()` consulta. As setas de navegação não entram em nenhum
dos dois — chega-se lá pelo seletor.

## Prendas

Página própria (`js/prendas.js`), aberta pelo valor **Prendas** no seletor de
período. Migrações **010** (tabelas), **011** (validação e imagem), **012**
(direcção e registos manuais) e **016** (várias pessoas por prenda).

Lê os movimentos do **grupo 29**, do ano inteiro e de todas as contas —
identificado pelo `code`, como o resumo por grupo, e pela mesma razão.

**No telemóvel, cartões** (desde 17/11/2026, abaixo dos 640 px). Só CSS, como
os dos movimentos: as linhas continuam `<tr>` e a edição em linha continua a
encontrá-las. A grelha tem quatro colunas, `56px 1fr 56px 1fr`, para o «De» e
o «Para» ficarem com metade exacta cada um. Um movimento dividido em várias
prendas: só o primeiro cartão traz a data; os seguintes encostam-se com um
traço tracejado. Os resumos por pessoa têm a classe `prendas-resumo` para não
herdarem os 560 px mínimos do resumo da Wheelt — têm duas colunas, e no
telemóvel o valor ficava fora do ecrã.

**O seletor de anos junta os das prendas manuais** (`anosDasPrendas()`), mas
só nesta vista. Saía só dos movimentos, e uma prenda de 2021 sem movimentos
nesse ano ficava gravada e inalcançável. Ao sair das Prendas, um ano sem
movimentos volta ao de onde se veio. Criar uma prenda noutro ano salta para
ele. E o campo da data ignora anos abaixo de 1900: ao escrever «2021» o
browser dispara `change` com 0002, 0020 e 0202 pelo caminho.

**`fetchTransactions()` lê em páginas de 1000.** O Supabase corta aí sem
avisar, e como vêm dos mais recentes para trás eram os anos antigos que
faltavam.

**Barra em baixo, no telemóvel** (`.prendas-barra`, abaixo dos 640 px): os
dois botões de criar, sempre à mão. Está no `index.html`, fora do
`#prendas-conteudo`, e aí os botões dos cabeçalhos escondem-se. **Ao criar ou
dividir, o ecrã vai para a prenda nova** (`mostrarAoPintar()` antes de
repintar), com um contorno verde que se apaga; se um filtro a escondesse, é
limpo.

### Dois eixos: origem e direcção

- **Origem** — a prenda vem de um movimento, ou é um registo manual
  (`transaction_id` nulo, com `gift_date` e `event_category_id` próprios).
- **Direcção** — `given` ou `received`.

**Um movimento é sempre uma prenda dada**: representa dinheiro que saiu. Só
os manuais escolhem a direcção — e é para isso que existem, já que uma
prenda recebida não tem movimento por trás. Três regras na base de dados
seguram isto: `fin_gifts_direction_chk`, `fin_gifts_origem_chk` (movimento
**ou** data própria) e `fin_gifts_mov_dada_chk` (um movimento nunca é
recebida).

**Quem deu e quem recebeu saem da mesma lista de pessoas** (`giver_ids` e
`recipient_ids`, com ids do `fin_gift_recipients`). A mesma pessoa dá e
recebe conforme a ocasião; duas listas partiam-lhe os totais ao meio.

**Várias pessoas de cada lado** (migração 016). Colunas `uuid[]` na própria
prenda e não uma tabela de ligação: grava-se num pedido só. Não há chave
estrangeira, o que é aceitável porque a app só arquiva pessoas, nunca as
apaga. O `giver_id` e o `recipient_id` antigos **continuam a ser escritos**,
com a primeira pessoa da lista (`camposPessoas()`), para se poder voltar à
versão anterior — não os escrever à parte. Ler sempre pelo `idsDe()`. Nos
resumos, o valor divide-se em **partes iguais** (`repartir()`), para a soma
das linhas bater certo com o total. Na linha é um botão que abre uma janela
com as pessoas para marcar; um `<select multiple>` é impraticável no telemóvel.

**Dívida de nomenclatura:** a tabela chama-se `gift_recipients` mas já
guarda também quem dá — mesmo caso do `fin_bank_accounts`.

A página tem **duas secções**, cada uma com o seu resumo: *Prendas dadas* →
*Por quem recebeu*, e *Prendas recebidas* → *Por quem deu*. **As recebidas
não entram no resumo de gastos** — não é dinheiro nosso.

**Lição de 07/09/2026 — os botões de criação têm de dizer a direcção.**
Eram dois «+ Registo manual» iguais, e a direcção só aparecia depois de
abrir a janela: criaram-se prendas recebidas como dadas sem ninguém dar por
isso. Passaram a «+ Prenda dada» e «+ Prenda recebida». Há também um botão
⇄ nas linhas manuais para trocar a direcção sem apagar e refazer.

### Comportamento das linhas

**Um movimento pode dar várias prendas.** Uma compra de 90 € pode ser três
prendas de 30 € para três pessoas, por isso o preço vive na prenda e a
relação é um-para-muitos. O aviso «falta X €» por movimento mostra o que
ainda não foi repartido.

- **Linhas virtuais.** Um movimento sem prendas gravadas aparece como linha
  já preenchida, mas **não existe na base de dados**. Só é gravada à
  primeira edição — abrir a página não deve escrever nada. Validar, anexar
  uma imagem ou dividir passa primeiro pelo `garantir()`, que a materializa.
- **O título vem da `note` do movimento**, não da `description`: a descrição
  do banco diz onde se comprou, a nota é onde está escrito o que a prenda é.
  Sem nota, o título fica vazio de propósito — vê-se o que falta preencher.
  Depois de gravada, o título é do utilizador e deixa de seguir a nota.
- **O «evento»** é o nome de uma categoria do grupo 29. Nas linhas de
  movimento é a categoria do movimento e não se edita aqui; nos manuais
  escolhe-se de um seletor com as mesmas categorias, para as duas origens
  serem comparáveis.
- **Resumo das dadas** com duas linhas cinzentas que são coisas
  diferentes: «Sem pessoa indicada» (prendas sem destinatário) e «Por
  atribuir» (dinheiro do movimento que ainda não virou prenda). Com as duas,
  o total bate certo com os movimentos do grupo no ano mais os manuais;
  sem a segunda dava menos e parecia um erro. O resumo das recebidas não
  tem «Por atribuir» — não há movimento para reconciliar.

### Filtros

Uma barra só — pesquisa no título, evento e pessoa — **partilhada pelas duas
tabelas**. A mesma pessoa aparece dos dois lados conforme a ocasião, e
escolhê-la mostra de uma vez o que lhe foi dado e o que ela deu.

- **A pessoa é procurada nos dois papéis**, e basta ser uma das várias.
- Não são caixas no cabeçalho das colunas: a tabela já precisa de 880 px e
  desliza na horizontal, por isso filtrar a coluna «Para» obrigava a
  arrastar a tabela só para chegar à caixa.
- **Os campos vivem no `index.html`, fora do `#prendas-conteudo`** — esse é
  reescrito a cada pintura, e um campo de texto lá dentro perdia o cursor a
  cada letra escrita.
- **Os resumos acompanham o filtro**, e os subtítulos dizem «filtrado» para
  o total não se confundir com o do ano.
- **Com filtro activo o «Por atribuir» desaparece**: esse número sai do que
  falta repartir de cada movimento, e com parte das prendas fora da vista
  seria uma conta sobre dados escondidos.

### Imagens: miniatura em base64, sem Supabase Storage

A imagem é reduzida a **320 px de lado maior** e comprimida para JPEG no
browser (`createImageBitmap` + canvas), e só a miniatura sobe — o ficheiro
original nunca chega ao servidor. Medido: uma foto de telemóvel de 4 MB fica
em **~26 KB**, numa passagem, em cerca de 180 ms. Há duas passagens de
recurso, a 0,5 e a 0,35 de qualidade, se passar dos 150 KB.

O `imageOrientation: "from-image"` é obrigatório — sem ele, fotos de
telemóvel aparecem deitadas.

**Porque não o Storage:** guardando-se apenas a miniatura, um bucket traria
políticas próprias, URLs assinados e mais uma superfície para falhar, a troco
de nada que aqui faça falta. Se um dia se quiser a imagem em tamanho real,
esta decisão inverte-se — 26 KB por linha é o que a torna aceitável.

A miniatura vive em `fin_gift_images`, com o `gift_id` como chave primária
(uma imagem por prenda, e substituir é um upsert). Tabela à parte para o
`fetchGifts()` não arrastar as imagens atrás.

**Vista ampliada.** Clicar na miniatura abre-a em grande, com a troca da
imagem lá dentro; sem imagem, o clique abre logo o seletor de ficheiro. A
vista está limitada a **480 px de propósito**: o que está guardado são só os
320 px da miniatura, e acima disso seria ampliar pixéis. Num telemóvel sai a
~0,98× do tamanho nativo.

**Se um dia forem precisas imagens grandes**, o caminho é guardar duas
versões — a miniatura como está para a tabela, e uma de ~1024 px numa coluna
à parte, lida só quando a vista abre. Aumentar simplesmente a miniatura não
serve: a página carrega todas as imagens de uma vez, e 50 prendas a 200 KB
seriam 10 MB por abertura.

## Exportação para Excel

Uma folha por mês (totais no topo, depois os movimentos) e uma folha Anual.
Conferida a 17/11/2026: as colunas e os valores são os mesmos de antes da
migração das categorias — a categoria sai do `catName(category_id)`.

**Lição de 17/11/2026 — um índice escrito à mão parte quando se acrescenta
uma linha.** Desde a v1.3, quando entrou a linha «Total Poupança», o
cabeçalho da tabela desceu uma linha e o `headerRowIdx` ficou no 6: o verde
das linhas validadas saía **uma linha acima** e no ficheiro pareciam
validados os movimentos errados. A folha Anual tinha o mesmo defeito no
ciclo dos formatos (`r <= 3`), e o Saldo perdeu o negrito e os euros. Os dois
números passaram a ser **procurados** (`aoa.indexOf(HEADERS)`,
`r < annual.length`).

Para testar, gerar o ficheiro de verdade em Node com o mesmo
`xlsx.bundle.js` do CDN e reler as células. O bundle tem de ser carregado
como no browser (`vm`, com `module`/`exports`/`require` escondidos), senão
pede o `cpexcel.js` em separado e falha.

## Deduplicação

- Movimentos importados de Excel: hash de `value_date | description | amount`,
  guardado em `source_hash` (tem índice único).
- Movimentos vindos da API: `entry_reference` do Enable Banking (imutável por conta).
  **O `source_hash` fica a `null` nestes.** O hash não distingue dois movimentos
  legítimos iguais no mesmo dia (dois cafés de 1,50 €) e gravá-lo viola o índice
  único. O hash continua a ser calculado no `openbanking.js`, mas só para filtrar
  contra o que já veio do Excel.
- `existingHashes()` no `state.js` calcula o hash em tempo real para as linhas
  sem `source_hash`, para que a importação de Excel reconheça os movimentos que
  vieram da API. A descrição das duas origens nem sempre coincide, por isso a
  proteção é boa mas não é infalível.
- **Limite conhecido (03/09/2026):** o `seenInFile` do `import.js` descarta
  linhas com o mesmo hash **dentro do mesmo ficheiro**. Dois movimentos
  legítimos e idênticos no mesmo dia ficam indistinguíveis e o segundo
  desaparece sem aviso. Acontece a sério: o extrato de janeiro de 2026 traz
  `TRANSFERENCIA - VENCIMENTO 1097,00` duas vezes a 05/01, e a coluna de
  saldo do banco confirma as duas. Arranjo, se vier a fazer falta: contar
  ocorrências em vez de bloquear — a n-ésima linha igual só é descartada se
  já existirem n iguais na base de dados.

## Integração open banking (a funcionar)

Ligada e operacional desde 24/08/2026. Quatro Edge Functions, todas
auto-contidas (o deploy é pelo Dashboard, que não faz bundling de imports
partilhados):

| Função | Papel |
| --- | --- |
| `eb-ping` | Teste de credenciais — assina o JWT e chama `GET /application` |
| `eb-auth-start` | `action: "list"` lista bancos; `action: "start"` devolve o URL de autorização |
| `eb-auth-callback` | Troca o `code` por sessão e grava as contas em `fin_bank_accounts` |
| `eb-sync` | Vai buscar movimentos, pagina e normaliza — proxy fino, não grava |

Secrets: `EB_APPLICATION_ID`, `EB_PRIVATE_KEY` (PKCS#8 — o Deno não aceita
PKCS#1), `EB_REDIRECT_URL` (`https://sotiinveste.github.io/gestor-financeiro/`,
igual ao carácter ao registado no painel da Enable Banking).

O frontend vive em `js/openbanking.js`. O mapeamento e a categorização ficam
lá, não nas funções, para as regras não existirem em dois sítios.

**Aprendido na prática:**

- O ActivoBank dá cerca de **6 meses** de histórico com `strategy=longest`
  dentro da janela da primeira hora — mais do que os 90 dias habituais.
  Para períodos anteriores, só o extrato Excel.
- Reautorizar repõe `last_synced_at` a `null`, o que faz a sincronização
  seguinte voltar a usar `strategy=longest`. É assim que se reabre a janela.
- O `Access-Control-Allow-Headers` das funções tem de incluir `apikey` e
  `x-client-info`, senão o SDK falha no preflight.
- O `?code=` do redirecionamento colide com o do magic link do Supabase.
  O `openbanking.js` só trata o retorno como sendo do banco quando o `state`
  corresponde ao guardado em `localStorage`.
- O nome do banco na Enable Banking é `Activo Bank`, com espaço.
- **O limite de recolhas manifesta-se como uma lista vazia, não como erro.**
  Esgotadas as ~4 recolhas do dia, `GET /accounts/{uid}/transactions` responde
  `200` com `{ transactions: [], continuation_key: null }` — para qualquer
  `date_from` e qualquer `strategy`, mesmo em períodos que sabemos ter
  movimentos. Não há `429`.

  Ao depurar, isto imita convincentemente "o banco não tem mais histórico" e
  "o parâmetro está errado". Antes de mexer em parâmetros, verificar quantas
  chamadas já foram feitas nesse dia — e esperar pelo dia seguinte. A `eb-sync`
  regista um `console.error` sempre que a lista vem vazia, com os parâmetros
  usados e se os cabeçalhos PSU seguiram.

- **Sem `PSU-IP-Address`, todas as chamadas gastam a quota de background.**
  O IP do cliente é lido de `x-forwarded-for`, `x-real-ip` ou `cf-connecting-ip`.
  Se nenhum existir, a `eb-sync` avisa no log com a lista de cabeçalhos
  recebidos — vale a pena confirmar isso antes de assumir outra causa.

- Fornecedor: **Enable Banking**, modo *Restricted Production* (contas próprias, gratuito).
  A alternativa óbvia — GoCardless Bank Account Data, ex-Nordigen — fechou a novos registos.
- Autenticação: JWT RS256 assinado com a chave privada da aplicação.
  Header `{typ, alg: RS256, kid: <application_id>}`;
  body `{iss: "enablebanking.com", aud: "api.enablebanking.com", iat, exp}`. TTL máximo 24h.
- Edge Functions fazem deploy pelo Dashboard do Supabase (o utilizador não usa CLI).
  O Dashboard não tem versionamento — manter sempre a cópia em `supabase/functions/`.

### Sincronizar ao abrir (desde 17/11/2026)

`sincronizarSeAntigo()` no `openbanking.js`, chamado ao arrancar (depois do
regresso da autorização, que já pede o histórico todo) e no
`visibilitychange` — no telemóvel a app instalada fica em memória e não volta
a arrancar. Sincroniza as contas com **mais de 12 horas** sem o fazer.

- Só com a app aberta — nunca em segundo plano.
- Fica de fora o que não é banco, o consentimento expirado, as contas **sem
  movimentos** (o ActivoBank devolve quatro contas e só uma tem uso: sincronizar
  as outras gastava recolhas do limite diário) e as nunca sincronizadas.
- Uma conta de cada vez, e nunca duas sincronizações ao mesmo tempo.
- **Em silêncio quando não chega nada de novo**; avisa quando chegam
  movimentos e quando falha.

O Tiago abre a app ~1 vez por semana, mas o objectivo é categorizar e validar
**todos os dias**, perto do movimento. O ✓ «tratado» é um passo próprio —
serve para conferir os recibos e deitá-los fora — e **não se funde** com
categorizar.

### Consultar movimentos: o intervalo é obrigatório

Aprendido em 31/08/2026, ao fim de uma caça longa a um `ASPSP_ERROR`.

**O ActivoBank recusa consultas de movimentos sem intervalo definido.**
`GET /accounts/{uid}/transactions` sem `date_from` nem `strategy` devolve
`400 ASPSP_ERROR / "Error interacting with ASPSP"`, com `detail: null`.
A mesma conta, com `date_from`, responde `200` normalmente.

**O `strategy=longest` só é aceite dentro da janela de cerca de uma hora
a seguir a autorizar.** Fora dela o banco recusa da mesma maneira. Por
isso a decisão de o usar **não pode depender do `last_synced_at`**: o
`eb-auth-callback` repõe esse campo a nulo ao reautorizar, e a partir daí
todas as sincronizações se apresentariam como primeira. Quem sabe que
estamos na janela é o `handleRedirect`, e é ele que pede o histórico
completo, passando `historicoCompleto: true`.

As sincronizações normais enviam sempre `date_from`, contado desde a
última sincronização com uma semana de margem — movimentos de fim de
semana só são lançados no dia útil seguinte. Os repetidos são
descartados pelo upsert.

**Ao depurar um `ASPSP_ERROR`:** significa só "o banco recusou". Antes de
suspeitar da autorização, verificar a **forma do pedido**. A sessão pode
estar `AUTHORIZED` e válida por meses e o erro ser um parâmetro em falta.
O `eb-sync` tem um modo de diagnóstico (`diagnostico: true` no corpo) que
sonda o estado da sessão, os saldos e os movimentos de todas as contas —
foi o que resolveu este caso, depois de três hipóteses erradas seguidas.

### A sessão tem várias contas

A autorização do ActivoBank devolve **quatro** contas. Só a `••••2894` é
a conta à ordem com os movimentos. Uma delas é uma linha de crédito
(saldo contabilístico 0, 5000 autorizados) que **não tem extrato** — pedir
movimentos aí devolve vazio ou erro.

O `fin_bank_accounts` tem uma linha por cada, todas com o `account_uid`
correto. Sincronizar a errada era fácil: a lista mostra um botão por
conta e a linha de crédito aparece em primeiro.

### Limitações a respeitar no desenho

- Histórico completo só está disponível cerca de 1 hora após a autorização;
  depois disso a maioria dos bancos limita a 90 dias. Primeira sincronização usa `strategy=longest`.
- Recolhas em background limitadas a ~4/dia. Com o utilizador presente, enviar cabeçalhos PSU.
- Consentimento expira (tipicamente 180 dias) e obriga a reautorizar.
- Ao reautorizar, os IDs de sessão e de conta mudam. Associar contas por `identification_hash`.
- Nunca usar `transaction_id` como referência única — usar `entry_reference`.

## Preferências de trabalho

- Alterações pequenas e focadas, uma de cada vez.
- Explicar de forma concisa o que mudou e porquê, depois de cada iteração.
- Testar antes de afirmar que algo funciona.
- Não introduzir dependências novas sem justificação clara.
