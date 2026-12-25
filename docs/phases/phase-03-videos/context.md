---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-24T22:28:13+01:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-26T00:26:01+01:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-24T22:28:13+01:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-24T22:28:13+01:00"
  docs/phases/phase-02-auth/context.md: "2026-12-24T22:28:13+01:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-12-24T22:28:13+01:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-24T22:28:13+01:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** _Not specified in project-plan.md._

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** `nestjs-project/` _(from the phase-scope decisions doc; project-plan.md does not name any)_

**Deferred subprojects:** `next-frontend/` _(from the phase-scope decisions doc)_

**Sequencing notes:** Depende de: Fase 01, Fase 02

**Neighbors (for boundary detection only):**

- **Phase 02:** Cadastro, Login e Gerenciamento de Conta (Depende de: Fase 01)
- **Phase 04:** Gerenciamento de Vídeos e Canal (Depende de: Fase 02, Fase 03)

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries | Renders in | Capability |
|---|---|---|---|---|---|---|---|---|
| phase-03-videos/TD-01 | phase | Backend | Tecnologia de fila | decided | A (BullMQ + Redis) | bullmq, @nestjs/bullmq | — | Serviço de processamento em segundo plano (filas) |
| phase-03-videos/TD-02 | phase | Cross-layer | Protocolo de upload de até 10GB | decided | A (Multipart S3 com URLs pré-assinadas) | — | — | Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload" |
| phase-03-videos/TD-03 | phase | Backend | Conclusão do upload e uploads abandonados | decided | A (Conclusão pelo cliente, com validação e limpeza agendada) | — | — | Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Processamento automático do vídeo após upload (extração de duração e metadados)" |
| phase-03-videos/TD-04 | phase | Backend | Organização de buckets e chaves | decided | A (Dois buckets privados, chaves por ID do vídeo) | — | — | Serviço de armazenamento de arquivos (vídeos e thumbnails) |
| phase-03-videos/TD-05 | phase | Backend | Cliente S3 e endpoint das URLs assinadas | decided | A (AWS SDK v3 com dois endpoints, interno e público) | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner | — | Transversal — covers: "Serviço de armazenamento de arquivos (vídeos e thumbnails)", "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Reprodução via streaming (sem necessidade de download completo)" |
| phase-03-videos/TD-06 | phase | Backend | Como o worker roda | decided | A (Mesmo código, processo e container separados) | — | — | Transversal — covers: "Serviço de processamento em segundo plano (filas)", "Processamento automático do vídeo após upload (extração de duração e metadados)" |
| phase-03-videos/TD-07 | phase | Backend | Extração de metadados e geração de thumbnail | decided | A (`ffprobe`/`ffmpeg` lendo a URL assinada interna) | — | — | Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo" |
| phase-03-videos/TD-08 | phase | Cross-layer | Identificador da URL única | decided | A (ID público aleatório de 11 caracteres, gerado com `crypto`) | — | — | URL única por vídeo, sem conflito com outros vídeos |
| phase-03-videos/TD-09 | phase | Cross-layer | Streaming e download | decided | A (API autoriza e redireciona para URL assinada) | — | — | Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário" |
| phase-03-videos/TD-10 | phase | Backend | Quem acessa o vídeo antes de existir publicação | decided | A (Pronto = acessível a quem tem o link) | — | — | Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário" |
| phase-03-videos/TD-11 | phase | Backend | Modelo do ciclo de status | decided | A (Um enum de processamento, separado da futura publicação) | — | — | Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)" |
| phase-03-videos/TD-12 | phase | Backend | Falhas, retry e idempotência do processamento | decided | A (Retry só para erro temporário, com processamento idempotente) | — | — | Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Serviço de processamento em segundo plano (filas)", "Geração automática de thumbnail a partir de um frame do vídeo" |
| phase-03-videos/TD-13 | phase | Backend | Publicação confiável do job | decided | A (Publicar após o commit, com reconciliação periódica) | — | — | Transversal — covers: "Serviço de processamento em segundo plano (filas)", "Processamento automático do vídeo após upload (extração de duração e metadados)" |

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase, related_phases: [3])

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|---|---|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-04, phase-03-videos/TD-05 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01, phase-03-videos/TD-06, phase-03-videos/TD-12, phase-03-videos/TD-13 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-02, phase-03-videos/TD-03, phase-03-videos/TD-05 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-02, phase-03-videos/TD-11 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-03, phase-03-videos/TD-06, phase-03-videos/TD-07, phase-03-videos/TD-11, phase-03-videos/TD-12, phase-03-videos/TD-13 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-07, phase-03-videos/TD-12 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-08 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-05, phase-03-videos/TD-09, phase-03-videos/TD-10 |
| Download do vídeo pelo usuário | phase-03-videos/TD-09, phase-03-videos/TD-10 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** tem integração oficial com o Nest, funciona no Jest do projeto sem exceções e segue o diagrama de arquitetura. O preço é operar o Redis e tratar a publicação não atômica (TD-13). A opção B é uma alternativa forte e tecnicamente mais simples em consistência; prefira-a se evitar um serviço novo pesar mais que o módulo oficial.
**Libraries:** bullmq, @nestjs/bullmq

### phase-03-videos/TD-02

**Recommendation:** atende aos 10GB e à retomada só com o storage já definido, com a permissão mais restrita. Parâmetros sugeridos: partes de 16MiB (640 partes para 10GiB), URLs de parte válidas por 1 hora e renováveis, tamanho declarado limitado a 10GiB no início e conferido na conclusão. Se o cliente AWS SDK v3 for escolhido (TD-05), usar `requestChecksumCalculation: 'WHEN_REQUIRED'`: por padrão ele inclui um checksum CRC32 na URL assinada antes de conhecer o conteúdo **[testado: o parâmetro aparece na URL; o MinIO aceitou, outro provedor pode recusar]**.
**Libraries:** —
**Revisions:**
- 2026-12-25 — URLs das partes são pedidas em lotes de até 100, e as rotas de vídeo têm limites próprios: 60 requisições/min por rota e IP, e 120/min em streaming. Rationale: o `ThrottlerGuard` global permite 10/min por rota e IP, o que bloquearia 640 partes pedidas uma a uma, a consulta de status e o player.
- 2026-12-26 — Os limites das rotas de vídeo contam por usuário autenticado, com IP só para anônimos; os valores continuam 60/min e 120/min em streaming. Rationale: no BFF estrito (`phase-02-auth-frontend/TD-01`) todos chegam com o IP do servidor Next.js e dividiriam o mesmo limite. Pendência para a fase do frontend: o BFF repassar o IP real dos anônimos, e a API confiar nesse cabeçalho só quando vier dele.

### phase-03-videos/TD-03

**Recommendation:** a opção B não elimina o endpoint de conclusão e acrescenta configuração específica do provedor. Sugestão: janela de retomada de 24h, igual ao padrão do MinIO; depois dela, abortar o multipart e remover o rascunho que nunca recebeu o arquivo completo.
**Libraries:** —
**Revisions:**
- 2026-12-25 — A limpeza roda no processo do worker, pelo Job Scheduler do BullMQ, em uma fila de manutenção separada da fila de vídeos. Rationale: faltava definir quem executa a tarefa. O agendador dispensa biblioteca nova, e a fila separada evita que a limpeza espere um vídeo longo, já que a concorrência é 1.

### phase-03-videos/TD-04

**Recommendation:** separa os perfis sem expor nada antes de existir o conceito de publicação (Fase 04). O nome original do arquivo fica só no banco, nunca na chave, para evitar colisões e caracteres problemáticos.
**Libraries:** —

### phase-03-videos/TD-05

**Recommendation:** resolve o problema do host sem configuração manual e mantém o código portável entre provedores S3. Observação sobre a imagem local: `minio/minio` não está mais acessível no Docker Hub nem no Quay; `cgr.dev/chainguard/minio` funcionou em arm64 e também publica amd64 **[testado: release 2026-12-21]**. Fixar pelo digest, porque só a tag `latest` foi verificada.
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

### phase-03-videos/TD-06

**Recommendation:** entrega o isolamento de CPU sem duplicar o domínio. O serviço da API continua sem iniciar o servidor sozinho, como pede o `CLAUDE.md` do backend, mas o worker deve iniciar com o `docker compose up`, porque o desafio exige que ele suba de verdade. Concorrência inicial de 1 vídeo por worker.
**Libraries:** —
**Revisions:**
- 2026-12-26 — A imagem de desenvolvimento, com FFmpeg, é a mesma para a API e o worker, que continuam em containers separados. Rationale: os testes de integração do processamento usam o FFmpeg real, e `npm test` roda no container da API. Substitui a ideia de instalar o FFmpeg só na imagem do worker.

### phase-03-videos/TD-07

**Recommendation:** nesta fase só precisamos do cabeçalho e de um frame, e baixar 10GB para isso desperdiça disco e tempo. Sugestões: timeout por comando; thumbnail JPEG com 640px de largura, no frame a 10% da duração; guardar em colunas a duração, a largura, a altura e os codecs. Se `ffprobe` não encontrar um stream de vídeo, o erro é permanente (TD-12) **[testado: arquivo inválido termina com código 1]**.
**Libraries:** —

### phase-03-videos/TD-08

**Recommendation:** curto, imprevisível e sem dependência. A garantia de "nunca conflitar" vem do índice único com nova tentativa, não da probabilidade; é o mesmo princípio já usado no nickname do canal.
**Libraries:** —

### phase-03-videos/TD-09

**Recommendation:** entrega streaming real e download sem carregar a API. Sugestão: validade de 6 horas para streaming e 1 hora para iniciar o download. Sem transcodificação, formatos que o navegador não lê não tocariam; por isso, aceitar só MP4 e WebM nesta fase, conferindo o formato real no `ffprobe`. Codecs incomuns dentro desses formatos ainda podem não tocar em alguns navegadores.
**Libraries:** —
**Revisions:**
- 2026-12-26 — A consulta do vídeo devolve a URL assinada da thumbnail, válida por 1 hora, ou `null` enquanto o vídeo não estiver pronto; não há rota própria para a thumbnail. Rationale: o bucket é privado (TD-04), e faltava definir como o cliente obtém a imagem.

### phase-03-videos/TD-10

**Recommendation:** segue a visão geral do projeto e evita refazer o contrato das rotas na Fase 04, que só acrescentará a regra de visibilidade. Para quem não é o dono, um vídeo que não está pronto responde 404, sem revelar que existe. **Encaminhamento para a Fase 04 (decidido em 2026-12-25):** nesta fase, a regra de acesso fica em um único ponto, usado por consulta, streaming e download: é o dono, ou o vídeo está pronto. A Fase 04 acrescenta a coluna de visibilidade e muda só essa regra: é o dono, ou o vídeo está pronto e é público ou não listado. Vídeos novos nascem privados até o dono publicar, e os já existentes são migrados como privados. A coluna de visibilidade não entra na Fase 03.
**Libraries:** —
**Revisions:**
- 2026-12-25 — Rotas públicas de vídeo usam autenticação opcional: sem token, anônimo; token válido identifica o dono; token inválido ou expirado, 401. O dono consulta o status sempre; streaming e download exigem vídeo pronto também para ele (409 se não estiver; 404 para os demais). Rationale: o `JwtAuthGuard` ignora o token em rotas `@Public()`, então o dono não seria reconhecido, e antes de `ready` não há arquivo validado para entregar. Substitui, para streaming e download, a regra "é o dono, ou o vídeo está pronto".

### phase-03-videos/TD-11

**Recommendation:** cobre exatamente o ciclo pedido e deixa a publicação livre para a Fase 04. Transições permitidas: `draft → processing` na conclusão do upload, `processing → ready`, `processing → failed` e `failed → processing` em um reprocessamento. O motivo da falha é um código estável, sem expor a saída do FFmpeg.
**Libraries:** —

### phase-03-videos/TD-12

**Recommendation:** é a única que trata bem os dois tipos de erro. Sugestão: 3 tentativas com espera exponencial a partir de 10 segundos. Worker morto é detectado pelo mecanismo da fila e o job é retomado; ao esgotar o limite, o vídeo vai para `failed`, sem ficar preso em `processing`. O arquivo original é mantido, permitindo reprocessar. Um endpoint de reprocessamento manual não está no plano da fase e fica fora, salvo se você pedir.
**Libraries:** —

### phase-03-videos/TD-13

**Recommendation:** em conjunto com a TD-01 opção A — com um só tipo de job, a varredura dá a mesma garantia final do outbox com menos peças, e pode compartilhar o agendamento da limpeza da TD-03. Se a TD-01 for pg-boss, a recomendação passa a ser a opção C.
**Libraries:** —
**Revisions:**
- 2026-12-25 — A reconciliação usa o mesmo agendador e a mesma fila de manutenção da TD-03, e o worker registra os agendamentos sempre que inicia. Rationale: faltava definir quem executa a tarefa. Registrar de novo não duplica o agendamento e o recria se o Redis perder os dados.
- 2026-12-26 — Frequências: reconciliação a cada 5 minutos, para vídeos em `processing` há mais de 15 minutos; limpeza da TD-03 a cada 1 hora. Na reconciliação: sem job, publica de novo; com job ativo, aguardando ou agendado para nova tentativa, não altera; com job que esgotou as tentativas, marca `failed`. Rationale: sem tempos definidos o plano teria que inventá-los, e republicar job esgotado criaria um ciclo sem fim com vídeos que derrubam o worker.

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem: the factory function can be imported as a plain function by `data-source.ts` while also serving as a DI injection token inside NestJS. Building a custom module recreates solved functionality; third-party packages carry maintenance risk.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, requiring zero custom wiring. Handles string-to-number coercion natively. Using a different tool for env validation vs. request validation is reasonable — env config is validated once at startup, DTOs are validated per-request. Zod is elegant but adds a third validation paradigm to the project.

**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — The project roadmap explicitly calls for auth, email, and storage in upcoming phases. Namespaced configs provide clear file boundaries per domain, typed injection via `ConfigType<typeof databaseConfig>`, and natural scalability. The `registerAs()` factory is dual-purpose: DI token inside NestJS and plain importable function for `data-source.ts`. Initial files for Phase 01: `src/config/database.config.ts`, `src/config/app.config.ts`.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — Natural outcome of choosing `@nestjs/config` with `registerAs`. The factory is already callable by design. `data-source.ts` imports it, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.

**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** Argon2id — For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. The native build dependency is a one-time Docker setup cost. The project has no legacy constraints favoring bcrypt. OWASP minimum: 19MiB memory, 2 iterations.

**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport) — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.

**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Provides the strongest security model with automatic theft detection. The DB write overhead is acceptable for a video platform (auth refresh is infrequent vs. video operations). PostgreSQL is already in the stack, so no new infrastructure needed. Race conditions can be mitigated with a short grace period for the old token.

**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Option B (Random Opaque Tokens in DB) — Revocability is important: when a user requests a new password reset, previous tokens should be invalidated. The DB table is trivial to implement, and the tokens table can also serve future needs (e.g., API keys). Keeps email tokens decoupled from the JWT auth system.

**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** Option A (@nestjs-modules/mailer) — Best NestJS integration with minimal boilerplate. Supports SMTP (matching the architecture diagram), works with MailHog/Mailpit for local development without external dependencies, and scales to any SMTP provider in production. Template engine support (Handlebars) simplifies email formatting. No vendor lock-in.

**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.

**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Option B (Opaque) — Since DB lookup is mandatory (TD-03), JWT signature adds no security value. Opaque tokens are shorter, leak no data, and are simpler to generate.

**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`), trading token size and base64-readability for a single token format across the codebase.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** Option A — The platform is a video sharing service with URL-based channel handles. A strict `[a-z0-9_]` allowlist is the simplest and most portable choice: no extra dependencies, no edge cases around hyphen positioning, and the `user_<random>` fallback provides a valid handle even for extreme email prefixes. Hyphens can always be added in a future iteration if user feedback justifies it.

**Libraries:** —

### phase-02-auth-frontend/TD-01

**Recommendation:** Three reasons. (1) **Architectural fit.** The strict-BFF model in `next-frontend-config-base/TD-03` already nominates the Route Handler as the only NestJS caller; cookie-based sessions are the natural match, and Auth.js's framework adds layers between the BFF and the cookie that buy nothing because the backend is the auth authority — Auth.js's value (DB adapters, OAuth providers, magic-link, `getServerSession` helpers) is mostly unused in this configuration. (2) **Smaller blast radius.** A ~50-LOC session helper is grep-friendly, debuggable, and test-friendly via the existing MSW+BFF integration test pattern; a misconfigured Auth.js callback is a longer fault-isolation loop. (3) **Compatibility with Next.js 16 / React 19.** Built-in `next/headers` `cookies()` is the canonical primitive both runtimes already use; Auth.js v5 versions track Next.js majors with a lag, adding compatibility risk that Option A does not have. Option C is rejected as unsafe (`localStorage` for refresh tokens) and architecturally regressive (loses RSC personalization).
**Libraries:** —

### phase-02-auth-frontend/TD-02

**Recommendation:** Three reasons. (1) **Defense in depth on the cookie content** — `httpOnly` blocks JS, encryption blocks accidental log/proxy inspection; the marginal cost is one ~3KB dep. (2) **Single cookie to manage** simplifies logout (one `session.destroy()` call) and avoids the orphan-cookie failure mode of Option A. (3) **Room to carry minimal user metadata** (`userId`, `email`, `channelSlug`) lets `app/layout.tsx` RSC render the authenticated chrome (avatar, channel name) without a per-render `/auth/me` round-trip — Phase 04+ gains compound here. Option A is a viable downgrade if the team rejects `iron-session` for any reason; the migration A→B (or B→A) is a one-Route-Handler refactor with no test changes downstream because the BFF interface is unchanged. Option C is rejected: it solves a problem (server-side revocation) the project does not have at the cost of infrastructure the project does not own.
**Libraries:** iron-session

### phase-02-auth-frontend/TD-03

**Recommendation:** The single-flight detail is non-trivial and goes in the helper from day one — tested by MSW with a "two concurrent intercepted upstream calls; one refresh expected" assertion. Option B's client-driven pattern is rejected because it doesn't replace Option A (RSC still needs server-side refresh) — adopting B means doing both. Option C's pre-emptive timer is rejected because the failure modes (multiple tabs, sleep/wake) outweigh the latency saving and force a `"use client"` shell near the root.
**Libraries:** —

### phase-02-auth-frontend/TD-04

**Recommendation:** Three reasons. (1) **Decoupled from TD-05** — works with Route Handlers OR Server Actions; the form code does not change if TD-05 is revisited later. (2) **Aligned with shadcn's canonical form primitive** — the project already commits to `radix-nova` shadcn (`components.json`); `npx shadcn@latest add form` produces react-hook-form wrappers; choosing react-hook-form means using the supported primitive instead of hand-rolling around it. (3) **Zod-first developer ergonomics match the rest of the FE foundation** — `next-frontend-config-base/TD-01` chose Zod 4 for env; the same schemas-as-source-of-truth pattern carries to forms with zero new validator paradigm. Option B is rejected for impedance with shadcn's primitive and for over-investing in progressive-enhancement that the strict-BFF model does not require. Option C is rejected for the per-field boilerplate and the loss of client-side feedback on a project that values quick, type-safe form iteration.
**Libraries:** react-hook-form, @hookform/resolvers

### phase-02-auth-frontend/TD-05

**Recommendation:** Three reasons. (1) **Strict-BFF alignment.** `next-frontend-config-base/TD-03` named Route Handlers as the BFF surface; Option A keeps every mutation visible under `app/api/**`. (2) **Test scaffold already exists** — `next-frontend/CLAUDE.md` § Testing and `next-frontend-msw-foundation` were authored for Route-Handlers-as-functions; Option A reuses them with zero invention. (3) **Single mutation surface** — Phase 02 sets the precedent for Phases 03–07; uniformity beats per-mutation idiom-picking when the cost of inconsistency compounds (Option C). Option B has real ergonomic appeal for the simplest forms but fragments the BFF surface and forces test-pattern reinvention; if the team later wants progressive enhancement for specific forms, the migration A→B is per-form and doesn't require touching unrelated routes — A is the safer default and the cheaper baseline.
**Libraries:** —

### phase-02-auth-frontend/TD-06

**Recommendation:** Two reinforcing reasons. (1) **No first-render flicker, no round-trip** — the session is delivered in the same response as the page HTML; the Client Provider hydrates with the correct initial state; users never see "Login" briefly turn into their avatar. (2) **No new BFF endpoint** — the cookie is the source of truth, RSC reads it, the Provider broadcasts it; the BFF surface stays minimal. The `router.refresh()` requirement after mid-session mutations is a small price (one line in the relevant mutation handler) for the structural benefits. Option B is rejected for the double-read-and-flicker; Option C is dominated by Option B and rejected.
**Libraries:** —

### phase-02-auth-frontend/TD-07

**Recommendation:** Three reasons. (1) **First-paint-correct** — the user sees the right outcome on the first paint, no skeleton, no flicker. (2) **Single integration pattern across both flows** — confirmation is RSC-only; reset is RSC + Client form (TD-04, TD-05 patterns reused) — both share the "RSC owns the token, Client Component owns the input" split. (3) **Email-prefetch behavior** is solved at the backend's idempotent-confirmation level (a small note for `/plan-build` to confirm; not a separate TD). Option B's Route-Handler-as-link-target adds redirects for no clean gain. Option C is dominated.
**Libraries:** —

### openapi-docs-nestjs/TD-01

**Recommendation:** é a única opção que preserva as decisões anteriores (`class-validator` em TD-06 de phase-02-auth) sem re-platform; o CLI plugin com `classValidatorShim: true` aproveita os decoradores `class-validator` existentes para inferir schemas, mantendo o boilerplate baixo. Nestia tem mérito técnico real mas o custo de migração do stack de validação inviabiliza-a sem uma decisão upstream de supersede de TD-06. Manual authoring é descartado.
**Libraries:** @nestjs/swagger
**Revisions:**

- 2026-05-12 — Esclarece que o CLI plugin (`classValidatorShim: true`) cobre apenas inferência de schemas de DTOs a partir de `class-validator`; documentação de operações, respostas tipadas por status code, contratos de erro (alinhados ao envelope de phase-02-auth/TD-07) e exemplos exigem decoradores explícitos (`@ApiOperation`, `@ApiResponse`, `@ApiBody`, `@ApiParam`, `@ApiQuery`, `@ApiExtraModels`). _Rationale:_ openapi.json gerado pelo bootstrap atual está genérico — sem detalhes de parâmetros, schemas de retorno por status, nem contratos de erro — porque a base instalada se apoiou só na introspecção automática. Esta revisão fixa que enriquecimento via decoradores explícitos faz parte da Option A escolhida, não é trabalho fora do escopo do TD.

### openapi-docs-nestjs/TD-02

**Recommendation:** o custo marginal sobre Option A é apenas um npm script (~15 linhas) e o benefício é uma fundação correta para futura integração FE (codegen offline) sem perder a UI interativa que dev/QA usam. Option B sozinho pune a experiência de desenvolvimento em dev/local; Option A sozinho compromete o pipeline de codegen futuro. Combinar é dominante.
**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** alinha com a postura defensiva já estabelecida em phase 02 e não compromete consumidores legítimos (o `openapi.json` commitado em TD-02 cumpre o papel de "spec consultável fora da UI"). Re-abrir como Option A ou C é trivial no futuro se um caso de uso de API pública aparecer.
**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: { allowUnknown: true, abortEarly: false } })`. _(from phase 01)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function for non-DI contexts (e.g., TypeORM CLI). _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning options including `autoLoadEntities: true`, `synchronize: false`. _(from phase 01)_

## Inherited Deferred Capabilities

| Capability | Status | Origin phase | Rationale |
|---|---|---|---|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| "Confirmação de conta via e-mail com link de ativação" | deferred | phase-02-auth-frontend | deferred_to_next_phase — UI landing screen de-scoped 2026-05-14; FE confirmation flow (TD-07) picked up by a future phase. BE side unchanged in `phase-02-auth`. |
| "Logout" | deferred | phase-02-auth-frontend | deferred_to_next_phase — logout button lives inside authenticated chrome (typically Phase 04). Phase 02 still implements POST `/api/auth/logout` (BFF route handler + `session.destroy()`) so the contract is ready when the chrome lands. |
| "Recuperação de senha (destination screen / set-new-password)" | deferred | phase-02-auth-frontend | deferred_to_next_phase — `/forgot-password` ships this phase sending the e-mail; the reset-password destination screen is absent from Figma → link destination remains a 404 until a later phase delivers the screen via `/screen-inventory` extension run. Documented as a known gap. |
| "Telas de cadastro, login, confirmação de conta e recuperação de senha" | deferred | phase-02-auth-frontend | a tela de confirmação da conta não será implementada nesta fase corrente, será adiada — the umbrella bullet's full coverage requires the confirmação and reset-password destination screens; both are deferred per Non-UI rows above. The 3 ship-this-phase telas (signup, login, forgot-password) are inventoried and covered by their own verbs; the umbrella bullet itself is deferred to the phase that lands the missing screens. |

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

### nestjs-project

_Source: `testing-guide-nestjs-project` (Feature Implementation Checklist)_

| Artifact created | Required tests | Guide |
|---|---|---|
| Entity (`*.entity.ts`) | Integration: constraints, defaults, `select: false` | `artifacts/entities.md` |
| Service with branching + DB | Unit: branch logic (mock repo) + Integration: DB contract | `artifacts/services.md` |
| Service with DB only (no branching) | Integration: DB contract | `artifacts/services.md` |
| Service with configured lib (JWT, cache) | Unit: real lib with test config | `artifacts/services.md` |
| Service with side-effect dep (email, storage) | Integration: real capture service (Mailpit) or local adapter | `artifacts/services.md` |
| Module with configured imports | Unit: compilation test | `artifacts/modules.md` |
| Controller | E2E only — do NOT write unit tests | `artifacts/controllers.md` |
| DTO | E2E: one validation wiring test per endpoint | `artifacts/dtos.md` |
| Guard (delegates to service for business logic) | E2E + Unit if complex internal logic | `artifacts/guards.md` |
| Guard (simple, delegates to Passport) | E2E only | `artifacts/guards.md` |
| Strategy (Passport) | E2E via guard | `artifacts/strategies.md` |
| Pipe (custom transformation/validation) | Unit | `artifacts/pipes.md` |
| Interceptor (response transform, logging) | Unit and/or E2E | `artifacts/interceptors.md` |
| Exception Filter | Unit + E2E | `artifacts/filters.md` |
| Middleware | E2E | `artifacts/middleware.md` |

### next-frontend

_Deferred subproject — out of scope for this phase._
