---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-26T00:26:47+01:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-26T00:26:47+01:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-26T00:26:01+01:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-24T22:28:13+01:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar o backend de vídeos: upload retomável de até 10GB direto ao storage com pré-cadastro como rascunho, processamento automático em segundo plano (duração, metadados e thumbnail), URL única por vídeo, reprodução via streaming e download.

---

## Step Implementations

### SI-03.1 — Infra: instalar dependências e configurar storage e fila

**Description:** Prepara as bibliotecas e as variáveis de ambiente que todos os passos seguintes usam.

**Technical actions:**

1. Instalar `bullmq@^6.9.2`, `@nestjs/bullmq@^11.0.5`, `@aws-sdk/client-s3` e `@aws-sdk/s3-request-presigner` (as duas na mesma versão, `^3.1197.0`). Não usar a linha 12 do `@nestjs/bullmq`: é ESM e quebra no Jest atual (per `phase-03-videos/TD-01`, `phase-03-videos/TD-05`)
2. Criar `src/config/storage.config.ts` — `registerAs('storage')` com `STORAGE_ENDPOINT` (default `http://minio:9000`), `STORAGE_PUBLIC_ENDPOINT` (default `http://localhost:9000`), `STORAGE_REGION` (default `us-east-1`), `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `STORAGE_VIDEOS_BUCKET` (default `videos`) e `STORAGE_THUMBNAILS_BUCKET` (default `thumbnails`) (per `phase-03-videos/TD-04`, `phase-03-videos/TD-05`, `phase-01-configuracao-base/TD-03`)
3. Criar `src/config/queue.config.ts` — `registerAs('queue')` com `REDIS_HOST` (default `redis`), `REDIS_PORT` (default `6379`) e `QUEUE_PREFIX` (default `streamtube`) (per `phase-03-videos/TD-01`)
4. Estender `src/config/env.validation.ts` e `.env.example` com essas variáveis; `STORAGE_ACCESS_KEY` e `STORAGE_SECRET_KEY` são obrigatórias, sem default. Registrar os dois arquivos em `AppModule`. **Ação humana:** o usuário acrescenta as variáveis ao próprio `.env`, que o agente não lê nem edita
5. Criar `src/test/setup-env.ts`, carregado depois de `dotenv/config` no `setupFiles` do `package.json` e do `test/jest-e2e.json`: buckets próprios de teste, `QUEUE_PREFIX=test` e `STORAGE_PUBLIC_ENDPOINT` igual ao interno, para o worker em execução não consumir jobs dos testes e as URLs assinadas serem alcançáveis de dentro do container

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Integration: chaves obrigatórias e defaults | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- A aplicação não inicia sem `STORAGE_ACCESS_KEY` ou `STORAGE_SECRET_KEY`, e o erro cita a variável que falta
- A aplicação inicia só com as variáveis obrigatórias, usando os nomes de serviço do Compose como hosts padrão
- `.env.example` copiado para `.env` é aceito pelo Docker Compose e pela validação da aplicação

---

### SI-03.2 — Infra: subir MinIO, Redis e FFmpeg no Docker Compose

**Description:** Coloca no Compose os serviços reais de que o código e os testes de integração dependem.

**Technical actions:**

1. Adicionar o serviço `redis` ao `compose.yaml` — imagem `redis:8-alpine`, `--appendonly yes`, `--maxmemory-policy noeviction`, volume nomeado e healthcheck com `redis-cli ping` (per `phase-03-videos/TD-01`)
2. Adicionar o serviço `minio` — `cgr.dev/chainguard/minio` fixado por digest, portas 9000 e 9001, volume nomeado e credenciais vindas de `STORAGE_ACCESS_KEY` e `STORAGE_SECRET_KEY`, sem valor literal no arquivo (per `phase-03-videos/TD-05`)
3. Instalar `ffmpeg` no `Dockerfile.dev`, imagem comum à API e ao worker (per `phase-03-videos/TD-06`)
4. Fazer `nestjs-api` depender de `redis` saudável e de `minio` iniciado

**Tests:** _(empty — Infra; os serviços são exercitados pelos testes de SI-03.4, SI-03.5 e SI-03.13)_

**Dependencies:** SI-03.1 — o Compose usa as variáveis de storage

**Acceptance criteria:**

- `docker compose up -d` deixa `db`, `mailpit`, `redis`, `minio` e `nestjs-api` em execução
- `docker compose exec redis redis-cli ping` responde `PONG`
- O endpoint de saúde do MinIO responde 200 em `http://localhost:9000/minio/health/live`
- `docker compose exec nestjs-api ffprobe -version` termina com código 0
- Dados do storage continuam disponíveis depois de `docker compose down` seguido de `docker compose up -d`

---

### SI-03.3 — Criar entidade Video e migration

**Description:** Dá ao vídeo sua tabela, ligada ao canal, com o ciclo de status do processamento.

**Technical actions:**

1. Criar `src/videos/entities/video.entity.ts` conforme `### Data Model → Video`, com enum `VideoStatus` e transformer de `size_bytes` para `number` (per `phase-03-videos/TD-08`, `phase-03-videos/TD-11`)
2. Adicionar o lado `videos` da relação em `src/channels/entities/channel.entity.ts`
3. Gerar a migration `CreateVideos` pela CLI do TypeORM; o `down` remove também o tipo enum
4. Criar `VideosModule` com `TypeOrmModule.forFeature([Video])` e registrá-lo em `AppModule`
5. Atualizar `src/database/migrations.integration-spec.ts` (tabela, enum e contagem) e `cleanAllTables` em `src/test/create-test-data-source.ts`, apagando `videos` antes de `channels`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: defaults, unicidade de `public_id`, FK, `upload_id` fora do select | `src/videos/entities/video.entity.integration-spec.ts` |
| `CreateVideos` | Integration: aplica e reverte | `src/database/migrations.integration-spec.ts` |
| `VideosModule` | Unit: compilação do módulo | `src/videos/videos.module.spec.ts` |

**Dependencies:** SI-03.1 — a aplicação precisa iniciar com a nova configuração

**Acceptance criteria:**

- `npm run migration:run` cria a tabela `videos`, e `npm run migration:revert` a remove junto com o tipo enum
- Inserir um vídeo sem status grava `draft`
- Inserir dois vídeos com o mesmo `public_id` viola a restrição de unicidade
- Inserir um vídeo com `channel_id` inexistente viola a chave estrangeira
- As suítes das Fases 01 e 02 continuam verdes com a nova tabela

---

### SI-03.4 — Implementar StorageService

**Description:** Concentra em um módulo todo o acesso ao storage S3, para o domínio de vídeos não conhecer o SDK.

**Technical actions:**

1. Criar `StorageModule` com dois `S3Client`: interno, para operações, e público, só para assinar; ambos com `forcePathStyle: true` e `requestChecksumCalculation: 'WHEN_REQUIRED'` (per `phase-03-videos/TD-05`, `phase-03-videos/TD-02`)
2. Implementar em `StorageService` as operações de multipart: criar, listar partes com `paginateListParts`, completar e abortar (per `phase-03-videos/TD-02`, `phase-03-videos/TD-03`)
3. Implementar a assinatura de URLs: `PUT` de parte e `GET` público (com `Content-Disposition` opcional) e `GET` interno para o FFmpeg (per `phase-03-videos/TD-07`, `phase-03-videos/TD-09`)
4. Implementar gravação, consulta de tamanho e remoção de objeto, e `ensureBuckets()` idempotente, que cria os buckets privados (per `phase-03-videos/TD-04`)
5. Criar `src/storage/storage.exceptions.ts` — `StorageUnavailableException` (`STORAGE_UNAVAILABLE`, 503) para falha de conexão, e um erro próprio para `NoSuchUpload`, tratado pelo domínio

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` | Integration: multipart, retomada, URLs assinadas e buckets contra o MinIO real | `src/storage/storage.service.integration-spec.ts` |
| `StorageService` | Unit: mapeamento de erros do SDK | `src/storage/storage.service.spec.ts` |
| `StorageModule` | Unit: compilação do módulo | `src/storage/storage.module.spec.ts` |

**Dependencies:** SI-03.1 — configuração; SI-03.2 — MinIO real

**Acceptance criteria:**

- Uma parte enviada por `PUT` na URL assinada aparece na listagem de partes do upload
- Um upload interrompido e retomado só com as partes que faltavam resulta em um objeto idêntico ao original
- `GET` com `Range` em uma URL assinada retorna 206 e só o trecho pedido
- `GET` sem assinatura em qualquer um dos dois buckets é negado com 403
- A URL pública usa o host de `STORAGE_PUBLIC_ENDPOINT`, e a interna, o de `STORAGE_ENDPOINT`
- Chamar `ensureBuckets()` duas vezes não gera erro

---

### SI-03.5 — Implementar publicação na fila de vídeos

**Description:** Cria a conexão com a fila e o serviço que publica o processamento sem duplicar mensagens.

**Technical actions:**

1. Criar `QueueModule` com `BullModule.forRootAsync` a partir de `queueConfig` (host, porta e prefixo) (per `phase-03-videos/TD-01`)
2. Criar `src/videos/videos.constants.ts` com os nomes das filas e dos jobs de `### Events/Messages`
3. Criar `VideoQueueService` com `publishProcessing(videoId)`, usando as `Job options` de `process-video`, e `getJobSituation(videoId)`, que distingue sem job, em andamento e esgotado (per `phase-03-videos/TD-12`, `phase-03-videos/TD-13`)
4. Fazer a publicação falhar rápido quando o Redis estiver fora, em vez de prender a requisição; confirmar a opção de conexão no context7 antes de implementar

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoQueueService` | Integration: opções do job, `jobId` repetido e situação do job contra o Redis real | `src/videos/video-queue.service.integration-spec.ts` |
| `QueueModule` | Unit: compilação do módulo | `src/queue/queue.module.spec.ts` |

**Dependencies:** SI-03.1 — configuração; SI-03.2 — Redis real

**Acceptance criteria:**

- Publicar duas vezes o mesmo vídeo deixa um único job na fila
- O job publicado tem 3 tentativas e espera exponencial a partir de 10 segundos
- Com o Redis parado, publicar retorna erro em poucos segundos
- Um job que esgotou as tentativas é distinguido de um job inexistente

---

### SI-03.6 — Adicionar autenticação opcional e limite por usuário

**Description:** Permite que rotas públicas reconheçam o dono e que cada usuário tenha o próprio limite de requisições.

**Technical actions:**

1. Criar o decorator `@OptionalAuth()` em `src/auth/decorators/` (per `phase-03-videos/TD-10`)
2. Estender `JwtAuthGuard`: em rota com `@OptionalAuth()`, sem cabeçalho segue como anônimo; com cabeçalho, valida e preenche `request.user`, ou responde 401. `@Public()` e o padrão protegido não mudam
3. Criar `src/common/throttling/user-or-ip.tracker.ts` — devolve o `sub` do usuário autenticado ou, sem ele, o IP; o guard de JWT já roda antes do `ThrottlerGuard` (per `phase-03-videos/TD-02`)
4. Criar o decorator `@VideoThrottle(limit)`, que aplica `@Throttle` com janela de 60s e esse tracker só às rotas de vídeo, sem alterar o limite de 10/min das demais (per `phase-02-auth/TD-08`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `JwtAuthGuard` | Unit: três modos de rota, com `JwtService` real | `src/auth/guards/jwt-auth.guard.spec.ts` |
| `userOrIpTracker` | Unit: usuário e anônimo | `src/common/throttling/user-or-ip.tracker.spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Rota com autenticação opcional aceita requisição sem token como anônima
- Rota com autenticação opcional responde 401 a token inválido ou expirado
- Dois usuários no mesmo IP não consomem o limite um do outro nas rotas de vídeo
- As rotas de autenticação da Fase 02 continuam limitadas a 10 requisições/min por IP

---

### SI-03.7 — Iniciar upload com pré-cadastro do rascunho

**Description:** Cria o vídeo como rascunho, com URL única, no momento em que o upload começa.

**Route:** POST /videos
**Test Specs:** see `nestjs-project/specs/videos-start-upload.plan.md`
**Authorization:** usuário autenticado, no próprio canal

**Technical actions:**

1. Criar `src/videos/public-id.util.ts` — 11 caracteres base64url a partir de 8 bytes de `crypto.randomBytes` (per `phase-03-videos/TD-08`)
2. Criar `StartUploadDto` e o DTO de resposta conforme `### API Contracts → POST /videos` (per `phase-02-auth/TD-06`)
3. Implementar `VideoUploadService.start()`: localiza o canal pelo usuário, com um método de consulta em `ChannelsService`; grava o rascunho, repetindo com outro `public_id` em colisão; cria o multipart com o `content_type` e guarda o `upload_id`. Se o storage falhar, o rascunho é removido (per `phase-03-videos/TD-02`)
4. Criar as exceções de domínio de `### Error Catalog` em `src/videos/videos.exceptions.ts`, estendendo `DomainException` (per `phase-02-auth/TD-07`)
5. Criar `VideoUploadsController` com a rota, `@VideoThrottle(60)` e decoradores OpenAPI (per `openapi-docs-nestjs/TD-01`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `generatePublicId` | Unit: tamanho e alfabeto | `src/videos/public-id.util.spec.ts` |
| `VideoUploadService` | Unit: colisão de `public_id`, título padrão e falha do storage | `src/videos/video-upload.service.spec.ts` |
| `VideoUploadService` | Integration: rascunho no banco e multipart no MinIO | `src/videos/video-upload.service.integration-spec.ts` |

**Dependencies:** SI-03.3 — entidade; SI-03.4 — storage; SI-03.6 — limite por usuário

**Acceptance criteria:**

- `POST /videos` com dados válidos retorna 201 com `public_id` de 11 caracteres, `status: draft`, `part_size_bytes` e `part_count`
- `POST /videos` com `size_bytes` de 10737418240 retorna 201 com `part_count: 640`
- `POST /videos` com `size_bytes` acima de 10737418240 ou `content_type` fora da lista retorna 400 com `VALIDATION_ERROR`
- `POST /videos` sem `title` grava o nome do arquivo sem a extensão
- `POST /videos` sem token retorna 401 e não cria rascunho
- Com o storage fora do ar, `POST /videos` retorna 503 com `STORAGE_UNAVAILABLE` e nenhum rascunho permanece
- A 61ª chamada a `POST /videos` do mesmo usuário em um minuto retorna 429, e outro usuário no mesmo IP continua sendo atendido

---

### SI-03.8 — Assinar e consultar partes do upload

**Description:** Entrega as URLs de envio em lotes e informa quais partes já chegaram, o que permite retomar o upload.

**Route:** POST /videos/:publicId/upload/part-urls
**Route:** GET /videos/:publicId/upload/parts
**Test Specs:** see `nestjs-project/specs/videos-upload-parts.plan.md`
**Authorization:** só o dono

**Technical actions:**

1. Criar os DTOs de requisição e resposta de `part-urls` e `parts` conforme `### API Contracts`
2. Implementar em `VideoUploadService` a busca do vídeo do dono, que responde `VIDEO_NOT_FOUND` para os demais e será usada também em SI-03.9 e SI-03.10
3. Implementar `signParts()` — valida as partes contra `part_count` e assina no endpoint público por 1 hora (per `phase-03-videos/TD-02`, `phase-03-videos/TD-05`)
4. Implementar `listParts()` — consulta o storage e converte `NoSuchUpload` em `UPLOAD_NOT_IN_PROGRESS` (per `phase-03-videos/TD-03`)
5. Adicionar as duas rotas ao `VideoUploadsController`, com `@VideoThrottle(60)` e decoradores OpenAPI

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadService` | Unit: posse, status e limite de partes | `src/videos/video-upload.service.spec.ts` |
| `VideoUploadService` | Integration: enviar, interromper, consultar e retomar | `src/videos/video-upload.service.integration-spec.ts` |

**Dependencies:** SI-03.7 — o upload precisa ter sido iniciado

**Acceptance criteria:**

- `POST /videos/:publicId/upload/part-urls` com até 100 partes retorna 200 com uma URL por parte e `expires_in: 3600`
- `POST /videos/:publicId/upload/part-urls` com 101 partes ou partes repetidas retorna 400 com `VALIDATION_ERROR`
- `POST /videos/:publicId/upload/part-urls` com parte acima de `part_count` retorna 400 com `INVALID_PART_NUMBER`
- `GET /videos/:publicId/upload/parts` depois de uma interrupção retorna só as partes que chegaram ao storage
- As duas rotas retornam 404 com `VIDEO_NOT_FOUND` para um usuário que não é o dono
- As duas rotas retornam 409 com `UPLOAD_NOT_IN_PROGRESS` quando o vídeo não está em `draft`

---

### SI-03.9 — Concluir upload e disparar o processamento

**Description:** Confere o que chegou ao storage, muda o vídeo para `processing` e publica o job.

**Route:** POST /videos/:publicId/upload/complete
**Test Specs:** see `nestjs-project/specs/videos-complete-upload.plan.md`
**Authorization:** só o dono

**Technical actions:**

1. Implementar `VideoUploadService.complete()`: lista as partes, exige todas e a soma igual a `size_bytes`, completa o multipart e confere o objeto (per `phase-03-videos/TD-03`)
2. Tratar a conclusão repetida: fora de `draft`, devolver o status atual sem publicar; em `draft` com multipart inexistente, aceitar se o objeto completo já existir (per `phase-03-videos/TD-03`)
3. Mudar `draft → processing` por atualização condicional, gravando `processing_started_at` e limpando `upload_id` (per `phase-03-videos/TD-11`)
4. Publicar `process-video` depois do commit; se a publicação falhar, registrar o erro e manter a resposta 202, porque a reconciliação republica (per `phase-03-videos/TD-13`)
5. Adicionar a rota ao `VideoUploadsController`, com `@VideoThrottle(60)` e decoradores OpenAPI

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadService` | Unit: partes faltando, repetição e falha na publicação | `src/videos/video-upload.service.spec.ts` |
| `VideoUploadService` | Integration: conclusão real, job na fila e chamadas concorrentes | `src/videos/video-upload.service.integration-spec.ts` |

**Dependencies:** SI-03.5 — fila; SI-03.8 — partes enviadas

**Acceptance criteria:**

- `POST /videos/:publicId/upload/complete` com todas as partes retorna 202 com `status: processing` e deixa um job na fila
- A mesma chamada com partes faltando ou tamanho diferente retorna 409 com `UPLOAD_INCOMPLETE`, e o vídeo continua em `draft`
- Repetir a conclusão retorna 202 com o status atual e não cria outro job
- Duas conclusões simultâneas resultam em um único job
- Com o Redis fora do ar, a conclusão retorna 202 e o vídeo fica em `processing`
- A mesma chamada por quem não é o dono retorna 404 com `VIDEO_NOT_FOUND`

---

### SI-03.10 — Cancelar upload

**Description:** Permite ao dono desistir do envio e libera na hora o espaço usado.

**Route:** DELETE /videos/:publicId/upload
**Test Specs:** see `nestjs-project/specs/videos-cancel-upload.plan.md`
**Authorization:** só o dono

**Technical actions:**

1. Implementar `VideoUploadService.abort()`: com a linha bloqueada na transação e ainda em `draft`, aborta o multipart, apaga o objeto se existir e remove o rascunho; `NoSuchUpload` não é erro. A limpeza de SI-03.16 reutiliza essa rotina (per `phase-03-videos/TD-03`)
2. Adicionar a rota ao `VideoUploadsController`, com `@HttpCode(204)`, `@VideoThrottle(60)` e decoradores OpenAPI

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadService` | Integration: rascunho e partes removidos; corrida com a conclusão | `src/videos/video-upload.service.integration-spec.ts` |

**Dependencies:** SI-03.9 — a corrida entre cancelar e concluir precisa ser coberta

**Acceptance criteria:**

- `DELETE /videos/:publicId/upload` em um rascunho retorna 204, e a consulta seguinte retorna 404
- As partes já enviadas deixam de existir no storage
- A mesma chamada com o vídeo fora de `draft` retorna 409 com `UPLOAD_NOT_IN_PROGRESS` e não apaga nada
- Cancelar e concluir ao mesmo tempo nunca deixa um vídeo em `processing` sem o arquivo

---

### SI-03.11 — Consultar vídeo com regra de acesso única

**Description:** Expõe os dados e o status do vídeo e cria o ponto único que decide quem pode vê-lo.

**Route:** GET /videos/:publicId
**Test Specs:** see `nestjs-project/specs/videos-get.plan.md`
**Authorization:** pública, com autenticação opcional

**Technical actions:**

1. Criar `src/videos/video-access.policy.ts` — função única que decide a leitura: é o dono, ou o vídeo está `ready` (per `phase-03-videos/TD-10`)
2. Criar o DTO de resposta conforme `### API Contracts → GET /videos/:publicId`, sem o `id` interno
3. Implementar `VideosService.findReadable()` — aplica a política, responde `VIDEO_NOT_FOUND` quando ela nega e assina a URL da thumbnail por 1 hora só em `ready` (per `phase-03-videos/TD-09`)
4. Criar `VideosController` com a rota, `@OptionalAuth()`, `@VideoThrottle(60)` e decoradores OpenAPI

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoAccessPolicy` | Unit: dono, outro usuário e anônimo em cada status | `src/videos/video-access.policy.spec.ts` |
| `VideosService` | Integration: consulta com canal e thumbnail assinada | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.3 — entidade; SI-03.4 — assinatura; SI-03.6 — autenticação opcional

**Acceptance criteria:**

- `GET /videos/:publicId` de um vídeo `ready`, sem token, retorna 200 com duração, dimensões e `thumbnail_url` acessível
- A mesma consulta em um vídeo não pronto retorna 404 com `VIDEO_NOT_FOUND` para anônimo e para outro usuário
- O dono recebe 200 em qualquer status, com `thumbnail_url: null` antes de `ready`
- O dono de um vídeo `failed` recebe o `failure_reason`
- Nenhuma resposta contém o `id` interno, o `upload_id` ou a chave do storage

---

### SI-03.12 — Assistir por streaming e baixar o vídeo

**Description:** Autoriza a leitura e redireciona ao storage, sem que o vídeo passe pela API.

**Route:** GET /videos/:publicId/stream
**Route:** GET /videos/:publicId/download
**Test Specs:** see `nestjs-project/specs/videos-playback.plan.md`
**Authorization:** pública, com autenticação opcional

**Technical actions:**

1. Implementar `VideosService.getPlaybackUrl()` e `getDownloadUrl()`, reutilizando a política de SI-03.11; o dono de um vídeo não pronto recebe `VIDEO_NOT_READY` (per `phase-03-videos/TD-10`)
2. Assinar no endpoint público: 6 horas para streaming; 1 hora para download, com `Content-Disposition: attachment` e o nome original codificado com segurança (per `phase-03-videos/TD-09`)
3. Adicionar as duas rotas ao `VideosController`: resposta 302, `Cache-Control: no-store`, `@OptionalAuth()`, `@VideoThrottle(120)` em `stream` e `@VideoThrottle(60)` em `download`, e decoradores OpenAPI

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` | Unit: status e nome do arquivo com aspas, acentos e quebras de linha | `src/videos/videos.service.spec.ts` |
| `VideosService` | Integration: `Range` e `Content-Disposition` no MinIO real | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.11 — política de acesso

**Acceptance criteria:**

- `GET /videos/:publicId/stream` de um vídeo `ready` retorna 302, e seguir o `Location` com `Range` retorna 206 com o trecho pedido
- `GET /videos/:publicId/download` retorna 302, e seguir o `Location` entrega o arquivo como anexo, com o nome original
- As duas rotas retornam 404 com `VIDEO_NOT_FOUND` a quem não é o dono, e 409 com `VIDEO_NOT_READY` ao dono, se o vídeo não estiver `ready`
- O corpo da resposta da API não contém bytes do vídeo

---

### SI-03.13 — Extrair metadados e gerar thumbnail com FFmpeg

**Description:** Isola as chamadas ao `ffprobe` e ao `ffmpeg` em um serviço que lê o vídeo por URL.

**Technical actions:**

1. Criar `MediaModule` e `MediaService.probe(url)` — `ffprobe` por `child_process.spawn`, sem shell, com timeout, devolvendo duração, dimensões e codecs (per `phase-03-videos/TD-07`)
2. Implementar `MediaService.thumbnail(url, duration)` — um frame a 10% da duração, JPEG com 640px de largura, com timeout (per `phase-03-videos/TD-07`)
3. Conferir o formato real: aceitar só MP4 e WebM; como o `ffprobe` agrupa MP4 com MOV e WebM com MKV, distinguir pela marca do contêiner e pelos codecs (per `phase-03-videos/TD-09`)
4. Classificar os erros: permanentes com `INVALID_MEDIA` ou `UNSUPPORTED_FORMAT`; rede, timeout e falha ao iniciar o processo como temporários. Remover URLs assinadas das mensagens de log (per `phase-03-videos/TD-12`)
5. Gerar os vídeos de teste com o próprio FFmpeg durante a suíte, sem versionar binários

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `MediaService` | Integration: MP4, WebM, sem áudio, MOV, MKV, arquivo de texto e timeout, com FFmpeg real | `src/media/media.service.integration-spec.ts` |
| `MediaService` | Unit: classificação de erros e interpretação da saída | `src/media/media.service.spec.ts` |
| `MediaModule` | Unit: compilação do módulo | `src/media/media.module.spec.ts` |

**Dependencies:** SI-03.2 — FFmpeg na imagem; SI-03.4 — URL assinada interna

**Acceptance criteria:**

- Um MP4 e um WebM válidos têm duração, largura, altura e codec extraídos corretamente
- A thumbnail gerada é um JPEG com 640px de largura
- Um arquivo de texto com extensão `.mp4` resulta em erro permanente `INVALID_MEDIA`
- Um MOV ou MKV válido resulta em erro permanente `UNSUPPORTED_FORMAT`
- Um endereço inacessível resulta em erro temporário

---

### SI-03.14 — Processar vídeo em segundo plano

**Description:** Consome o job, grava os metadados e a thumbnail e leva o vídeo a `ready` ou `failed`.

**Technical actions:**

1. Implementar `VideoProcessingService.process(videoId)`: ignora vídeo inexistente ou fora de `processing`; assina a URL interna, extrai os metadados, grava a thumbnail na chave fixa e muda para `ready` por atualização condicional (per `phase-03-videos/TD-07`, `phase-03-videos/TD-12`)
2. Criar `VideoProcessor` (`@Processor`, concorrência 1), que só delega ao serviço e converte erro permanente em `UnrecoverableError` (per `phase-03-videos/TD-01`, `phase-03-videos/TD-06`)
3. Na falha definitiva, por erro permanente, tentativas esgotadas ou job travado além do limite, mudar para `failed` com o `failure_reason` correspondente (per `phase-03-videos/TD-11`, `phase-03-videos/TD-12`)
4. Registrar o processador só em `VideoProcessingModule`, que a API não importa (per `phase-03-videos/TD-06`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingService` | Unit: erros, repetição e status inesperado | `src/videos/processing/video-processing.service.spec.ts` |
| `VideoProcessingService` | Integration: vídeo real, com banco, MinIO e FFmpeg | `src/videos/processing/video-processing.service.integration-spec.ts` |
| `VideoProcessor` | Integration: retry, erro permanente e esgotamento, com Redis real | `src/videos/processing/video.processor.integration-spec.ts` |
| `VideoProcessingModule` | Unit: compilação do módulo | `src/videos/processing/video-processing.module.spec.ts` |

**Dependencies:** SI-03.5 — fila; SI-03.13 — FFmpeg; SI-03.3 — entidade

**Acceptance criteria:**

- Um vídeo válido em `processing` termina em `ready`, com metadados no banco e thumbnail no storage
- Um arquivo inválido termina em `failed` com `INVALID_MEDIA` na primeira tentativa
- Uma falha temporária seguida de sucesso termina em `ready`, e o vídeo nunca passa por `failed`
- Três falhas temporárias seguidas terminam em `failed` com `PROCESSING_FAILED`
- Processar duas vezes o mesmo vídeo não duplica objetos nem altera um vídeo já `ready`
- O arquivo original continua no storage depois de uma falha

---

### SI-03.15 — Subir o worker em container próprio

**Description:** Faz o processamento rodar de verdade com `docker compose up`, separado da API.

**Technical actions:**

1. Criar `src/worker.module.ts`, só com configuração, banco, storage, fila e processamento, sem controllers (per `phase-03-videos/TD-06`)
2. Criar `src/worker.ts` — `NestFactory.createApplicationContext`, `ensureBuckets()` ao iniciar e encerramento gracioso com `enableShutdownHooks()`
3. Adicionar os scripts `start:worker` (`node dist/worker`) e `start:worker:dev` (por `ts-node`, porque `nest start` apagaria o `dist/` usado pela API)
4. Adicionar o serviço `video-worker` ao `compose.yaml`: mesma imagem e volume da API, comando `start:worker:dev`, `restart: unless-stopped` e dependência de `db`, `redis` e `minio` (per `phase-03-videos/TD-06`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `WorkerModule` | Unit: compilação do módulo, sem controllers | `src/worker.module.spec.ts` |

**Dependencies:** SI-03.14 — processador

**Acceptance criteria:**

- `docker compose up -d` deixa `video-worker` em execução, com os dois buckets criados
- Em um clone novo, o worker passa a funcionar sozinho depois de `npm install` e `npm run migration:run`
- Parar o worker durante um processamento e subi-lo de novo termina com o vídeo em `ready`
- A API responde normalmente com o worker parado

---

### SI-03.16 — Reconciliar vídeos parados e limpar uploads abandonados

**Description:** Recupera vídeos que perderam o job e remove rascunhos que nunca receberam o arquivo.

**Technical actions:**

1. Implementar `VideoMaintenanceService.reconcile()` conforme a tabela de `### Events/Messages → reconcile-videos` (per `phase-03-videos/TD-13`)
2. Implementar `VideoMaintenanceService.cleanupAbandoned()` — rascunhos com mais de 24 horas, um por vez, pela rotina de SI-03.10; a falha em um não impede os demais (per `phase-03-videos/TD-03`)
3. Criar `VideoMaintenanceProcessor` na fila `videos-maintenance`, separada da fila de vídeos (per `phase-03-videos/TD-03`)
4. Registrar os dois agendamentos com `upsertJobScheduler` ao iniciar o worker: 5 minutos e 1 hora (per `phase-03-videos/TD-13`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoMaintenanceService` | Integration: cada situação do job e rascunhos vencidos | `src/videos/maintenance/video-maintenance.service.integration-spec.ts` |
| `VideoMaintenanceService` | Unit: falha isolada na limpeza | `src/videos/maintenance/video-maintenance.service.spec.ts` |
| `VideoMaintenanceProcessor` | Integration: agendamentos registrados sem duplicar | `src/videos/maintenance/video-maintenance.processor.integration-spec.ts` |

**Dependencies:** SI-03.10 — rotina de remoção; SI-03.15 — worker

**Acceptance criteria:**

- Um vídeo em `processing` há mais de 15 minutos e sem job volta à fila
- Um vídeo com job ativo, aguardando ou em nova tentativa não é alterado
- Um vídeo em `processing` cujo job esgotou as tentativas passa a `failed` com `PROCESSING_FAILED`
- Um rascunho com mais de 24 horas é removido junto com suas partes; um mais recente permanece
- Reiniciar o worker mantém exatamente dois agendamentos

---

### SI-03.17 — Verificar o fluxo completo e o arquivo de 10GB

**Description:** Prova que as peças funcionam juntas e que o limite de tamanho prometido é real.

**Technical actions:**

1. Criar um teste E2E do fluxo: registrar, confirmar, entrar, iniciar, enviar partes, interromper, retomar, concluir, processar, consultar, assistir e baixar, com o módulo do worker no processo do teste
2. Criar `scripts/verify-large-upload.sh` — gera um vídeo válido perto de 10GiB, envia pela API real e mede a memória da API; roda sob demanda, fora da suíte (per `phase-03-videos/TD-02`, `phase-03-videos/TD-07`)
3. Executar a verificação e registrar no `progress.md` o tamanho, os tempos e a memória observados. Se o FFmpeg não ler bem um arquivo desse tamanho pela URL, parar e levar o caso ao usuário por `/decide`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Fluxo de vídeos | E2E: fluxo completo com storage, fila e FFmpeg reais | `test/videos-flow.e2e-spec.ts` |

**Dependencies:** SI-03.12 — streaming e download; SI-03.16 — worker completo

**Acceptance criteria:**

- Um vídeo enviado em partes, com interrupção no meio, chega a `ready` e pode ser assistido e baixado
- O arquivo baixado é idêntico ao enviado
- Um arquivo perto de 10GiB chega a `ready`
- Durante esse envio, a API continua respondendo, e o consumo de memória dela não cresce com o tamanho do arquivo

---

### SI-03.18 — Atualizar contrato OpenAPI e documentação

**Description:** Deixa a documentação coerente com o código, como exige a Definition of Done.

**Technical actions:**

1. Regenerar `openapi.json` com `npm run openapi:export` e estender o teste de exportação às rotas de vídeo (per `openapi-docs-nestjs/TD-02`)
2. Atualizar `nestjs-project/CLAUDE.md`: seção de vídeos, serviços novos, variáveis de ambiente, worker e testes
3. Atualizar o `CLAUDE.md` da raiz: fila definida como BullMQ + Redis e estrutura atual do repositório
4. Atualizar `docs/diagrams/software-arch.mermaid` com a fila escolhida
5. Acrescentar exemplos das rotas de vídeo ao `api.http`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `openapi.json` | Integration: rotas de vídeo presentes na exportação | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.17 — a documentação descreve o que foi verificado

**Acceptance criteria:**

- `openapi.json` contém as 8 rotas de vídeo, com as respostas de erro documentadas
- Seguir só o `CLAUDE.md` do backend, a partir de um clone novo, leva a um ambiente com API, storage, fila e worker funcionando
- Nenhum dos dois `CLAUDE.md` cita a fila como indefinida ou comandos que não existem

---

## Technical Specifications

### Data Model

#### Video

Tabela `videos` (per `phase-03-videos/TD-08`, `phase-03-videos/TD-11`, `phase-03-videos/TD-07`).

| Field | Type | Constraints |
|-------|------|-------------|
| id | uuid | PK, generated; interno, usado nas chaves do storage e como `jobId` |
| public_id | varchar(11) | unique, not null; aleatório, gerado com `crypto`, alfabeto base64url |
| channel_id | uuid | FK → `channels.id`, not null, sem cascade |
| title | varchar(255) | not null; título informado ou, na falta dele, o nome do arquivo sem extensão |
| status | enum(`draft`, `processing`, `ready`, `failed`) | not null, default `draft` |
| failure_reason | varchar(50) | nullable; código estável, preenchido só em `failed` |
| original_filename | varchar(255) | not null; nunca entra na chave do storage |
| content_type | varchar(50) | not null; `video/mp4` ou `video/webm` |
| size_bytes | bigint | not null; tamanho declarado, conferido na conclusão; lido como `number` |
| upload_id | text | nullable, `select: false`; `UploadId` do multipart, limpo na conclusão |
| processing_started_at | timestamptz | nullable; gravado na transição para `processing`, base da reconciliação |
| duration_seconds | double precision | nullable até `ready` |
| width | integer | nullable até `ready` |
| height | integer | nullable até `ready` |
| video_codec | varchar(50) | nullable até `ready` |
| audio_codec | varchar(50) | nullable; continua nulo em vídeo sem áudio |
| created_at | timestamptz | default now() |
| updated_at | timestamptz | default now() |

**Relations:** `Video` pertence a `Channel` (many-to-one); `Channel` tem muitos `Video` (one-to-many).
**Indexes:** unique em `public_id`; índice em `channel_id`; índice em (`status`, `processing_started_at`).

**Transições de `status`** (per `phase-03-videos/TD-11`), sempre por atualização condicional ao status atual:

| De | Para | Quem |
|----|------|------|
| — | `draft` | API, ao iniciar o upload |
| `draft` | `processing` | API, na conclusão validada |
| `processing` | `ready` | worker |
| `processing` | `failed` | worker ou reconciliação |

`failed → processing` é permitida pela TD-11, mas nenhuma rota desta fase a aciona (per `phase-03-videos/TD-12`). Rascunho abandonado ou cancelado é removido, não muda de status.

#### Objetos no storage

| Bucket | Chave | Conteúdo |
|--------|-------|----------|
| `videos` (privado) | `{videoId}/original` | arquivo enviado |
| `thumbnails` (privado) | `{videoId}/thumbnail.jpg` | JPEG com 640px de largura |

Per `phase-03-videos/TD-04`. As chaves são derivadas do `id`, então reprocessar sobrescreve em vez de duplicar.

### API Contracts

`:publicId` é o `public_id` do vídeo. O `id` interno nunca aparece em respostas. Todas as rotas podem responder 429 ao passar do limite: 60 requisições/min, ou 120/min em `/stream`, por rota e por usuário autenticado, com IP só para anônimos (per `phase-03-videos/TD-02`).

#### POST /videos (SI-03.7)

**Request headers:**
- Authorization: Bearer {access_token}, required
- Content-Type: application/json

**Request body:**
- filename: string, required — 1 a 255 caracteres
- content_type: string, required — `video/mp4` ou `video/webm`
- size_bytes: integer, required — de 1 a 10737418240 (10GiB)
- title: string, optional — 1 a 255 caracteres

**Response 201:**
- public_id: string
- url: string — endereço único do vídeo, `{APP_URL}/videos/{public_id}`
- title: string
- status: `draft`
- part_size_bytes: integer — 16777216 (16MiB)
- part_count: integer
- upload_expires_at: string (ISO 8601) — criação + 24h

**Error responses:**
- 400 VALIDATION_ERROR: corpo inválido, tipo não aceito ou tamanho acima do limite
- 401: sem token, ou token inválido ou expirado (formato padrão do Nest, já usado na Fase 02)
- 404 CHANNEL_NOT_FOUND: o usuário do token não tem canal
- 503 STORAGE_UNAVAILABLE: o storage não respondeu; nenhum rascunho é mantido

---

#### POST /videos/:publicId/upload/part-urls (SI-03.8)

**Request headers:**
- Authorization: Bearer {access_token}, required
- Content-Type: application/json

**Request body:**
- part_numbers: integer[], required — de 1 a 100 itens, sem repetição, cada um entre 1 e `part_count`

**Response 200:**
- parts: array de { part_number: integer, url: string } — URLs de `PUT` no endpoint público
- expires_in: integer — 3600

**Error responses:**
- 400 VALIDATION_ERROR: lista vazia, com mais de 100 itens, repetida ou com itens menores que 1
- 400 INVALID_PART_NUMBER: parte acima de `part_count`
- 401: sem token, ou token inválido ou expirado (formato padrão do Nest, já usado na Fase 02)
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal
- 409 UPLOAD_NOT_IN_PROGRESS: o vídeo não está em `draft`

---

#### GET /videos/:publicId/upload/parts (SI-03.8)

**Request headers:**
- Authorization: Bearer {access_token}, required

**Response 200:**
- part_size_bytes: integer
- part_count: integer
- uploaded_parts: array de { part_number: integer, size_bytes: integer }

**Error responses:**
- 401: sem token, ou token inválido ou expirado (formato padrão do Nest, já usado na Fase 02)
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal
- 409 UPLOAD_NOT_IN_PROGRESS: o vídeo não está em `draft`, ou o multipart já não existe no storage
- 503 STORAGE_UNAVAILABLE: o storage não respondeu

---

#### POST /videos/:publicId/upload/complete (SI-03.9)

**Request headers:**
- Authorization: Bearer {access_token}, required

**Request body:** nenhum. A API decide pelas partes que estão no storage.

**Response 202:**
- public_id: string
- status: `processing`, ou o status atual se a conclusão já tinha acontecido

**Error responses:**
- 401: sem token, ou token inválido ou expirado (formato padrão do Nest, já usado na Fase 02)
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal
- 409 UPLOAD_INCOMPLETE: faltam partes ou o total difere de `size_bytes`
- 409 UPLOAD_NOT_IN_PROGRESS: o multipart expirou e não há objeto completo
- 503 STORAGE_UNAVAILABLE: o storage não respondeu

---

#### DELETE /videos/:publicId/upload (SI-03.10)

**Request headers:**
- Authorization: Bearer {access_token}, required

**Response 204:** No content. O multipart é abortado e o rascunho, removido.

**Error responses:**
- 401: sem token, ou token inválido ou expirado (formato padrão do Nest, já usado na Fase 02)
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal
- 409 UPLOAD_NOT_IN_PROGRESS: o vídeo não está em `draft`
- 503 STORAGE_UNAVAILABLE: o storage não respondeu

---

#### GET /videos/:publicId (SI-03.11)

**Request headers:**
- Authorization: Bearer {access_token}, optional — identifica o dono

**Response 200:**
- public_id: string
- url: string
- title: string
- status: `draft` | `processing` | `ready` | `failed`
- failure_reason: string | null — só o dono chega a ver um valor
- size_bytes: integer
- duration_seconds: number | null
- width: integer | null
- height: integer | null
- thumbnail_url: string | null — URL assinada, válida por 1 hora; `null` se o status não for `ready`
- created_at: string (ISO 8601)

**Error responses:**
- 401: token enviado, mas inválido ou expirado (formato padrão do Nest)
- 404 VIDEO_NOT_FOUND: vídeo inexistente, ou não pronto para quem não é o dono

---

#### GET /videos/:publicId/stream (SI-03.12)

**Request headers:**
- Authorization: Bearer {access_token}, optional — identifica o dono

**Response 302:** sem corpo.
- Location: URL assinada no endpoint público, válida por 6 horas; o storage atende `Range` com 206
- Cache-Control: no-store

**Error responses:**
- 401: token enviado, mas inválido ou expirado (formato padrão do Nest)
- 404 VIDEO_NOT_FOUND: vídeo inexistente, ou não pronto para quem não é o dono
- 409 VIDEO_NOT_READY: o dono pediu um vídeo que não está `ready`

---

#### GET /videos/:publicId/download (SI-03.12)

**Request headers:**
- Authorization: Bearer {access_token}, optional — identifica o dono

**Response 302:** sem corpo.
- Location: URL assinada no endpoint público, válida por 1 hora, com `Content-Disposition: attachment` e o nome original do arquivo
- Cache-Control: no-store

**Error responses:**
- 401: token enviado, mas inválido ou expirado (formato padrão do Nest)
- 404 VIDEO_NOT_FOUND: vídeo inexistente, ou não pronto para quem não é o dono
- 409 VIDEO_NOT_READY: o dono pediu um vídeo que não está `ready`

### Authorization Matrix

| Endpoint | Anonymous | Authenticated (não dono) | Owner |
|----------|-----------|--------------------------|-------|
| POST /videos | ✗ 401 | ✓ cria no próprio canal | ✓ |
| POST /videos/:publicId/upload/part-urls | ✗ 401 | ✗ 404 | ✓ |
| GET /videos/:publicId/upload/parts | ✗ 401 | ✗ 404 | ✓ |
| POST /videos/:publicId/upload/complete | ✗ 401 | ✗ 404 | ✓ |
| DELETE /videos/:publicId/upload | ✗ 401 | ✗ 404 | ✓ |
| GET /videos/:publicId | só `ready`, senão 404 | só `ready`, senão 404 | ✓ em qualquer status |
| GET /videos/:publicId/stream | só `ready`, senão 404 | só `ready`, senão 404 | só `ready`, senão 409 |
| GET /videos/:publicId/download | só `ready`, senão 404 | só `ready`, senão 404 | só `ready`, senão 409 |

Dono é o usuário cujo canal é o `channel_id` do vídeo. A regra de leitura fica em um único ponto, `VideoAccessPolicy`, usado por consulta, streaming e download; a Fase 04 altera só esse ponto para incluir a visibilidade (per `phase-03-videos/TD-10`).

### Error Catalog

Formato herdado: `{ statusCode, error, message }` (per `phase-02-auth/TD-07`).

| errorCode | HTTP | Trigger |
|-----------|------|---------|
| VALIDATION_ERROR | 400 | Corpo inválido (já existente) |
| INVALID_PART_NUMBER | 400 | Parte acima de `part_count` |
| CHANNEL_NOT_FOUND | 404 | Usuário autenticado sem canal |
| VIDEO_NOT_FOUND | 404 | Vídeo inexistente, ou que o solicitante não pode conhecer |
| UPLOAD_NOT_IN_PROGRESS | 409 | Operação de upload fora de `draft`, ou multipart inexistente |
| UPLOAD_INCOMPLETE | 409 | Conclusão com partes faltando ou tamanho diferente do declarado |
| VIDEO_NOT_READY | 409 | Dono pede streaming ou download antes de `ready` |
| STORAGE_UNAVAILABLE | 503 | Storage sem resposta |

**Códigos de `failure_reason`** (não são respostas HTTP; aparecem na consulta do dono):

| Código | Tipo | Trigger |
|--------|------|---------|
| INVALID_MEDIA | permanente | `ffprobe` não lê o arquivo, ou não há stream de vídeo ou duração |
| UNSUPPORTED_FORMAT | permanente | O formato real não é MP4 nem WebM |
| PROCESSING_FAILED | temporário esgotado | Três tentativas sem sucesso, ou job travado além do limite |

### Events/Messages

Filas do BullMQ (per `phase-03-videos/TD-01`). A API só publica; o consumo acontece no processo do worker (per `phase-03-videos/TD-06`).

#### process-video

**Queue:** `videos`

**Payload:**

```json
{ "videoId": "uuid" }
```

**Producer:** `VideoQueueService`, na API após o commit da conclusão, e na reconciliação (per `phase-03-videos/TD-13`)
**Consumer:** `VideoProcessor`, concorrência 1 (per `phase-03-videos/TD-06`)
**Trigger:** vídeo passou de `draft` para `processing`
**Delivery semantics:** at-least-once, com consumidor idempotente (per `phase-03-videos/TD-12`)
**Job options:** `jobId` igual ao `videoId`; `attempts: 3`; backoff exponencial de 10s; job concluído é removido; job com falha é mantido por 7 dias, para a reconciliação distinguir "esgotado" de "sem job"
**Falhas:** erro permanente não repete; falha definitiva leva o vídeo a `failed`

#### reconcile-videos

**Queue:** `videos-maintenance`

**Payload:** vazio
**Producer:** Job Scheduler do BullMQ, a cada 5 minutos, registrado pelo worker ao iniciar (per `phase-03-videos/TD-13`)
**Consumer:** `VideoMaintenanceProcessor`
**Trigger:** agendamento; considera vídeos em `processing` com `processing_started_at` há mais de 15 minutos
**Delivery semantics:** at-least-once; repetir não altera o resultado

| Situação do job | Ação |
|-----------------|------|
| não existe | publica `process-video` de novo |
| ativo, aguardando ou agendado para nova tentativa | nada |
| esgotou as tentativas | marca `failed` com `PROCESSING_FAILED` |

#### cleanup-abandoned-uploads

**Queue:** `videos-maintenance`

**Payload:** vazio
**Producer:** Job Scheduler do BullMQ, a cada 1 hora, registrado pelo worker ao iniciar (per `phase-03-videos/TD-03`)
**Consumer:** `VideoMaintenanceProcessor`
**Trigger:** agendamento; considera vídeos em `draft` criados há mais de 24 horas
**Delivery semantics:** at-least-once; aborta o multipart, apaga o objeto se existir e remove o rascunho

---

## Dependency Map

```
SI-03.1 (root)
├── SI-03.2 — depends on SI-03.1 (variáveis usadas no Compose)
│   ├── SI-03.4 — depends on SI-03.1 + SI-03.2 (MinIO real)
│   │   └── SI-03.13 — depends on SI-03.2 + SI-03.4 (FFmpeg e URL interna)
│   └── SI-03.5 — depends on SI-03.1 + SI-03.2 (Redis real)
└── SI-03.3 — depends on SI-03.1 (entidade e migration)

SI-03.6 (root, independent)

SI-03.3 + SI-03.4 + SI-03.6
├── SI-03.7 — iniciar upload
│   └── SI-03.8 — partes
│       └── SI-03.9 — depends on SI-03.8 + SI-03.5 (concluir e publicar)
│           └── SI-03.10 — cancelar
└── SI-03.11 — consulta e política de acesso
    └── SI-03.12 — streaming e download

SI-03.3 + SI-03.5 + SI-03.13
└── SI-03.14 — processamento
    └── SI-03.15 — worker no Compose
        └── SI-03.16 — depends on SI-03.15 + SI-03.10 (manutenção)

SI-03.12 + SI-03.16
└── SI-03.17 — fluxo completo e 10GB
    └── SI-03.18 — documentação
```

Ordem linear: SI-03.1 → SI-03.2 → SI-03.3 → SI-03.4 → SI-03.5 → SI-03.6 → SI-03.7 → SI-03.8 → SI-03.9 → SI-03.10 → SI-03.11 → SI-03.12 → SI-03.13 → SI-03.14 → SI-03.15 → SI-03.16 → SI-03.17 → SI-03.18

---

## Deliverables

- [ ] SI-03.1 — Infra: instalar dependências e configurar storage e fila
- [ ] SI-03.2 — Infra: subir MinIO, Redis e FFmpeg no Docker Compose
- [ ] SI-03.3 — Criar entidade Video e migration
- [ ] SI-03.4 — Implementar StorageService
- [ ] SI-03.5 — Implementar publicação na fila de vídeos
- [ ] SI-03.6 — Adicionar autenticação opcional e limite por usuário
- [ ] SI-03.7 — Iniciar upload com pré-cadastro do rascunho
- [ ] SI-03.8 — Assinar e consultar partes do upload
- [ ] SI-03.9 — Concluir upload e disparar o processamento
- [ ] SI-03.10 — Cancelar upload
- [ ] SI-03.11 — Consultar vídeo com regra de acesso única
- [ ] SI-03.12 — Assistir por streaming e baixar o vídeo
- [ ] SI-03.13 — Extrair metadados e gerar thumbnail com FFmpeg
- [ ] SI-03.14 — Processar vídeo em segundo plano
- [ ] SI-03.15 — Subir o worker em container próprio
- [ ] SI-03.16 — Reconciliar vídeos parados e limpar uploads abandonados
- [ ] SI-03.17 — Verificar o fluxo completo e o arquivo de 10GB
- [ ] SI-03.18 — Atualizar contrato OpenAPI e documentação

**Full test suites** (a partir de `nestjs-project/`):

- [ ] Backend tests pass (`docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] E2E tests pass (`docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type/compilation checks pass (`docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`docker compose exec nestjs-api npm run lint`)
- [ ] Project builds successfully (`docker compose exec nestjs-api npm run build`)
