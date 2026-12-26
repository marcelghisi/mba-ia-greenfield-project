# Etapas: preparação, revisão e pontos humanos

Leia só a seção da etapa atual.

- [0. Setup](#0-setup)
- [1. Research](#1-research)
- [2. Contexto](#2-contexto)
- [3 e 4. Validação e resolução](#3-e-4-validação-e-resolução)
- [5. Plano](#5-plano)
- [6. Specs de teste](#6-specs-de-teste)
- [7. Implementação](#7-implementação)
- [8. Fechamento](#8-fechamento)

## 0. Setup

1. **Branches.** A `dev` do repositório base está muito atrás da `main`: não tem a Fase 02 completa nem o workflow atual. Antes de criar a feature, a `dev` local precisa conter a `main` (`git fetch . main:dev`). O trabalho fica em `feature/phase-03-videos`, criada a partir da `dev`.
2. **Fork público.** O enunciado exige. Pergunte antes, porque publica na conta do usuário: `gh repo fork devfullcycle/mba-ia-greenfield-project --clone=false`. Depois adicione o fork como `origin` e mantenha o repositório do professor como `upstream`. Pode ficar para depois; não bloqueia o research.
3. **Infra.** Em `nestjs-project/`: crie `.env` a partir de `.env.example` se faltar, `docker compose up -d`, `docker compose exec nestjs-api npm install`, `docker compose exec nestjs-api npm run migration:run`. Se o Docker estiver parado, peça ao usuário para abri-lo.
4. **Linha de base.** Rode testes, e2e, tsc e lint (comandos na seção 8) antes de mudar qualquer coisa. Para o lint, use `npx eslint "{src,test}/**/*.ts"`, porque `npm run lint` altera arquivos. O repositório base **não** começa verde. Medido em 2026-12-24, no commit `8459b2f`:
   - **Lint:** 150 erros em 11 arquivos das Fases 01 e 02, quase todos `no-unsafe-*` e `unbound-method`, sem correção automática.
   - **Teste:** `src/database/migrations.integration-spec.ts` falha se as migrations já foram aplicadas. Ele apaga as tabelas, mas não o tipo `verification_tokens_type_enum`. Passar em banco vazio não resolve.
   - `tsc` passa. O e2e não foi medido.

   A Definition of Done vale para a suíte e o lint inteiros, então isso precisa ser resolvido. Confirme os números e **pergunte ao usuário** como tratar. Recomende uma branch `bugfix/*` separada, a partir da `dev` e antes da feature, porque o `CLAUDE.md` proíbe misturar escopos. Não desligue regras de lint nem enfraqueça testes sem o aval dele.
5. **context7.** Veja a tabela de MCPs no `SKILL.md`.

Subir a infra não inclui o servidor NestJS: o `CLAUDE.md` do backend pede para só iniciá-lo quando o usuário pedir.

## 1. Research

Entregue este comando, ajustando se o usuário já expressou preferências:

```
/research fase 03 — Upload e Processamento de Vídeos. Escopo só backend (nestjs-project); frontend fora do escopo desta fase. Um único documento, sem slices, salvo em docs/decisions/technical-decisions-phase-03-videos.md. Object storage já está definido: S3-compatível, com MinIO local; decidir apenas como usá-lo. Decisões em aberto: (1) tecnologia de fila; (2) estratégia de upload de até 10GB sem passar o arquivo pela API, com retomada em caso de falha; (3) organização de buckets e chaves; (4) como o worker roda e como extrai metadados e gera thumbnail com FFmpeg/ffprobe; (5) URL única por vídeo; (6) streaming e download; (7) ciclo de status e o que acontece em falha de processamento, incluindo retry e idempotência.
```

O nome do arquivo é exigido pelo enunciado, embora a skill `research` sugira nomes sem número de fase. Por isso ele vai explícito no comando.

**Revisão**
- As sete decisões aparecem, cada uma com 2 a 4 opções reais, trade-offs, recomendação e o campo `Capability:`.
- Frontmatter: `scope_type: phase` e `related_phases: [3]`.
- O storage não foi reaberto como escolha.
- Nenhuma opção de upload recomendada passa o arquivo pela API.
- As opções consideram o que já existe: PostgreSQL 17 no Compose, nenhum Redis. Uma fila nova pode exigir um serviço novo, e isso é parte do trade-off.

**Perguntas técnicas que costumam ficar de fora**
- Um único PUT no S3 aceita até 5GB, então 10GB exige multipart. São no máximo 10.000 partes; o tamanho da parte precisa caber nisso.
- URL pré-assinada inclui o host na assinatura. O serviço se chama `minio` dentro do Compose, mas o cliente fora dele não resolve esse nome. Como gerar a URL com o endpoint certo?
- Quem avisa que o upload terminou: o cliente chamando a API ou um evento do storage? E uploads abandonados?
- Gravar no banco e publicar na fila não é atômico. O que acontece se a publicação falhar?
- Mensagem entregue duas vezes: o processamento é idempotente?
- Qual imagem do MinIO usar? Em 2026-12-24, `minio/minio` não estava acessível no Docker Hub nem no Quay; `cgr.dev/chainguard/minio` funcionou em arm64. Verifique de novo e fixe a versão ou o digest.
- Quem pode assistir e baixar um vídeo que ainda não está pronto?

**Ponto humano: o principal do desafio.** Percorra as decisões uma a uma com o usuário (até quatro por `AskUserQuestion`), começando pela fila. Comece pelas que condicionam as outras. O usuário preenche `**Decision:**` no documento ou responde no `/plan-resolve`. Se ele pedir que você anote, registre exatamente o que ele escolheu e a justificativa.

## 2. Contexto

Comando: `/plan-context 3`.

**Durante:** se perguntar sobre escopo de UI ou inventário de telas, a resposta é que o frontend está fora desta fase (opção de adiar). Não rode `/screen-inventory`.

**Revisão**
- A pasta é exatamente `docs/phases/phase-03-videos/`. Como o documento de decisões já traz `phase-03` no nome, o caminho pode sair duplicado (`phase-03-phase-03-videos`). Se sair, proponha renomear antes de seguir.
- As nove capacidades da Fase 03 em `docs/project-plan.md` estão cobertas.
- Convenções e decisões herdadas da Fase 02 aparecem (guard global, filtro de exceções, migrations).

## 3 e 4. Validação e resolução

Comandos: `/plan-validate 3` e, se houver pendência, `/plan-resolve 3`, seguido de `/plan-validate 3` de novo.

| Pendência | O que fazer |
|---|---|
| `OQ` (decisão pendente), `AMB`, `IC`, `ICC`, `DG` | `/plan-resolve 3`; ele pergunta ao usuário |
| `MD` (decisão que não existe) | em modo fase o `/plan-resolve` aborta. Volte ao `/research` para acrescentar a decisão ao mesmo documento, depois `/plan-context 3` e `/plan-validate 3` |
| `CC` (capacidade não bate com o plano) | corrija o texto para ficar idêntico ao do `project-plan.md` |

**Ponto humano.** Antes do `/plan-resolve`, explique cada pendência em linguagem simples e diga o que recomenda, para o usuário não responder no escuro. Não edite `status:` para `clean` à mão: o veredito tem de vir da validação.

**Artefato desatualizado.** O pipeline compara datas de modificação. Trocar de branch ou editar um documento de origem pode disparar "stale" sem mudança real. O remédio é rodar de novo a etapa indicada, não editar as datas.

**Revisão do `library-refs.md`:** contém todas as bibliotecas novas decididas (fila, cliente S3, FFmpeg se houver), com versão compatível com NestJS 11 e documentação vinda do context7.

## 5. Plano

Comando: `/plan-build 3`. Ele para no meio, depois das Technical Specifications, e pergunta se continua. **Oriente o usuário a escolher "Stop here"** e chamar esta skill: é o melhor momento para revisar os contratos, antes que as SIs sejam escritas sobre eles. Depois, `/plan-build 3` retoma de onde parou.

**Revisão das Technical Specifications**
- **Data Model:** dono (canal), título, status, chave do vídeo, chave do thumbnail, duração, metadados e identificador público com índice único. Tamanho do arquivo em `bigint` (10GB não cabe em `integer`). `Channel` já existe; não é recriado.
- **API Contracts:** iniciar, concluir e abortar upload, consultar, assistir e baixar. Seguem `.claude/rules/nestjs-controllers.md`.
- **Authorization Matrix:** só o dono do canal envia; o acesso anônimo a vídeo está explícito.
- **Error Catalog:** segue o filtro de exceções da Fase 02.
- **Events/Messages:** nome, payload, produtor, consumidor, retry e destino das falhas. Obrigatório por causa da fila.

**Revisão das SIs**
- Numeradas `SI-03.x`, cada uma pequena, com ações, testes, dependências e critérios de aceite.
- Infra (Compose, configuração) vem antes do que depende dela.
- Fila, storage e worker têm testes de integração com serviços reais.
- Há uma SI para atualizar os `CLAUDE.md`, ou isso fica anotado para o fechamento.
- Dependency Map sem ciclos e coerente com as dependências das SIs.
- Cada item de `criterios.md` tem ao menos uma SI que o entrega. Monte essa tabela para o usuário.

**Ponto humano:** o usuário aprova o plano antes da implementação. Depois disso, o plano é contrato.

## 6. Specs de teste

O script diz se é necessário. Fases só de backend muitas vezes não têm `**Test Specs:**`, e então a etapa é pulada legitimamente. Se houver marcadores `_pending_`, rode `/plan-test-specs 3`, senão o `/implement` aborta.

## 7. Implementação

Comando: `/implement 3`. Não sugira o modo contínuo: a pausa entre SIs é a revisão humana.

**Antes**
- Branch `feature/*` e árvore limpa fora de `nestjs-project/`. O `/implement` para se houver alterações pendentes em outros lugares, então sugira commitar os artefatos de planejamento antes.
- Containers no ar e context7 conectado.
- macOS: a skill usa `stat -c`, do Linux. Se der `illegal option`, o equivalente é `stat -f %m`.

**Entre SIs**
- Confira no `progress.md`: status, resultado real dos testes e observações.
- Leia o diff da SI: respeita `.claude/rules/`? Algum teste foi enfraquecido ou simulou o que dava para rodar de verdade?
- Host de serviço é o nome no Compose, nunca `localhost`.
- A tabela de vídeos referencia `channels`: limpezas dos testes existentes e a lista de tabelas de `migrations.integration-spec.ts` precisam acompanhar.
- Sugira um commit curto por SI e pergunte antes de fazê-lo.

**Se travar:** o `/implement` para após três tentativas. Investigue a causa antes de repetir. Se o plano estiver errado, a correção vai no plano, com o aval do usuário, não só no código. Se surgir uma decisão nova, `/decide`.

**Pontos que merecem um teste de verdade**
- Upload multipart de ponta a ponta contra o MinIO, com arquivo pequeno em várias partes.
- Um vídeo real curto, gerado com FFmpeg, passando por fila, worker, metadados e thumbnail.
- Arquivo inválido termina em estado de erro, sem travar a fila.
- Requisição com `Range` devolve `206` e o trecho certo.

## 8. Fechamento

Conduza você mesmo e mostre as saídas.

1. **Definition of Done**, em `nestjs-project/`:

   ```bash
   docker compose exec nestjs-api npm test -- --runInBand
   docker compose exec nestjs-api npm run test:e2e
   docker compose exec nestjs-api npx tsc --noEmit
   docker compose exec nestjs-api npm run lint
   ```

   O lint usa `--fix`: confira `git diff` depois.

2. **Subida do zero.** Prove que storage, fila e worker sobem só com `docker compose up -d`. Use `docker compose down` sem `-v`; apagar volumes exige perguntar.

3. **Documentação.** Atualize `CLAUDE.md` da raiz e `nestjs-project/CLAUDE.md`: módulo, endpoints, fila, worker, storage, variáveis e comandos. O da raiz ainda diz que a fila é "TBD" e que o `next-frontend/` não foi inicializado; corrija. Confira que cada arquivo, comando e rota citados existem, porque divergência reprova. Atualize também `README.md`, `.env.example` e `openapi.json` se mudaram.

4. **Critérios.** Percorra `criterios.md` item a item e entregue uma tabela: critério, evidência, situação. Sem evidência, marque "não verificado".

5. **Entrega.** Com o aval do usuário: commit, push da `dev` e da feature para o fork e PR da feature para a `dev` **do fork**. O `gh pr create` pode apontar para o repositório do professor por padrão; passe `--repo <usuario>/mba-ia-greenfield-project --base dev`. Pergunte se ele quer também levar a `dev` para a `main` do fork por merge.
