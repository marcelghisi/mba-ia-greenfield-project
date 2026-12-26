# phase-03-videos — Progress

**Status:** completed
**SIs:** 18/18 completed

### SI-03.1 — Infra: instalar dependências e configurar storage e fila
- **Status:** completed
- **Tests:** 11/11 passing em `src/config` (env.validation.integration-spec.ts, swagger.config.spec.ts); `app.e2e-spec.ts` 1/1; `tsc --noEmit` e lint sem erros
- **Observations:**
  - **Dependência fora do plano:** instalado `ioredis@^5.11.1`. O BullMQ 6 não traz mais o cliente Redis (é peer dependency opcional) e não conecta sem ele. A linha 6 conflita com o peer `^5.0.4` do TypeORM 0.3.
  - Prova extra, com Redis temporário: um job foi publicado e consumido dentro do Jest, que encerrou sozinho com fila, eventos e worker fechados no `finally`. O BullMQ recusa `jobId` só de números; o `videoId` é UUID, então não é afetado.
  - `npm audit` aponta 108 vulnerabilidades no projeto; nenhuma nas bibliotecas novas. Fora do escopo.

### SI-03.2 — Infra: subir MinIO, Redis e FFmpeg no Docker Compose
- **Status:** completed
- **Tests:** no tests (infra); critérios conferidos por comando: 5 serviços no ar, Redis `PONG`, MinIO 200, `ffprobe` 5.1.9 no container da API; `app.e2e-spec.ts` 1/1
- **Observations:**
  - Persistência provada removendo e recriando só os containers `minio` e `redis`: os dados continuaram. O `docker compose down` completo não foi executado, porque o serviço `db` não tem volume nomeado e o banco local seria perdido.
  - Fora do escopo: dar um volume nomeado ao serviço `db`.
  - Sem `.env`, os comandos do Compose falham pedindo para copiar o `.env.example`.
  - A porta do Redis não é publicada na máquina; só os containers o acessam.

### SI-03.3 — Criar entidade Video e migration
- **Status:** completed
- **Tests:** suíte completa 156/156 e E2E 52/52, incluindo video.entity.integration-spec.ts (6), videos.module.spec.ts (1) e migrations.integration-spec.ts (3); `tsc --noEmit` e lint sem erros
- **Observations:**
  - Migration `CreateVideos1798246398350` gerada pela CLI e provada com `migration:run`, `migration:revert` e `migration:run`.
  - Dez arquivos de teste das Fases 01 e 02 receberam `Video` na lista de entidades: a relação em `Channel` exige isso. Nenhuma verificação deles mudou.

### SI-03.4 — Implementar StorageService
- **Status:** completed
- **Tests:** suíte completa 172/172 e E2E 52/52, incluindo storage.service.integration-spec.ts (10, contra o MinIO real), storage.service.spec.ts (5) e storage.module.spec.ts (1); `tsc --noEmit` e lint sem erros
- **Observations:**
  - `paginateListParts` sozinho entra em laço infinito com o MinIO, que devolve `NextPartNumberMarker` "0" na última página. `listParts` para quando `IsTruncated` é falso; o trecho de `library-refs.md` não tem essa parada.
  - A listagem com mais de uma página não tem teste automatizado; o limite de 10GiB em partes de 16MiB dá 640 partes, abaixo das 1000 de uma página.
  - Respostas 5xx do storage também viram `STORAGE_UNAVAILABLE`, além das falhas de conexão previstas no plano.
  - Tempos limite acrescentados: 3s para conectar e 60s por requisição. O padrão do SDK é esperar sem limite.
  - `StorageModule` ainda não é importado por nenhum módulo; isso ocorre nos próximos passos.

### SI-03.5 — Implementar publicação na fila de vídeos
- **Status:** completed
- **Tests:** suíte completa 180/180 e E2E 52/52, incluindo video-queue.service.integration-spec.ts (7, contra o Redis real), queue.module.spec.ts (1) e videos.module.spec.ts (1); `tsc --noEmit` e lint sem erros
- **Observations:**
  - A falha rápida usa um limite de 3s na publicação, e não `enableOfflineQueue: false`: a documentação do BullMQ avisa que essa opção não cobre um Redis já fora do ar quando a fila é criada.
  - Depois do limite, a publicação ainda pode chegar ao Redis quando ele voltar; o `jobId` impede duplicidade.
  - O Redis fora do ar é simulado com uma porta fechada. O container `redis` não foi parado.
  - `QueueModule` é importado por `VideosModule`, e a API passa a abrir conexão com o Redis ao iniciar.

### SI-03.6 — Adicionar autenticação opcional e limite por usuário
- **Status:** completed
- **Tests:** suíte completa 189/189 e E2E 52/52, incluindo jwt-auth.guard.spec.ts (10), user-or-ip.tracker.spec.ts (2) e video-throttle.decorator.spec.ts (2); `tsc --noEmit` e lint sem erros
- **Observations:**
  - `video-throttle.decorator.spec.ts` não estava no plano: usa os dois guards reais para provar que o limite por usuário está ligado na ordem certa e que as demais rotas seguem no limite por IP.
  - Em rota com autenticação opcional, qualquer cabeçalho `Authorization` que não seja um Bearer válido recebe 401.
  - Requisição com token inválido recebe 401 antes do `ThrottlerGuard` e não conta no limite. Já era assim nas rotas protegidas da Fase 02.

### SI-03.7 — Iniciar upload com pré-cadastro do rascunho
- **Status:** completed
- **Tests:** suíte completa 204/204 e E2E 59/59, incluindo os 7 cenários de videos-start-upload.e2e-spec.ts; `tsc --noEmit` e lint sem erros
- **Observations:**
  - Fora dos testes, `POST /videos` só funciona depois que os buckets existirem; pelo plano, quem os cria é o worker, ao iniciar (SI-03.13).
  - A verificação de violação de unicidade saiu de `ChannelsService` para `src/common/database/pg-errors.util.ts`, para ser usada também na colisão de `public_id`.
  - `test/support/videos-e2e-app.ts` reúne a preparação dos testes E2E de vídeo e será usado pelos próximos roteiros.
  - Todas as exceções do Error Catalog foram criadas; cinco ainda não têm uso até os próximos passos.

### SI-03.8 — Assinar e consultar partes do upload
- **Status:** completed
- **Tests:** suíte completa 217/217 e E2E 66/66, incluindo os 7 cenários de videos-upload-parts.e2e-spec.ts; `tsc --noEmit` e lint sem erros
- **Observations:**
  - A URL assinada não limita o tamanho da parte enviada; o tamanho total é conferido na conclusão (SI-03.9).
  - Um rascunho sem `upload_id` também responde `UPLOAD_NOT_IN_PROGRESS`.
  - `videos-start-upload.e2e-spec.ts` passou a usar os auxiliares comuns de `test/support/videos-e2e-app.ts`; os cenários não mudaram.

### SI-03.9 — Concluir upload e disparar o processamento
- **Status:** completed
- **Tests:** suíte completa 226/226 e E2E 73/73, incluindo os 7 cenários de videos-complete-upload.e2e-spec.ts; `tsc --noEmit` e lint sem erros
- **Observations:**
  - A conferência exige o tamanho exato de cada parte (16MiB, e o restante na última), e não só a soma: partes de tamanhos trocados somariam certo, mas o storage as recusaria com erro.
  - Com o Redis fora do ar, a conclusão leva cerca de 3s, que é o limite da publicação, e responde 202.
  - Vídeo que perdeu a mensagem só volta à fila com a reconciliação, que chega com o worker de manutenção.

### SI-03.10 — Cancelar upload
- **Status:** completed
- **Tests:** suíte completa 230/230 e E2E 77/77, incluindo os 4 cenários de videos-cancel-upload.e2e-spec.ts; `tsc --noEmit` e lint sem erros
- **Observations:**
  - A trava da linha foi provada por remoção: sem ela, os dois testes de corrida falham. A primeira versão do teste passava mesmo sem a trava e foi reforçada.
  - Se o cancelamento vence a corrida, a conclusão responde 404 ou 409; se perde, o cancelamento responde 409.
  - Se o storage falhar no meio do cancelamento, o rascunho permanece e a chamada pode ser repetida.
  - `discardDraft(videoId)` é a rotina que a limpeza de SI-03.16 vai reutilizar.

### SI-03.11 — Consultar vídeo com regra de acesso única
- **Status:** completed
- **Tests:** suíte completa 240/240 e E2E 83/83, incluindo os 6 cenários de videos-get.e2e-spec.ts; `tsc --noEmit` e lint sem erros
- **Observations:**
  - Contradição do plano: o critério diz que nenhuma resposta contém o `id` interno nem a chave do storage, mas a URL assinada da thumbnail leva a chave `{videoId}/thumbnail.jpg`, definida na TD-04. O teste exige que nenhum outro valor contenha o `id`. O `id` não é aceito por nenhuma rota, e os buckets são privados.
  - As URLs assinadas de partes (SI-03.8) também levam o `id`, mas só o dono as recebe.
  - A montagem da URL do vídeo foi extraída para `video-url.util.ts`, usada também ao iniciar o upload.

### SI-03.12 — Assistir por streaming e baixar o vídeo
- **Status:** completed
- **Tests:** suíte completa 260/260 e E2E 88/88, incluindo os 5 cenários de videos-playback.e2e-spec.ts; `tsc --noEmit` e lint sem erros
- **Observations:**
  - O nome do arquivo no download vai em duas formas: uma ASCII segura e outra codificada com o nome exato. Quebras de linha e outros caracteres de controle viram `_`.
  - O redirecionamento é montado sem o corpo de texto que o Express acrescentaria, como pede o contrato.
  - Nos testes, o endpoint público é o mesmo do interno; a assinatura com um host público diferente é coberta em SI-03.4.
  - A reprodução em um navegador real não foi testada.

### SI-03.13 — Extrair metadados e gerar thumbnail com FFmpeg
- **Status:** completed
- **Tests:** suíte completa 309/309 e E2E 88/88; `tsc --noEmit` e lint sem erros
- **Observations:**
  - Segurança: sem restrição, o FFmpeg abre endereços escritos em uma playlist renomeada para `.mp4` (SSRF). Só os formatos MP4/MOV e WebM/MKV e os protocolos HTTP(S) são aceitos. A proteção foi provada por remoção.
  - Uma conexão perdida no meio da leitura também aparece como "Invalid data found", e o `ffmpeg` pode sair com sucesso e sem imagem. Os dois casos são tratados como temporários.
  - Vídeos girados pelo celular têm largura e altura trocadas, para refletir como são exibidos.
  - Limitação: um WebM sem duração no cabeçalho, comum em gravações feitas pelo navegador, vira `INVALID_MEDIA`, como define o Error Catalog.
  - Limitação: um MKV com codecs de WebM é aceito, porque o `ffprobe` não informa a diferença.
  - Os testes leem de um servidor HTTP local; a leitura pelo MinIO será coberta em SI-03.14.

### SI-03.14 — Processar vídeo em segundo plano
- **Status:** completed
- **Tests:** suíte completa 324/324 e E2E 88/88; `tsc --noEmit` e lint sem erros
- **Observations:**
  - O erro permanente é gravado no banco antes de o job falhar, para o motivo não se perder se o worker cair em seguida.
  - A falha definitiva é reconhecida pelo `finishedOn` do job, que cobre erro permanente, tentativas esgotadas e job travado.
  - Se o banco estiver fora ao marcar `failed`, o vídeo fica em `processing` até a reconciliação de SI-03.16.
  - Os testes de repetição usam espera de 20ms; os 10s reais são conferidos em `VideoQueueService`. O job travado é simulado com a marca que o BullMQ grava, sem derrubar um worker de verdade; isso fica para SI-03.15.

### SI-03.15 — Subir o worker em container próprio
- **Status:** completed
- **Tests:** suíte completa 326/326 com o worker ligado e E2E 88/88 com ele parado; `tsc --noEmit` e lint sem erros. No container real: vídeo processado, recuperado após morte forçada (SIGKILL) e concluído durante um encerramento normal
- **Observations:**
  - Os scripts do worker usam `exec`: sem ele, o `npm` encerrava o `sh` e o Node morria no meio do vídeo. O `compose.yaml` ganhou `stop_grace_period: 1m`, que não estava no plano, porque o Docker matava o worker antes de ele terminar.
  - O container do worker sai com código 1 no encerramento normal. É o `npm` repassando o sinal; o vídeo termina antes.
  - A conexão com o banco foi extraída de `AppModule` para `DatabaseModule`, usada também pelo worker.
  - Em um clone sem `npm install`, o comando sai com erro 127 e `restart: unless-stopped` tenta de novo. O fluxo completo de um clone novo não foi executado.
  - O worker não recarrega sozinho quando o código muda: usar `docker compose restart video-worker`.
  - Os testes e o worker compartilham o banco. Isso não afeta a fila, que tem prefixo próprio, mas a reconciliação de SI-03.16 vai ler a mesma tabela.

### SI-03.16 — Reconciliar vídeos parados e limpar uploads abandonados
- **Status:** completed
- **Tests:** suíte completa 336/336 e E2E 88/88; `tsc --noEmit` e lint sem erros. No container real: um vídeo travado foi reprocessado, um rascunho de 25 horas foi removido, e há 2 agendamentos após reiniciar
- **Observations:**
  - A rotina que remove rascunhos saiu de `VideoUploadService` para `VideoDraftsService`, usada pelo cancelamento e pela limpeza. Assim o worker não carrega canais nem configurações da API.
  - Um vídeo que espera em uma fila longa por mais de 15 minutos não é alterado: quem decide é a situação do job, não só o tempo.
  - Os testes usam o mesmo banco do worker. Rodar a suíte com o `video-worker` parado, para ele não mexer nos vídeos dos testes. Um banco só para testes fica como tarefa separada.

### SI-03.17 — Verificar o fluxo completo e o arquivo de 10GB
- **Status:** completed
- **Tests:** suíte completa 336/336 e E2E 89/89, incluindo videos-flow.e2e-spec.ts; `tsc --noEmit` e lint sem erros. Verificação de arquivo grande executada com `scripts/verify-large-upload.sh`
- **Observations:**
  - Medições em 2026-12-26, tudo na mesma máquina (sem a rede de um usuário real), 4 partes em paralelo:

    | Arquivo | Partes | Envio | Processamento | Memória da API (início → pico) | Resposta mais lenta da API |
    |---|---|---|---|---|---|
    | 9,96 GiB | 638 | 8,2s | ready em 1,5s | 185 → 234 MiB | 23 ms |
    | 9,96 GiB (repetição) | 638 | 8,0s | ready em 1,5s | 186 → 233 MiB | 10 ms |
    | 5000 MiB | 313 | 3,9s | ready em 1,5s | 185 → 210 MiB | 8 ms |
    | 2500 MiB | 157 | 2,3s | ready em 1,5s | 185 → 199 MiB | 40 ms |
    | 1000 MiB | 63 | 0,7s | ready em 1,5s | 181 → 201 MiB | 4 ms |

  - O FFmpeg leu o arquivo de 9,96 GiB pela URL sem baixá-lo; não foi preciso rever a TD-07.
  - A memória da API sobe algumas dezenas de MiB com o número de requisições, e não com os bytes do arquivo, que não passam por ela.
  - 1,5s é o intervalo da consulta de status, então o processamento pode ter sido mais rápido.
  - O vídeo é um trecho curto repetido, com quadros-chave frequentes. Um arquivo com poucos quadros-chave pode demorar mais na thumbnail.
  - Depois de apagar arquivos, o MinIO os mantém em uma lixeira interna e libera o espaço em segundo plano.

### SI-03.18 — Atualizar contrato OpenAPI e documentação
- **Status:** completed
- **Tests:** suíte completa 345/345 e E2E 89/89; `tsc --noEmit`, lint e build sem erros
- **Observations:**
  - `openapi:export` passou a compilar antes de exportar. Pelo `ts-node`, o plugin do Swagger não roda e todos os DTOs saíam sem campos, inclusive os de autenticação da Fase 02.
  - As respostas 401 e 429 das rotas de vídeo não apontavam para o `ApiErrorEnvelope`; o novo teste de contrato encontrou a falha, corrigida nos dois controllers.
  - Lacuna anterior à fase, registrada no `CLAUDE.md` do backend: o 401 do guard global e o 429 são respostas padrão do NestJS, sem o campo `error`. Corrigir muda a API de autenticação; fica como tarefa separada.
  - O `README.md` também foi atualizado, embora não estivesse no plano, porque ainda descrevia a fase como planejada e não citava o `.env`.
  - Clone novo verificado seguindo o `CLAUDE.md`, com containers isolados e sem publicar portas: instalação, migrations, worker, MinIO, Redis, `start:dev` e um vídeo de 60 MiB até `ready`.
  - Os exemplos do `api.http` não foram executados em um cliente REST; as mesmas rotas são cobertas pelos testes E2E.
