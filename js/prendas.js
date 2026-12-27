// ═══════════════════════════════════════════════════════════
// Página Prendas
//
// Dois eixos independentes:
//
//   · ORIGEM   — a prenda vem de um movimento do grupo 29, ou é um
//                registo manual
//   · DIRECÇÃO — dada ou recebida
//
// Um movimento é sempre uma prenda DADA: representa dinheiro que
// saiu. Só os registos manuais escolhem — e é para isso que existem,
// já que uma prenda recebida não tem movimento nenhum por trás.
//
// Quem deu e quem recebeu saem da MESMA lista de pessoas: a mesma
// pessoa dá e recebe conforme a ocasião. De cada lado pode haver
// várias: uma prenda dos avós é dos dois.
//
// Módulo isolado, com as suas tabelas (migrações 010 a 016). Se
// falhar, o resto da aplicação continua a andar.
// ═══════════════════════════════════════════════════════════

import * as db from "./db.js";
import { state, noPeriodo } from "./state.js";
import { fmt, esc, shortDate, today, yearOf } from "./utils.js";
import { toast, confirmModal } from "./ui.js";

/** Código do grupo cujas categorias contam como prendas. */
const GRUPO_CODE = 29;

// ─── Miniaturas ───

const LADO_MAX = 320;
const QUALIDADE = 0.72;
/** Acima disto volta a comprimir com menos qualidade. ~150 KB. */
const LIMITE_CHARS = 150_000;
/** O ficheiro de origem não é gravado, mas é lido para memória. */
const LIMITE_FICHEIRO = 25 * 1024 * 1024;

// Vivem aqui e não no state.js: nada fora desta página os usa.
let pessoas = [];
let prendas = [];
let imagens = new Map();   // gift_id → data URI
let carregado = false;
let erroCarregamento = null;
let aCarregar = null;

// ─── Filtros ───
//
// Uma barra só, partilhada pelas duas tabelas: a mesma pessoa aparece
// dos dois lados conforme a ocasião, e escolhê-la mostra de uma vez o
// que lhe deste e o que ela te deu.
//
// Vivem aqui e os campos vivem no index.html, fora do
// #prendas-conteudo: este é reescrito a cada pintura, e um campo de
// texto lá dentro perdia o cursor a cada letra escrita.
const filtros = { texto: "", evento: "", pessoa: "" };

const haFiltro = () => Boolean(filtros.texto.trim() || filtros.evento || filtros.pessoa);

/** Sem acentos e em minúsculas, para "mae" encontrar "Mãe". */
const simplificar = s => String(s || "")
  .normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

// ═══ Carregamento ═══

async function carregar() {
  try {
    const [pes, gifts, imgs] = await Promise.all([
      db.fetchGiftRecipients(),
      db.fetchGifts(),
      db.fetchGiftImages(),
    ]);
    pessoas = pes;
    prendas = gifts;
    imagens = new Map(imgs.map(i => [i.gift_id, i.data]));
    carregado = true;
    erroCarregamento = null;
  } catch (err) {
    console.error("Erro ao carregar as prendas:", err);
    erroCarregamento = /relation|does not exist|schema cache|column/i.test(err?.message || "")
      ? "Faltam tabelas ou colunas das prendas. Corre as migrações 010, 011 e 012 no SQL Editor do Supabase."
      : (err?.message || "Não foi possível carregar as prendas.");
  }
}

export function initPrendasPage() {
  const btn = document.getElementById("btn-nova-pessoa");
  if (btn) btn.onclick = () => criarPessoa();

  const btnGerir = document.getElementById("btn-gerir-pessoas");
  if (btnGerir) btnGerir.onclick = gerirPessoas;

  const busca = document.getElementById("prendas-busca");
  if (busca) busca.oninput = () => { filtros.texto = busca.value; renderPrendasPage(); };

  const ev = document.getElementById("prendas-evento");
  if (ev) ev.onchange = () => { filtros.evento = ev.value; renderPrendasPage(); };

  const pe = document.getElementById("prendas-pessoa");
  if (pe) pe.onchange = () => { filtros.pessoa = pe.value; renderPrendasPage(); };

  const limpar = document.getElementById("prendas-limpar");
  if (limpar) limpar.onclick = () => { limparFiltros(); renderPrendasPage(); };
}

/** Repõe os filtros e os campos. Não repinta. */
function limparFiltros() {
  filtros.texto = ""; filtros.evento = ""; filtros.pessoa = "";
  ["prendas-busca", "prendas-evento", "prendas-pessoa"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
}

// ═══ Ir para a prenda criada ═══

// Id da prenda a mostrar na próxima pintura.
let aMostrar = null;

/**
 * Marca uma prenda acabada de criar para o ecrã ir até ela.
 *
 * Só marca: quem cria repinta a seguir, e às vezes noutro ano. Um
 * filtro que a escondesse é limpo — ir para uma prenda que não está à
 * vista não levava a lado nenhum.
 */
function mostrarAoPintar(p) {
  aMostrar = p.id;
  const mov = p.transaction_id
    ? state.transactions.find(t => t.id === p.transaction_id) : null;
  if (haFiltro() && !passaFiltro(p, mov)) limparFiltros();
}

function irParaPrenda() {
  if (!aMostrar) return;
  const linha = document.querySelector(`#prendas-conteudo tr[data-gift="${aMostrar}"]`);
  aMostrar = null;
  if (!linha) return;
  // Directo, sem deslizar: numa lista comprida a animação demorava, e
  // um toque a meio parava-a antes de chegar.
  linha.scrollIntoView({ block: "center" });
  linha.classList.add("acabada-de-criar");
}

/**
 * Opções dos seletores de filtro.
 *
 * Só são reconstruídas quando as categorias ou as pessoas mudam —
 * refazê-las a cada pintura fechava o seletor aberto e perdia a
 * escolha a meio.
 */
let assinaturaFiltros = "";

function preencherFiltros(categorias) {
  const ev = document.getElementById("prendas-evento");
  const pe = document.getElementById("prendas-pessoa");
  if (!ev || !pe) return;

  const assinatura = categorias.map(c => c.id + c.name).join("|") +
    "::" + pessoas.map(p => p.id + p.name + (p.archived_at || "")).join("|");
  if (assinatura === assinaturaFiltros) return;
  assinaturaFiltros = assinatura;

  ev.innerHTML = `<option value="">Todos os eventos</option>` +
    categorias.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join("");

  pe.innerHTML = `<option value="">Todas as pessoas</option>` +
    pessoas.filter(p => !p.archived_at)
      .map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join("");

  // Uma escolha que já não exista cai para "todos", em vez de ficar
  // a filtrar por algo invisível.
  ev.value = filtros.evento;
  pe.value = filtros.pessoa;
  filtros.evento = ev.value;
  filtros.pessoa = pe.value;
}

/**
 * Uma prenda passa o filtro?
 *
 * O evento vem do movimento quando a prenda nasce de um, e da própria
 * prenda quando é manual — daí precisar do bloco e não só da linha.
 *
 * A pessoa é procurada nos dois papéis: quem deu OU quem recebeu.
 */
function passaFiltro(p, mov) {
  const q = simplificar(filtros.texto.trim());
  if (q && !simplificar(p.title).includes(q)) return false;

  if (filtros.evento) {
    const evento = mov ? mov.category_id : p.event_category_id;
    if (evento !== filtros.evento) return false;
  }

  if (filtros.pessoa &&
      !idsDe(p, "giver").includes(filtros.pessoa) &&
      !idsDe(p, "recipient").includes(filtros.pessoa)) return false;

  return true;
}

/** Aplica o filtro dentro de cada bloco e deixa cair os que ficam vazios. */
function filtrarBlocos(blocos) {
  if (!haFiltro()) return blocos;
  return blocos
    .map(b => ({ ...b, items: b.items.filter(p => passaFiltro(p, b.mov)) }))
    .filter(b => b.items.length);
}

// ═══ Render ═══

const anoDe = d => yearOf(d) === state.year;

/**
 * Anos com prendas manuais, para o seletor do topo.
 *
 * As que vêm de um movimento não contam aqui: o ano delas é o do
 * movimento, e esse o seletor já conhece.
 */
export function anosDasPrendas() {
  return [...new Set(prendas
    .filter(p => !p.transaction_id && p.gift_date)
    .map(p => yearOf(p.gift_date)))];
}

/**
 * Uma data já escrita até ao fim?
 *
 * Ao escrever 2021 num campo de data, o browser dá por boas as datas
 * do ano 0002, 0020 e 0202 pelo caminho.
 */
const dataCompleta = d => yearOf(d) >= 1900;

export async function renderPrendasPage() {
  const wrap = document.getElementById("prendas-conteudo");
  if (!wrap) return;

  if (!carregado && !erroCarregamento) {
    wrap.innerHTML = `<div class="card empty"><p>A carregar…</p></div>`;
    aCarregar = aCarregar || carregar();
    await aCarregar;
    aCarregar = null;
  }

  if (erroCarregamento) {
    wrap.innerHTML = `<div class="card empty"><p>${esc(erroCarregamento)}</p></div>`;
    return;
  }

  const grupo = state.categoryGroups.find(g => Number(g.code) === GRUPO_CODE);
  if (!grupo) {
    wrap.innerHTML =
      `<div class="card empty"><p>Não existe nenhum grupo com o código ${GRUPO_CODE}.</p></div>`;
    console.error(
      `Prendas: não existe grupo com o código ${GRUPO_CODE}. Grupos disponíveis:`,
      state.categoryGroups.map(g => `${g.code} — ${g.name}`),
    );
    return;
  }

  // As categorias do grupo são os "eventos" — servem tanto os
  // movimentos (pela categoria do movimento) como os manuais (por
  // escolha), para os dois lados serem comparáveis.
  const categorias = state.categories.filter(c => c.group_id === grupo.id);
  const eventos = new Map(categorias.map(c => [c.id, c.name]));

  // Ano inteiro, todas as contas. O filtro de conta não se aplica de
  // propósito — uma prenda é uma prenda, saia da conta que sair.
  const movimentos = state.transactions
    .filter(t => noPeriodo(t) && eventos.has(t.category_id))
    .sort((a, b) => String(a.value_date).localeCompare(String(b.value_date)));

  const porMovimento = new Map();
  prendas.forEach(p => {
    if (!p.transaction_id) return;
    if (!porMovimento.has(p.transaction_id)) porMovimento.set(p.transaction_id, []);
    porMovimento.get(p.transaction_id).push(p);
  });

  const manuais = dir => prendas
    .filter(p => !p.transaction_id && p.direction === dir && anoDe(p.gift_date))
    .sort((a, b) => String(a.gift_date).localeCompare(String(b.gift_date)));

  preencherFiltros(categorias);

  // As prendas chegam depois do arranque e mudam de data: o seletor de
  // anos, que vive no app.js, refaz-se a partir daqui.
  document.dispatchEvent(new CustomEvent("prendas-changed"));

  const dadas = filtrarBlocos(blocosDadas(movimentos, porMovimento, manuais("given")));
  const recebidas = filtrarBlocos(
    manuais("received").map(p => ({ data: p.gift_date, mov: null, items: [p] })));

  const filtrado = haFiltro();
  const limpar = document.getElementById("prendas-limpar");
  if (limpar) limpar.classList.toggle("hidden", !filtrado);

  const sufixo = filtrado ? " · filtrado" : "";

  // Com filtro não se mostra o "Por atribuir": esse número sai do que
  // falta repartir de cada movimento, e com parte das prendas de fora
  // da vista seria uma conta sobre dados escondidos.
  wrap.innerHTML =
    seccao({
      id: "dadas",
      titulo: "Prendas dadas",
      subtitulo: `movimentos e registos manuais · ${state.year}${sufixo}`,
      vazio: filtrado ? "Nenhuma prenda dada corresponde ao filtro."
                      : "Sem prendas dadas neste ano.",
      blocos: dadas, eventos, categorias,
    }) +
    resumoHTML("Por quem recebeu", dadas, "recipient", !filtrado) +
    seccao({
      id: "recebidas",
      titulo: "Prendas recebidas",
      subtitulo: `só registos manuais · ${state.year}${sufixo}`,
      vazio: filtrado ? "Nenhuma prenda recebida corresponde ao filtro."
                      : "Sem prendas recebidas neste ano.",
      blocos: recebidas, eventos, categorias,
    }) +
    (recebidas.length ? resumoHTML("Por quem deu", recebidas, "giver", false) : "");

  ligarEventos(categorias);
  irParaPrenda();
}

/**
 * Blocos das prendas dadas: um por movimento, mais um por registo
 * manual, ordenados pela data no meio uns dos outros.
 */
function blocosDadas(movimentos, porMovimento, manuaisDadas) {
  return [
    ...movimentos.map(t => ({ data: t.value_date, mov: t, items: linhasDe(t, porMovimento) })),
    ...manuaisDadas.map(p => ({ data: p.gift_date, mov: null, items: [p] })),
  ].sort((a, b) => String(a.data).localeCompare(String(b.data)));
}

/**
 * Linhas de um movimento.
 *
 * Sem prendas gravadas, mostra-se uma linha virtual já preenchida
 * com a NOTA do movimento e o valor. Só passa a existir na base de
 * dados quando for editada — abrir a página não deve escrever nada.
 *
 * O título vem da nota e não da descrição: a descrição do banco diz
 * onde se comprou («COMPRA 1211 FNAC»), a nota é onde fica escrito o
 * que é a prenda. Sem nota o título fica vazio, de propósito.
 */
function linhasDe(t, porMovimento) {
  const existentes = porMovimento.get(t.id) || [];
  if (existentes.length) return existentes;
  return [{
    virtual: true,
    id: `virtual-${t.id}`,
    transaction_id: t.id,
    direction: "given",
    title: t.note || "",
    price: Math.abs(Number(t.amount)),
    recipient_id: null,
    giver_id: null,
    is_validated: false,
  }];
}

function nomePessoa(id) {
  if (!id) return null;
  return pessoas.find(r => r.id === id)?.name || null;
}

// ═══ Várias pessoas por prenda ═══
//
// O papel é "giver" (quem deu) ou "recipient" (quem recebeu).

/**
 * As pessoas de uma prenda, num papel.
 *
 * Sem a migração 016 não há lista, e vale a coluna antiga, de uma
 * pessoa só.
 */
function idsDe(p, papel) {
  const lista = p[`${papel}_ids`];
  if (Array.isArray(lista)) return lista;
  const id = p[`${papel}_id`];
  return id ? [id] : [];
}

/**
 * O que se grava: a lista, e a primeira pessoa na coluna antiga.
 *
 * As duas sempre juntas. É o que deixa voltar à versão anterior da
 * app, ou correr a migração outra vez, sem perder nem ressuscitar
 * ninguém.
 */
const camposPessoas = (papel, ids) => ({
  [`${papel}_ids`]: ids,
  [`${papel}_id`]: ids[0] || null,
});

/** «Mãe, Pai», ou vazio. */
const nomesDe = ids => ids.map(nomePessoa).filter(Boolean).join(", ");

/**
 * Pessoas para marcar, em botões que se ligam e desligam.
 *
 * As arquivadas só aparecem se já lá estiverem: senão, abrir e
 * guardar tirava-as sem ninguém dar por isso.
 */
function escolhaPessoas(papel, ids = []) {
  const lista = pessoas.filter(r => !r.archived_at || ids.includes(r.id));
  if (!lista.length) return `<p class="pessoas-vazio">Ainda não há pessoas.</p>`;
  return `<div class="pessoas-escolha">${lista.map(r => `
    <label class="pessoa-chip">
      <input type="checkbox" data-field="${papel}:${r.id}"${ids.includes(r.id) ? " checked" : ""}>
      <span>${esc(r.name)}${r.archived_at ? " (arquivada)" : ""}</span>
    </label>`).join("")}</div>`;
}

/**
 * As marcadas, a partir do que o modal devolveu.
 *
 * Quem já lá estava mantém o lugar e os novos vão para o fim: a
 * primeira pessoa é a que fica na coluna antiga.
 */
function pessoasMarcadas(res, papel, antes = []) {
  const marcadas = pessoas.map(r => r.id).filter(id => res[`${papel}:${id}`]);
  return [
    ...antes.filter(id => marcadas.includes(id)),
    ...marcadas.filter(id => !antes.includes(id)),
  ];
}

/** Abre a escolha. Devolve os ids, ou null se for cancelada. */
async function pedirPessoas(papel, antes, titulo) {
  const res = await confirmModal({
    title: papel === "giver" ? "Quem deu" : "Quem recebeu",
    text: titulo ? `«${titulo}». Podes marcar mais do que uma pessoa.`
                 : "Podes marcar mais do que uma pessoa.",
    okLabel: "Guardar",
    extraHTML: escolhaPessoas(papel, antes) +
      `<label for="pessoa-nova">Acrescentar uma pessoa nova</label>
       <input type="text" id="pessoa-nova" data-field="nova" placeholder="Nome" autocomplete="off">`,
  });
  if (!res) return null;

  const ids = pessoasMarcadas(res, papel, antes);
  const nome = (res.nova || "").trim();
  if (!nome) return ids;

  // Escrever um nome que já existe é escolher essa pessoa.
  const existente = pessoas.find(r => simplificar(r.name) === simplificar(nome));
  const nova = existente || await inserirPessoa(nome);
  if (!nova) return null;
  return ids.includes(nova.id) ? ids : [...ids, nova.id];
}

function opcoesEvento(categorias, selecionado) {
  return `<option value="">— sem evento —</option>` +
    categorias.map(c =>
      `<option value="${c.id}"${c.id === selecionado ? " selected" : ""}>${esc(c.name)}</option>`
    ).join("");
}

function celulaImagem(p, fixa = false) {
  const src = imagens.get(p.id);

  // Validada: a imagem vê-se, mas não se troca nem se tira. Sem
  // imagem, a célula fica vazia em vez de oferecer o «+».
  if (fixa) {
    return src ? `
      <td class="prenda-img-cel">
        <button type="button" class="prenda-img fixa" data-accao="ver-imagem"
          title="Ver em grande">
          <img src="${src}" alt="" class="prenda-thumb">
        </button>
      </td>` : `<td class="prenda-img-cel"></td>`;
  }

  // Sem imagem, o clique abre logo o seletor de ficheiro: não há
  // nada para ver e uma janela pelo meio era um passo a mais.
  if (!src) {
    return `
      <td class="prenda-img-cel">
        <label class="prenda-img" title="Escolher uma imagem">
          <input type="file" accept="image/*" class="prenda-ficheiro" hidden>
          <span class="prenda-img-vazia">+</span>
        </label>
      </td>`;
  }

  // Com imagem, o clique mostra-a em grande. A troca passa para
  // dentro dessa janela — a miniatura de 48 px não dá para perceber
  // o que é a prenda, que é justamente para o que serve a imagem.
  return `
    <td class="prenda-img-cel">
      <button type="button" class="prenda-img" data-accao="ver-imagem"
        title="Ver em grande">
        <img src="${src}" alt="" class="prenda-thumb">
      </button>
      <button class="prenda-img-tirar" data-accao="tirar-imagem"
        title="Remover a imagem">✕</button>
    </td>`;
}

// ═══ Vista ampliada ═══

// Qual a prenda cuja imagem está aberta, para o botão de trocar
// saber sobre quem age.
let imagemAberta = null;

function fecharImagem() {
  const ov = document.getElementById("img-popup");
  if (ov) ov.classList.add("hidden");
  imagemAberta = null;
  document.removeEventListener("keydown", aoTeclaImagem);
}

function aoTeclaImagem(e) {
  if (e.key === "Escape") fecharImagem();
}

/**
 * Mostra a imagem da prenda em tamanho grande.
 *
 * O que está guardado é só a miniatura (320 px de lado maior, ver a
 * migração 011), por isso a vista é limitada a 480 px: acima disso
 * já era ampliar pixéis e o resultado ficava pastoso.
 */
function abrirImagem(giftId, titulo, { fixa = false } = {}) {
  const ov = document.getElementById("img-popup");
  const img = document.getElementById("img-popup-src");
  const nome = document.getElementById("img-popup-titulo");
  const ficheiro = document.getElementById("img-popup-ficheiro");
  const src = imagens.get(giftId);
  if (!ov || !img || !src) return;

  imagemAberta = giftId;
  img.src = src;
  img.alt = titulo || "Prenda";
  if (nome) nome.textContent = titulo || "";
  ficheiro?.closest("label")?.classList.toggle("hidden", fixa);
  ov.classList.remove("hidden");

  if (ficheiro) {
    ficheiro.value = "";
    ficheiro.onchange = async () => {
      const file = ficheiro.files?.[0];
      ficheiro.value = "";
      if (!file || !imagemAberta) return;
      const id = imagemAberta;
      await subirImagem(id, file);
      // O render refez a tabela; a janela continua aberta e passa a
      // mostrar a imagem nova.
      const nova = imagens.get(id);
      if (nova) { imagemAberta = id; img.src = nova; }
      else fecharImagem();
    };
  }

  ov.onclick = e => { if (e.target === ov) fecharImagem(); };
  const btn = document.getElementById("img-popup-fechar");
  if (btn) btn.onclick = fecharImagem;
  document.addEventListener("keydown", aoTeclaImagem);
}

/**
 * Uma secção completa: cabeçalho, botão de registo manual e tabela.
 *
 * As duas direcções partilham as mesmas colunas. Uma dada e uma
 * recebida distinguem-se pelo sentido do par «De → Para», não por
 * campos diferentes, e uma tabela por direcção evita ter de explicar
 * numa coluna extra o que já se lê na secção.
 */
function seccao({ id, titulo, subtitulo, vazio, blocos, eventos, categorias }) {
  const cabeca = `
    <div class="resumo-head prendas-head">
      <h3 class="card-title">${esc(titulo)}</h3>
      <span class="prendas-head-dir">
        <span class="muted">${esc(subtitulo)}</span>
        <button class="btn btn-outline btn-mini" data-accao="novo-manual"
          data-dir="${id === "recebidas" ? "received" : "given"}">${
            id === "recebidas" ? "+ Prenda recebida" : "+ Prenda dada"
          }</button>
      </span>
    </div>`;

  if (!blocos.length) {
    return `<div class="card">${cabeca}<p class="muted resumo-vazio">${esc(vazio)}</p></div>`;
  }

  // Nas dadas quem dá é sempre o Tiago: a coluna «De» estava sempre
  // vazia e só tirava espaço às outras. Nas recebidas é ela que conta.
  const comDe = id !== "dadas";

  const linhas = blocos.map(b => {
    const valor = b.mov ? Math.abs(Number(b.mov.amount)) : 0;
    const atribuido = b.items.reduce((s, p) => s + Number(p.price || 0), 0);
    const resta = b.mov ? Number((valor - atribuido).toFixed(2)) : 0;

    return b.items.map((p, i) => linhaHTML(p, {
      primeira: i === 0, mov: b.mov, resta, eventos, categorias, comDe,
    })).join("");
  }).join("");

  return `
    <div class="card table-card prendas-card prendas-${id}">
      <div class="prendas-card-head">${cabeca}</div>
      <div class="table-scroll">
        <table class="table prendas-table">
          <thead>
            <tr>
              <th>Data</th><th>Imagem</th><th>Título</th><th>Evento</th>
              ${comDe ? "<th>De</th>" : ""}<th>Para</th><th class="right">Valor</th><th></th>
            </tr>
          </thead>
          <tbody>${linhas}</tbody>
        </table>
      </div>
    </div>`;
}

function linhaHTML(p, { primeira, mov, resta, eventos, categorias, comDe = true }) {
  // Validada fica só de leitura: texto em vez de campos, que se lê
  // melhor do que uma fila de caixas azuis. Para mexer, tira-se a
  // validação primeiro — e o ✓ fica sempre à mão para isso.
  const fixa = !!p.is_validated && !p.virtual;

  const classes = [
    primeira ? "grupo-inicio" : "",
    p.virtual ? "virtual" : "",
    p.is_validated ? "validated" : "",
    fixa ? "fixa" : "",
    mov ? "" : "manual",
  ].filter(Boolean).join(" ");

  const texto = (valor, vazio = "—") =>
    valor ? esc(valor) : `<span class="muted">${vazio}</span>`;

  // Num movimento a data e o evento são dele e não se editam aqui —
  // mudam-se na página de movimentos. Num manual são da prenda.
  const celulaData = mov
    ? (primeira ? `<div>${shortDate(mov.value_date)}</div>` +
        (resta ? `<div class="prenda-resta">falta ${fmt(resta)}</div>` : "") : "")
    : fixa
      ? (p.gift_date ? shortDate(p.gift_date) : texto(null))
      : `<input type="date" class="inline prenda-data" value="${esc(p.gift_date || "")}">`;

  const celulaEvento = mov
    ? esc(eventos.get(mov.category_id) || "—")
    : fixa
      ? texto(eventos.get(p.event_category_id))
      : `<select class="inline prenda-evento-sel">${opcoesEvento(categorias, p.event_category_id)}</select>`;

  const celulaPessoa = (classe, papel, vazio) => {
    const nomes = nomesDe(idsDe(p, papel));
    return `
      <td class="${classe}">${fixa
        ? `<span class="prenda-fixo">${texto(nomes)}</span>`
        : `<button type="button" class="prenda-pessoas${nomes ? "" : " vazio"}"
            data-accao="pessoas" data-papel="${papel}"
            title="${papel === "giver" ? "Escolher quem deu" : "Escolher quem recebeu"}"
            >${nomes ? esc(nomes) : vazio}</button>`}</td>`;
  };

  return `
    <tr data-gift="${p.id}" data-tx="${mov ? mov.id : ""}" class="${classes}">
      <td class="cell-date">${celulaData}</td>
      ${celulaImagem(p, fixa)}
      <td class="prenda-c-titulo">${fixa
        ? `<span class="prenda-titulo-fixo">${texto(p.title, "sem título")}</span>`
        : `<input type="text" class="inline prenda-titulo" value="${esc(p.title)}"
            placeholder="Título da prenda">`}</td>
      <td class="prenda-evento">${celulaEvento}</td>
      ${comDe ? celulaPessoa("prenda-c-de", "giver", "— quem deu —") : ""}
      ${celulaPessoa("prenda-c-para", "recipient", "— quem recebeu —")}
      <td class="cell-amount">${fixa
        ? `<span class="prenda-preco-fixo">${fmt(Number(p.price || 0))}</span>`
        : `<input type="number" step="0.01" min="0" class="inline prenda-preco"
          value="${Number(p.price || 0).toFixed(2)}">`}
      </td>
      <td class="cell-actions">
        <div class="row-actions">
          <button class="btn-check${p.is_validated ? " on" : ""}" data-accao="validar"
            title="${p.is_validated ? "Marcar como não tratada" : "Marcar como tratada"}">✓</button>
          ${mov && !fixa ? `<button class="btn-split" data-accao="dividir"
                     title="Dividir em mais uma prenda">+</button>` : ""}
          ${mov || fixa ? "" : `<button class="btn-dir" data-accao="trocar-direccao"
                     title="${p.direction === "received"
                       ? "Passar para prendas dadas"
                       : "Passar para prendas recebidas"}">⇄</button>`}
          ${p.virtual || fixa ? "" :
            `<button class="btn-del" data-accao="apagar" title="Apagar prenda">✕</button>`}
        </div>
      </td>
    </tr>`;
}

/**
 * Um valor em partes iguais, ao cêntimo.
 *
 * Os cêntimos que sobram vão um a um para os primeiros: 10 € por três
 * dá 3,34 + 3,33 + 3,33, e a soma continua a ser 10 €.
 */
function repartir(valor, partes) {
  const cent = Math.round(valor * 100);
  const base = Math.floor(cent / partes);
  const resto = cent - base * partes;
  return Array.from({ length: partes }, (_, i) => (base + (i < resto ? 1 : 0)) / 100);
}

/**
 * Total por pessoa, no papel indicado.
 *
 * Uma prenda de várias pessoas divide-se por elas em partes iguais.
 * Contada por inteiro a cada uma, a soma das linhas passava do total.
 *
 * Nas dadas, duas linhas cinzentas separam o que ainda não está
 * arrumado, e são coisas diferentes: «Sem destinatário» (prendas sem
 * pessoa) e «Por atribuir» (dinheiro do movimento que ainda não virou
 * prenda). Com as duas o total bate certo com o dos movimentos.
 *
 * Nas recebidas não há «Por atribuir»: não há movimento para
 * reconciliar, o valor é o que se escreveu.
 */
function resumoHTML(titulo, blocos, papel, comPorAtribuir) {
  const totais = new Map();
  let atribuido = 0;
  let porAtribuir = 0;

  blocos.forEach(b => {
    let soma = 0;
    b.items.forEach(p => {
      const v = Number(p.price || 0);
      soma += v;
      atribuido += v;
      const ids = idsDe(p, papel);
      const chaves = ids.length ? ids : [""];
      const partes = repartir(v, chaves.length);
      chaves.forEach((chave, i) => {
        totais.set(chave, (totais.get(chave) || 0) + partes[i]);
      });
    });
    if (comPorAtribuir && b.mov) {
      porAtribuir += Math.max(0, Number((Math.abs(Number(b.mov.amount)) - soma).toFixed(2)));
    }
  });

  const linhas = [...totais.entries()]
    .map(([id, v]) => ({ nome: nomePessoa(id) || "Sem pessoa indicada", valor: v, cinzento: !id }))
    .sort((a, b) => b.valor - a.valor);

  if (porAtribuir > 0) linhas.push({ nome: "Por atribuir", valor: porAtribuir, cinzento: true });

  return `
    <div class="card resumo-grupo">
      <div class="resumo-head">
        <h3 class="card-title">${esc(titulo)}</h3>
        <span class="muted">${state.year}</span>
      </div>
      <div class="table-scroll">
        <table class="table resumo-table prendas-resumo">
          <tbody>
            ${linhas.map(l => `
              <tr>
                <td${l.cinzento ? ' class="muted"' : ""}>${esc(l.nome)}</td>
                <td class="cell-amount">${fmt(l.valor)}</td>
              </tr>`).join("")}
          </tbody>
          <tfoot>
            <tr>
              <td class="foot-label">Total<span class="muted"> · ${state.year}</span></td>
              <td class="foot-value">${fmt(atribuido + porAtribuir)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>`;
}

// ═══ Compressão da imagem ═══

/**
 * Reduz e comprime no browser, antes de subir.
 *
 * Só a miniatura é guardada: o ficheiro original nunca chega ao
 * servidor. O imageOrientation "from-image" respeita o EXIF; sem ele,
 * fotos de telemóvel aparecem deitadas.
 */
async function miniatura(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const escala = Math.min(1, LADO_MAX / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * escala));
  const h = Math.max(1, Math.round(bitmap.height * escala));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();

  let data = canvas.toDataURL("image/jpeg", QUALIDADE);
  if (data.length > LIMITE_CHARS) data = canvas.toDataURL("image/jpeg", 0.5);
  if (data.length > LIMITE_CHARS) data = canvas.toDataURL("image/jpeg", 0.35);
  return data;
}

async function subirImagem(giftId, file) {
  if (!file.type.startsWith("image/")) return toast("Escolhe um ficheiro de imagem.", "err");
  if (file.size > LIMITE_FICHEIRO) return toast("Imagem demasiado grande para processar.", "err");

  try {
    const data = await miniatura(file);
    await db.upsertGiftImage(giftId, data);
    imagens.set(giftId, data);
    await renderPrendasPage();
  } catch (err) {
    console.error("Erro ao gravar a imagem:", err);
    toast("Não foi possível gravar a imagem.", "err");
  }
}

// ═══ Edição ═══

function ligarEventos(categorias) {
  const wrap = document.getElementById("prendas-conteudo");

  // Os dos cabeçalhos e os da barra do telemóvel, que está fora do wrap.
  document.querySelectorAll('#page-prendas [data-accao="novo-manual"]').forEach(btn => {
    btn.onclick = () => criarManual(btn.dataset.dir, categorias);
  });

  wrap.querySelectorAll("tr[data-gift]").forEach(row => {
    const txId = row.dataset.tx || null;
    const giftId = row.dataset.gift;
    const virtual = row.classList.contains("virtual");

    const campo = sel => row.querySelector(sel);
    const titulo = campo(".prenda-titulo");
    const preco = campo(".prenda-preco");
    const dataEl = campo(".prenda-data");
    const eventoEl = campo(".prenda-evento-sel");
    const ficheiro = campo(".prenda-ficheiro");

    // Numa linha validada não há campos: só vai para a base de dados o
    // que está no ecrã. O que não está fica como estava, em vez de ser
    // gravado a nulo. As pessoas gravam-se à parte, na sua janela.
    const valores = () => {
      const v = {};
      if (titulo) v.title = titulo.value.trim();
      if (preco) v.price = Number(preco.value) || 0;
      // Só os manuais têm data e evento próprios; nos movimentos
      // vêm de lá e enviá-los aqui sobrescrevia-os com nulos.
      // Uma data a meio não vai: fica a que estava.
      if (dataEl && (!dataEl.value || dataCompleta(dataEl.value))) {
        v.gift_date = dataEl.value || null;
      }
      if (eventoEl) v.event_category_id = eventoEl.value || null;
      return v;
    };

    /** Devolve o id real da prenda, criando-a se ainda for virtual. */
    const garantir = async (extra = {}) => {
      if (!virtual) return giftId;
      const nova = await db.insertGift({
        transaction_id: txId, direction: "given", ...valores(), ...extra,
      });
      prendas.push(nova);
      return nova.id;
    };

    const gravar = async () => {
      try {
        if (virtual) await garantir();
        else {
          const act = await db.updateGift(giftId, valores());
          prendas = prendas.map(p => (p.id === giftId ? act : p));
        }
        await renderPrendasPage();
      } catch (err) {
        console.error("Erro ao gravar a prenda:", err);
        toast("Não foi possível gravar a prenda.", "err");
      }
    };

    if (titulo) titulo.onchange = gravar;
    if (preco) preco.onchange = gravar;
    if (dataEl) dataEl.onchange = async () => {
      const data = dataEl.value;
      if (data && !dataCompleta(data)) return;
      await gravar();
      // Mudou de ano e saiu da vista: dizer para onde foi.
      const gravada = prendas.find(p => p.id === giftId)?.gift_date;
      if (data && gravada === data && !anoDe(data)) {
        toast(`A prenda passou para ${yearOf(data)}.`, "ok");
      }
    };
    if (eventoEl) eventoEl.onchange = gravar;

    const escolherPessoas = async papel => {
      // Lida no momento, e não quando a linha foi pintada: uma linha
      // virtual pode ter sido gravada entretanto, ao sair do título.
      const actual = () => prendas.find(p =>
        virtual ? p.transaction_id === txId : p.id === giftId);

      const antes = idsDe(actual() || {}, papel);
      const ids = await pedirPessoas(papel, antes, titulo?.value.trim());
      if (!ids) return;

      try {
        const campos = camposPessoas(papel, ids);
        const existente = actual();
        if (existente) {
          const act = await db.updateGift(existente.id, campos);
          prendas = prendas.map(p => (p.id === act.id ? act : p));
        } else {
          await garantir(campos);
        }
      } catch (err) {
        console.error("Erro ao gravar as pessoas da prenda:", err);
        toast(/migração 016/.test(err?.message || "")
          ? err.message
          : "Não foi possível gravar as pessoas.", "err");
      }
      await renderPrendasPage();
    };

    if (ficheiro) {
      ficheiro.onchange = async () => {
        const file = ficheiro.files?.[0];
        ficheiro.value = "";
        if (!file) return;
        try {
          await subirImagem(await garantir(), file);
        } catch (err) {
          console.error("Erro ao anexar a imagem:", err);
          toast("Não foi possível anexar a imagem.", "err");
        }
      };
    }

    row.querySelectorAll("[data-accao]").forEach(btn => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          const accao = btn.dataset.accao;
          if (accao === "dividir") await dividir(txId, garantir, virtual);
          else if (accao === "apagar") await apagar(giftId);
          else if (accao === "validar") await validar(giftId, virtual, garantir, row);
          else if (accao === "tirar-imagem") await tirarImagem(giftId);
          else if (accao === "ver-imagem") {
            abrirImagem(giftId,
              titulo ? titulo.value : row.querySelector(".prenda-titulo-fixo")?.textContent,
              { fixa: row.classList.contains("fixa") });
          }
          else if (accao === "trocar-direccao") await trocarDireccao(giftId);
          else if (accao === "pessoas") await escolherPessoas(btn.dataset.papel);
        } finally {
          btn.disabled = false;
        }
      };
    });
  });
}

async function validar(giftId, virtual, garantir, row) {
  try {
    const actual = row.classList.contains("validated");
    if (virtual) await garantir({ is_validated: !actual });
    else {
      const act = await db.updateGift(giftId, { is_validated: !actual });
      prendas = prendas.map(p => (p.id === giftId ? act : p));
    }
    await renderPrendasPage();
  } catch (err) {
    console.error("Erro ao validar a prenda:", err);
    toast("Não foi possível gravar.", "err");
  }
}

/**
 * Passa um registo manual de dadas para recebidas, ou o contrário.
 *
 * Só existe nos manuais: um movimento é dinheiro que saiu e a base de
 * dados recusa-o como recebida (fin_gifts_mov_dada_chk). Existe
 * porque enganar-se na secção ao criar é fácil, e obrigar a apagar e
 * refazer perderia a imagem e o resto do que já estivesse preenchido.
 */
async function trocarDireccao(giftId) {
  const p = prendas.find(x => x.id === giftId);
  if (!p) return;
  const nova = p.direction === "received" ? "given" : "received";

  try {
    const act = await db.updateGift(giftId, { direction: nova });
    prendas = prendas.map(x => (x.id === giftId ? act : x));
    toast(nova === "received"
      ? "Passou para prendas recebidas."
      : "Passou para prendas dadas.", "ok");
    await renderPrendasPage();
  } catch (err) {
    console.error("Erro ao trocar a direcção:", err);
    toast("Não foi possível trocar a direcção.", "err");
  }
}

async function tirarImagem(giftId) {
  try {
    await db.deleteGiftImage(giftId);
    imagens.delete(giftId);
    if (imagemAberta === giftId) fecharImagem();
    await renderPrendasPage();
  } catch (err) {
    console.error("Erro ao remover a imagem:", err);
    toast("Não foi possível remover a imagem.", "err");
  }
}

/**
 * Acrescenta mais uma prenda ao mesmo movimento.
 *
 * A nova fica com o que sobra por atribuir, que é quase sempre o que
 * se quer: dividir 90 € em duas dá 90 e 0, e escreve-se por cima o
 * primeiro valor.
 */
async function dividir(txId, garantir, virtual) {
  try {
    if (virtual) await garantir();

    const t = state.transactions.find(x => x.id === txId);
    const jaAtribuido = prendas
      .filter(p => p.transaction_id === txId)
      .reduce((s, p) => s + Number(p.price || 0), 0);
    const resta = Math.max(0, Number((Math.abs(Number(t?.amount || 0)) - jaAtribuido).toFixed(2)));

    const nova = await db.insertGift({
      transaction_id: txId, direction: "given",
      title: "", price: resta, recipient_id: null, giver_id: null,
    });
    prendas.push(nova);
    mostrarAoPintar(nova);
    await renderPrendasPage();
  } catch (err) {
    console.error("Erro ao dividir a prenda:", err);
    toast("Não foi possível dividir.", "err");
  }
}

async function apagar(giftId) {
  try {
    await db.deleteGift(giftId);
    prendas = prendas.filter(p => p.id !== giftId);
    // A imagem vai atrás por cascade na base de dados; aqui é só
    // manter o mapa local a par.
    imagens.delete(giftId);
    await renderPrendasPage();
  } catch (err) {
    console.error("Erro ao apagar a prenda:", err);
    toast("Não foi possível apagar.", "err");
  }
}

// ═══ Registo manual ═══

/**
 * Cria uma prenda sem movimento por trás.
 *
 * A data abre no ano que está seleccionado no topo. Se for escolhida
 * uma de outro ano, a página salta para ele: ficar onde estava fazia a
 * prenda desaparecer do ecrã mal fosse gravada.
 */
async function criarManual(direccao, categorias) {
  const hoje = today();
  const dataInicial = String(hoje).slice(0, 4) === String(state.year)
    ? hoje
    : `${state.year}-12-25`;

  const res = await confirmModal({
    title: direccao === "received" ? "Nova prenda recebida" : "Nova prenda dada",
    text: "Registo manual, sem movimento bancário associado.",
    okLabel: "Criar",
    extraHTML: `
      <label>Data</label>
      <input type="date" data-field="data" value="${dataInicial}">
      <label>Título</label>
      <input type="text" data-field="titulo" placeholder="O que é a prenda">
      <label>Evento</label>
      <select data-field="evento">${opcoesEvento(categorias, null)}</select>
      <label>Quem deu</label>
      ${escolhaPessoas("giver")}
      <label>Quem recebeu</label>
      ${escolhaPessoas("recipient")}
      <label>Valor (€)</label>
      <input type="number" step="0.01" min="0" data-field="preco" value="0.00">`,
  });
  if (!res) return;

  if (!res.data || !dataCompleta(res.data)) return toast("Indica a data da prenda.", "err");

  try {
    const nova = await db.insertGift({
      transaction_id: null,
      direction: direccao,
      gift_date: res.data,
      title: (res.titulo || "").trim(),
      event_category_id: res.evento || null,
      ...camposPessoas("giver", pessoasMarcadas(res, "giver")),
      ...camposPessoas("recipient", pessoasMarcadas(res, "recipient")),
      price: Number(res.preco) || 0,
    });
    prendas.push(nova);
    mostrarAoPintar(nova);
    if (anoDe(nova.gift_date)) {
      toast("Prenda registada.", "ok");
      await renderPrendasPage();
    } else {
      state.year = yearOf(nova.gift_date);
      toast(`Prenda registada em ${state.year}.`, "ok");
      // Repinta tudo: a contagem e o saldo do topo também são do ano.
      document.dispatchEvent(new CustomEvent("period-changed"));
    }
  } catch (err) {
    console.error("Erro ao criar a prenda manual:", err);
    toast(/migração 016/.test(err?.message || "")
      ? err.message
      : "Não foi possível criar a prenda.", "err");
  }
}

// ═══ Pessoas ═══

/** Devolve a pessoa criada, ou null se a criação for cancelada. */
async function criarPessoa() {
  const res = await confirmModal({
    title: "Nova pessoa",
    text: "Serve tanto para quem dá como para quem recebe.",
    okLabel: "Criar",
    extraHTML: `<label>Nome</label><input type="text" data-field="nome">`,
  });
  if (!res || !res.nome?.trim()) return null;
  return inserirPessoa(res.nome.trim());
}

/** Devolve a pessoa criada, ou null se falhar (já com o aviso dado). */
async function inserirPessoa(nome) {
  try {
    const nova = await db.insertGiftRecipient(nome);
    pessoas.push(nova);
    toast("Pessoa criada.", "ok");
    return nova;
  } catch (err) {
    console.error("Erro ao criar a pessoa:", err);
    toast(/duplicate|unique/i.test(err?.message || "")
      ? "Já existe uma pessoa com esse nome."
      : "Não foi possível criar a pessoa.", "err");
    return null;
  }
}

/** Renomear ou arquivar, uma de cada vez — a lista costuma ser curta. */
async function gerirPessoas() {
  if (!pessoas.length) {
    toast("Ainda não há pessoas. Cria a primeira.", "");
    return;
  }

  const res = await confirmModal({
    title: "Gerir pessoas",
    text: "Escolhe quem queres alterar.",
    okLabel: "Continuar",
    extraHTML:
      `<label>Pessoa</label>
       <select data-field="id">${
         pessoas.map(r =>
           `<option value="${r.id}">${esc(r.name)}${r.archived_at ? " (arquivada)" : ""}</option>`
         ).join("")
       }</select>`,
  });
  if (!res || !res.id) return;

  const r = pessoas.find(x => x.id === res.id);
  if (!r) return;

  const edicao = await confirmModal({
    title: `«${r.name}»`,
    text: r.archived_at
      ? "Está arquivada. Podes mudar o nome ou reativá-la."
      : "Muda o nome, ou arquiva para a tirar dos seletores sem perder o histórico.",
    okLabel: "Guardar",
    extraHTML:
      `<label>Nome</label>
       <input type="text" data-field="nome" value="${esc(r.name)}">
       <label>Estado</label>
       <select data-field="estado">
         <option value="activo"${r.archived_at ? "" : " selected"}>Activa</option>
         <option value="arquivado"${r.archived_at ? " selected" : ""}>Arquivada</option>
       </select>`,
  });
  if (!edicao || !edicao.nome?.trim()) return;

  try {
    const act = await db.updateGiftRecipient(r.id, {
      name: edicao.nome.trim(),
      archived_at: edicao.estado === "arquivado"
        ? (r.archived_at || new Date().toISOString())
        : null,
    });
    pessoas = pessoas.map(x => (x.id === act.id ? act : x));
    toast("Pessoa actualizada.", "ok");
    await renderPrendasPage();
  } catch (err) {
    console.error("Erro ao actualizar a pessoa:", err);
    toast(/duplicate|unique/i.test(err?.message || "")
      ? "Já existe uma pessoa com esse nome."
      : "Não foi possível actualizar.", "err");
  }
}
