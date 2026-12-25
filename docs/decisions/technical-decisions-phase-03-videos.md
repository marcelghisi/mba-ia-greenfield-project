---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-25
scope_description: "Backend de upload e processamento de vídeos: fila, upload de até 10GB direto ao storage com retomada, buckets e chaves, worker FFmpeg, URL única, streaming e download, ciclo de status, retry e idempotência."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — recebe o módulo de vídeos, a integração com o storage, a publicação na fila e o worker. Todas as TDs deste documento se aplicam a ele.
- `next-frontend/` — frontend fora do escopo desta fase; nenhuma TD de escopo `Frontend`. As TDs `Cross-layer` fixam contratos que o frontend consumirá depois (upload, URL do vídeo, reprodução), sem implementar telas.

**Restrições herdadas (não reabertas):** storage S3-compatível com MinIO local; PostgreSQL 17 e TypeORM 0.3; configuração com `registerAs` + Joi (`phase-01-configuracao-base/TD-01..TD-04`); guard JWT global com `@Public()` e filtro de exceções de domínio (`phase-02-auth/TD-02`, `phase-02-auth/TD-07`); OpenAPI gerado por `@nestjs/swagger` (`openapi-docs-nestjs/TD-01`).

**Base verificada:** NestJS 11.1.16, TypeORM 0.3.28, TypeScript 5.9.3, Jest 30 em CommonJS, Node 25.6.0 (Debian 12, arm64). Os itens marcados com **[testado]** foram executados em 2026-12-25 em containers descartáveis, com essas versões; as demais afirmações vêm da documentação listada em [Fontes](#fontes).

---

## TD-01: Tecnologia de fila

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** O processamento é pesado e precisa sair do ciclo da requisição. O volume é baixo (um job por vídeo) e os jobs são longos, então vazão não é critério: importam detecção de worker morto, retry, operação simples e integração com NestJS e Jest. O Compose tem PostgreSQL, mas não tem Redis nem broker. O diagrama de arquitetura prevê a fila como container próprio, ainda "TBD".

**Options:**

### Option A: BullMQ + Redis
- Jobs no Redis, com `Queue` e `Worker` integrados pelo módulo oficial `@nestjs/bullmq`. O worker renova um lock enquanto processa; se morrer, o job volta à fila.
- **Pros:** Módulo oficial do Nest, já citado como padrão nas skills do projeto. Funciona no Jest atual sem configuração **[testado: `bullmq` 6.9.1 + `@nestjs/bullmq` 11.0.5]**. Retry com backoff e `jobId` único para deduplicar **[testado]**. Corresponde ao container de fila do diagrama.
- **Cons:** Acrescenta o Redis ao Compose, com persistência a configurar. Gravar no PostgreSQL e publicar no Redis não é atômico (tratado na TD-13). `@nestjs/bullmq` 12 é ESM; é preciso fixar a linha 11.

### Option B: pg-boss (fila no PostgreSQL)
- Jobs em tabelas do PostgreSQL que já existe. `send()` aceita a transação corrente, então o status do vídeo e o job são gravados juntos.
- **Pros:** Nenhum serviço novo. Publicação atômica: um rollback desfaz também o job **[testado com TypeORM]**. Retry, dead letter e heartbeat nativos **[testado: retry e dead letter]**.
- **Cons:** Só ESM: quebra no Jest atual e exige `transformIgnorePatterns` **[testado: com o ajuste, passa]**. Sem módulo oficial do Nest, então o wrapper é nosso. Fila e dados dividem o mesmo banco.

### Option C: RabbitMQ
- Broker AMQP dedicado, com filas quorum, ack manual e dead letter exchange.
- **Pros:** Broker maduro e independente de linguagem, útil se o worker deixar de ser Node. Roteamento flexível.
- **Cons:** Serviço novo e o mais complexo de operar. Filas quorum têm timeout de ack de 30 minutos por padrão, que um vídeo longo pode exceder. Retry com atraso exige montar topologia. Também não é atômico com o PostgreSQL.

### Option D: BullMQ com backend PostgreSQL
- Mesma API da opção A, com jobs no PostgreSQL, via `createPostgresBackend`.
- **Pros:** Nenhum serviço novo, com a API do BullMQ. Funciona no PostgreSQL 17 **[testado]**.
- **Cons:** Recurso novo (v6.0.0, 30/07/2026), com pouco histórico. Não encontrei documentação de publicação dentro de uma transação da aplicação, então não traz a principal vantagem da opção B. A integração com `@nestjs/bullmq` não foi verificada.

**Recommendation:** **Option A (BullMQ + Redis)** — tem integração oficial com o Nest, funciona no Jest do projeto sem exceções e segue o diagrama de arquitetura. O preço é operar o Redis e tratar a publicação não atômica (TD-13). A opção B é uma alternativa forte e tecnicamente mais simples em consistência; prefira-a se evitar um serviço novo pesar mais que o módulo oficial.

**Decision:** A (BullMQ + Redis)
**Libraries:** bullmq, @nestjs/bullmq

---

## TD-02: Protocolo de upload de até 10GB

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload"

**Context:** O arquivo não pode passar pela API e o envio precisa ser retomável. Um PUT único no S3 aceita até 5GB, então 10GB exige multipart (até 10.000 partes, de 5MiB a 5GiB, exceto a última). O protocolo define os endpoints do backend e, depois, o código do cliente. Em todas as opções, iniciar o upload cria o vídeo como rascunho.

**Options:**

### Option A: Multipart S3 com URLs pré-assinadas
- A API cria o rascunho e o multipart upload e assina URLs por parte, sob demanda. O cliente envia as partes direto ao storage. Para retomar, consulta quais partes já chegaram (`ListParts`) e pede URLs só das que faltam.
- **Backend:** endpoints de iniciar, assinar partes, consultar partes, concluir e abortar. **Frontend:** fatia o arquivo e controla paralelismo e reenvio.
- **Pros:** Nenhum byte do arquivo passa pela API. Usa só S3 padrão, sem serviço extra. Retomada **[testado: `ListParts` devolve as partes após interrupção]**.
- **Cons:** Mais endpoints e estado (`uploadId`). A lógica de fatiar e retomar fica no cliente.

### Option B: tus com servidor dedicado (tusd)
- Container `tusd` recebe o upload pelo protocolo tus e grava no S3. A API autoriza e é avisada por hooks HTTP.
- **Backend:** endpoints para os hooks `pre-create` e `post-finish`. **Frontend:** cliente tus pronto.
- **Pros:** Protocolo aberto, feito para retomada, com clientes prontos.
- **Cons:** Mais um serviço, e todos os bytes passam por ele. A autenticação precisa ser refeita nos hooks. O store S3 grava objetos auxiliares.

### Option C: Credenciais temporárias (STS)
- A API emite credenciais de curta duração, restritas a uma chave, e o cliente faz o multipart com um SDK S3.
- **Backend:** só emitir credenciais e concluir. **Frontend:** carrega um SDK S3.
- **Pros:** Menos chamadas à API durante o envio; o SDK cuida das partes.
- **Cons:** Credencial no navegador é mais ampla que uma URL por parte. Políticas STS variam entre MinIO e outros provedores. Acopla o cliente ao S3.

**Recommendation:** **Option A (multipart com URLs pré-assinadas)** — atende aos 10GB e à retomada só com o storage já definido, com a permissão mais restrita. Parâmetros sugeridos: partes de 16MiB (640 partes para 10GiB), URLs de parte válidas por 1 hora e renováveis, tamanho declarado limitado a 10GiB no início e conferido na conclusão. Se o cliente AWS SDK v3 for escolhido (TD-05), usar `requestChecksumCalculation: 'WHEN_REQUIRED'`: por padrão ele inclui um checksum CRC32 na URL assinada antes de conhecer o conteúdo **[testado: o parâmetro aparece na URL; o MinIO aceitou, outro provedor pode recusar]**.

**Decision:** A (Multipart S3 com URLs pré-assinadas)

**Revisions:**
- 2026-12-25 — URLs das partes são pedidas em lotes de até 100, e as rotas de vídeo têm limites próprios: 60 requisições/min por rota e IP, e 120/min em streaming. Rationale: o `ThrottlerGuard` global permite 10/min por rota e IP, o que bloquearia 640 partes pedidas uma a uma, a consulta de status e o player.
- 2026-12-26 — Os limites das rotas de vídeo contam por usuário autenticado, com IP só para anônimos; os valores continuam 60/min e 120/min em streaming. Rationale: no BFF estrito (`phase-02-auth-frontend/TD-01`) todos chegam com o IP do servidor Next.js e dividiriam o mesmo limite. Pendência para a fase do frontend: o BFF repassar o IP real dos anônimos, e a API confiar nesse cabeçalho só quando vier dele.

---

## TD-03: Conclusão do upload e uploads abandonados

**Scope:** Backend

**Capability:** Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** Depende da TD-02. É preciso saber quando o arquivo está completo para disparar o processamento, e o que fazer com quem começa e não termina. O MinIO testado descarta multiparts incompletos após 24h por padrão (`stale_uploads_expiry`), o que também limita a janela de retomada, e rejeitou a regra de lifecycle `AbortIncompleteMultipartUpload`, que existe no S3 da AWS **[testado]**.

**Options:**

### Option A: Cliente chama "concluir", API valida, limpeza agendada
- O cliente chama o endpoint de conclusão. A API lista as partes no storage, completa o multipart, confere existência e tamanho do objeto e publica o job. Uma tarefa periódica aborta uploads vencidos e trata o rascunho.
- **Pros:** Fluxo explícito, com erro devolvido na hora ao cliente. Fácil de testar. Não depende de recurso específico do storage. A API decide pelo que está no storage, não pelo que o cliente diz.
- **Cons:** Se o cliente enviar tudo e sumir antes de concluir, o upload fica pendente até ele voltar ou vencer. Repetir a conclusão no storage dá `NoSuchUpload` **[testado]**, então a API precisa tratar a chamada repetida.

### Option B: Evento do storage
- O storage notifica a criação do objeto (webhook ou fila) e isso dispara o processamento.
- **Pros:** Dispara mesmo se o cliente sumir depois de completar o multipart. Desacopla a API da conclusão.
- **Cons:** Alguém ainda precisa completar o multipart, então o endpoint continua existindo. Configuração de eventos difere entre MinIO e AWS. Exige autenticar e deduplicar eventos.

### Option C: Varredura periódica
- Uma tarefa procura no storage uploads com todas as partes e os conclui.
- **Pros:** Não depende do cliente nem de eventos.
- **Cons:** Atraso até a próxima varredura. Listagens frequentes no storage. Exige conhecer de antemão o total de partes.

**Recommendation:** **Option A (conclusão pelo cliente com validação e limpeza agendada)** — a opção B não elimina o endpoint de conclusão e acrescenta configuração específica do provedor. Sugestão: janela de retomada de 24h, igual ao padrão do MinIO; depois dela, abortar o multipart e remover o rascunho que nunca recebeu o arquivo completo.

**Decision:** A (Conclusão pelo cliente, com validação e limpeza agendada)

**Revisions:**
- 2026-12-25 — A limpeza roda no processo do worker, pelo Job Scheduler do BullMQ, em uma fila de manutenção separada da fila de vídeos. Rationale: faltava definir quem executa a tarefa. O agendador dispensa biblioteca nova, e a fila separada evita que a limpeza espere um vídeo longo, já que a concorrência é 1.

---

## TD-04: Organização de buckets e chaves

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** Vídeos e thumbnails têm perfis diferentes: vídeo é grande e tem acesso controlado; thumbnail é pequeno e aparecerá em listagens. A organização afeta permissões, limpeza e o custo futuro. As chaves também precisam ser previsíveis para o reprocessamento sobrescrever em vez de duplicar (TD-12).

**Options:**

### Option A: Dois buckets privados, chaves por ID do vídeo
- `videos` e `thumbnails`, com chaves como `{videoId}/original` e `{videoId}/thumbnail.jpg`. Tudo é acessado por URL assinada.
- **Pros:** Permissões, retenção e ciclo de vida separados por tipo. Nada exposto por engano. O thumbnail pode virar público depois só mudando a política do bucket.
- **Cons:** Dois buckets para criar e configurar. Thumbnails em listagens exigem assinar várias URLs.

### Option B: Vídeos privados, thumbnails públicos
- Como a opção A, mas com leitura anônima no bucket de thumbnails.
- **Pros:** URL de thumbnail fixa e cacheável, sem assinatura.
- **Cons:** Expõe thumbnails de vídeos não publicados a quem tiver o ID; na Fase 04 isso conflita com rascunhos.

### Option C: Um bucket com prefixos
- `videos/{videoId}/...` e `thumbnails/{videoId}/...` no mesmo bucket.
- **Pros:** Uma configuração só.
- **Cons:** Permissões e regras de ciclo de vida passam a depender de prefixo, mais fáceis de errar.

**Recommendation:** **Option A (dois buckets privados)** — separa os perfis sem expor nada antes de existir o conceito de publicação (Fase 04). O nome original do arquivo fica só no banco, nunca na chave, para evitar colisões e caracteres problemáticos.

**Decision:** A (Dois buckets privados, chaves por ID do vídeo)

---

## TD-05: Cliente S3 e endpoint das URLs assinadas

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de armazenamento de arquivos (vídeos e thumbnails)", "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Reprodução via streaming (sem necessidade de download completo)"

**Context:** O host faz parte da assinatura: trocá-lo depois de assinar resulta em 403 **[testado]**. Dentro do Compose o storage atende por `minio`, nome que o navegador não resolve. Assinar com o host interno gera URLs inúteis para o cliente. A escolha define variáveis usadas no schema Joi, no `compose.yaml` e no `.env.example`.

**Options:**

### Option A: AWS SDK v3 com dois endpoints (interno e público)
- Um cliente com o endpoint interno, para operações da API e do worker, e outro com o endpoint público, usado só para assinar URLs do cliente.
- **Pros:** Assinar não faz chamada de rede, então o endpoint público não precisa ser acessível pela API. Vale igual em produção (endpoint interno e domínio público). SDK em CommonJS, compatível com o Jest. URL assinada para um segundo host funciona **[testado]**.
- **Cons:** Duas variáveis de endpoint, e usar o cliente errado é um erro possível. Testes dentro do container precisam apontar o endpoint público para um host que eles alcancem.

### Option B: AWS SDK v3 com um endpoint único resolvível dos dois lados
- O mesmo nome funciona no host e nos containers, por exemplo editando o `hosts` da máquina.
- **Pros:** Um cliente e uma variável.
- **Cons:** Exige configuração manual em cada máquina, inclusive a do avaliador. Quebra o "sobe só com `docker compose up`".

### Option C: SDK `minio` com dois endpoints
- Como a opção A, usando a biblioteca `minio`.
- **Pros:** API menor e mais simples para operações comuns.
- **Cons:** Assinar partes de multipart usa um método genérico, menos tipado. Prende o código a uma biblioteca do ecossistema MinIO, cujo projeto comunitário foi arquivado.

**Recommendation:** **Option A (AWS SDK v3 com dois endpoints)** — resolve o problema do host sem configuração manual e mantém o código portável entre provedores S3. Observação sobre a imagem local: `minio/minio` não está mais acessível no Docker Hub nem no Quay; `cgr.dev/chainguard/minio` funcionou em arm64 e também publica amd64 **[testado: release 2026-12-21]**. Fixar pelo digest, porque só a tag `latest` foi verificada.

**Decision:** A (AWS SDK v3 com dois endpoints, interno e público)
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

---

## TD-06: Como o worker roda

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de processamento em segundo plano (filas)", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** FFmpeg consome muita CPU e não pode competir com as requisições. O worker precisa de acesso a banco, storage, fila e às entidades existentes, e deve subir com o `docker compose`. O diagrama já prevê um container "Video Worker".

**Options:**

### Option A: Mesmo código, processo e container separados
- Um segundo entrypoint no `nestjs-project` (`NestFactory.createApplicationContext`) sobe só os módulos do worker, em um serviço próprio do Compose.
- **Pros:** Reaproveita entidades, configuração e serviços. Isola CPU e falhas da API. Escala de forma independente. FFmpeg instalado só na imagem do worker.
- **Cons:** Mais um serviço e um entrypoint. API e worker precisam ser implantados em versões compatíveis. Testes que usam FFmpeg precisam rodar onde ele existe.

### Option B: Worker dentro do processo da API
- O processador é registrado na própria API, que chama o FFmpeg como processo filho.
- **Pros:** Nenhum serviço novo.
- **Cons:** FFmpeg disputa CPU e memória com a API. Reiniciar a API interrompe processamentos. Contraria o diagrama e o objetivo de não impactar a performance.

### Option C: Subprojeto separado
- Um novo projeto no monorepo só para o worker.
- **Pros:** Isolamento total de dependências.
- **Cons:** Duplica entidades e configuração, ou exige criar pacotes compartilhados. Custo alto para um único tipo de job.

**Recommendation:** **Option A (mesmo código, container separado)** — entrega o isolamento de CPU sem duplicar o domínio. O serviço da API continua sem iniciar o servidor sozinho, como pede o `CLAUDE.md` do backend, mas o worker deve iniciar com o `docker compose up`, porque o desafio exige que ele suba de verdade. Concorrência inicial de 1 vídeo por worker.

**Decision:** A (Mesmo código, processo e container separados)

**Revisions:**
- 2026-12-26 — A imagem de desenvolvimento, com FFmpeg, é a mesma para a API e o worker, que continuam em containers separados. Rationale: os testes de integração do processamento usam o FFmpeg real, e `npm test` roda no container da API. Substitui a ideia de instalar o FFmpeg só na imagem do worker.

---

## TD-07: Extração de metadados e geração de thumbnail

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** Depende da TD-06. Falta decidir como o FFmpeg acessa um arquivo de até 10GB. O pacote `fluent-ffmpeg`, usado em muitos tutoriais, está marcado como descontinuado no npm e por isso não é opção. O FFmpeg do Debian 12 (5.1) atende.

**Options:**

### Option A: `ffprobe`/`ffmpeg` lendo a URL assinada interna
- O worker chama os binários com `child_process.spawn`, passando uma URL assinada do endpoint interno. Eles leem só os trechos necessários, por requisições `Range`.
- **Pros:** Não ocupa disco com 10GB. Rápido, porque pega só o cabeçalho e um frame **[testado com MP4 de 15MB e índice no fim: 41ms para metadados, 68ms para thumbnail; não testado com 10GB]**. Sem dependência npm.
- **Cons:** Depende da rede durante a leitura. Alguns arquivos podem exigir leituras maiores. A URL precisa valer por todo o processamento.

### Option B: Baixar o arquivo e processar localmente
- O worker baixa o objeto para um diretório temporário, processa e apaga.
- **Pros:** Leitura local previsível, inclusive com arquivos mal estruturados. Prepara para transcodificação futura.
- **Cons:** Até 10GB de disco por job e o tempo de download, para extrair poucos dados. Exige limpeza garantida, mesmo em caso de queda.

### Option C: Extração em um serviço HTTP de mídia dedicado
- Um container expõe FFmpeg por HTTP e o worker o chama.
- **Pros:** Isola o FFmpeg do código Node.
- **Cons:** Mais um serviço para manter, com autenticação e timeouts próprios, sem ganho nesta fase.

**Recommendation:** **Option A (leitura pela URL assinada)** — nesta fase só precisamos do cabeçalho e de um frame, e baixar 10GB para isso desperdiça disco e tempo. Sugestões: timeout por comando; thumbnail JPEG com 640px de largura, no frame a 10% da duração; guardar em colunas a duração, a largura, a altura e os codecs. Se `ffprobe` não encontrar um stream de vídeo, o erro é permanente (TD-12) **[testado: arquivo inválido termina com código 1]**.

**Decision:** A (`ffprobe`/`ffmpeg` lendo a URL assinada interna)

---

## TD-08: Identificador da URL única

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** O plano pede uma URL "curta e única que nunca conflite". O identificador aparece nas rotas da API e, depois, nas URLs do frontend, e não deve mudar quando o título mudar. Ele também influencia a privacidade dos vídeos antes da publicação (TD-10).

**Options:**

### Option A: ID público aleatório de 11 caracteres, gerado com `crypto`
- Coluna `public_id` com 8 bytes aleatórios em base64url, índice único e nova tentativa em caso de colisão. O UUID continua como chave primária interna.
- **Backend:** gera e resolve o ID. **Frontend:** usa o ID como texto opaco.
- **Pros:** Curto, no estilo do YouTube. 64 bits aleatórios, difícil de adivinhar. O índice único garante que não há conflito. Sem dependência nova.
- **Cons:** Um segundo identificador por vídeo. Pode conter `-` e `_`.

### Option B: `nanoid`
- Mesma ideia, com a biblioteca `nanoid`.
- **Backend:** gera o ID pela biblioteca. **Frontend:** igual à opção A.
- **Pros:** API pronta, com alfabeto e tamanho configuráveis.
- **Cons:** A versão 6 é só ESM e quebra no Jest atual sem ajuste **[testado]**; também não declara suporte ao Node 25. Dependência para poucas linhas de código.

### Option C: UUID da chave primária na URL
- A URL usa o próprio `id` do vídeo.
- **Backend:** nenhuma coluna extra. **Frontend:** URLs longas.
- **Pros:** O mais simples; unicidade já garantida.
- **Cons:** 36 caracteres, contra o pedido de URL curta. Expõe o ID interno.

### Option D: Sequencial codificado (Sqids)
- Um número sequencial codificado em texto curto.
- **Backend:** exige coluna sequencial. **Frontend:** igual à opção A.
- **Pros:** Muito curto e sem colisão por construção.
- **Cons:** Pode ser decodificado, permitindo enumerar vídeos e estimar o volume. Dependência nova.

**Recommendation:** **Option A (11 caracteres com `crypto`)** — curto, imprevisível e sem dependência. A garantia de "nunca conflitar" vem do índice único com nova tentativa, não da probabilidade; é o mesmo princípio já usado no nickname do canal.

**Decision:** A (ID público aleatório de 11 caracteres, gerado com `crypto`)

---

## TD-09: Streaming e download

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** O vídeo deve começar sem baixar tudo e permitir avançar. O diagrama mostra o frontend lendo direto do storage. Não há transcodificação no plano, então o arquivo reproduzido é o enviado.

**Options:**

### Option A: API autoriza e redireciona para URL assinada
- `GET` de streaming e de download checam acesso e respondem 302 para uma URL assinada. O storage atende às requisições `Range` com 206. O download usa `Content-Disposition: attachment` na assinatura.
- **Backend:** só autoriza e assina. **Frontend:** usa a rota da API no `<video>` ou em um link.
- **Pros:** Nenhum byte de vídeo passa pela API. `Range` e nome do arquivo no download funcionam **[testado: 206 com `Content-Range` e `Content-Disposition` corretos]**. Segue o diagrama.
- **Cons:** Quem tiver a URL assinada acessa o vídeo até ela expirar. Uma reprodução mais longa que a validade precisa pedir nova URL.

### Option B: API repassa o conteúdo com `Range`
- A API lê o trecho do storage e o transmite ao cliente.
- **Backend:** implementa `Range`, 206 e 416. **Frontend:** URL estável.
- **Pros:** Controle de acesso a cada requisição. Storage nunca exposto.
- **Cons:** Todo o tráfego de vídeo passa pela API, o que contraria o objetivo de não impactar a performance.

### Option C: HLS com transcodificação
- O worker gera segmentos em várias qualidades, e o player escolhe conforme a conexão.
- **Backend:** transcodificação e muitos objetos por vídeo. **Frontend:** precisa de player HLS.
- **Pros:** Qualidade adaptativa e compatibilidade ampla de formatos.
- **Cons:** Muito mais CPU, armazenamento e tempo até ficar pronto. Vai além do que a fase pede.

**Recommendation:** **Option A (redirecionamento para URL assinada)** — entrega streaming real e download sem carregar a API. Sugestão: validade de 6 horas para streaming e 1 hora para iniciar o download. Sem transcodificação, formatos que o navegador não lê não tocariam; por isso, aceitar só MP4 e WebM nesta fase, conferindo o formato real no `ffprobe`. Codecs incomuns dentro desses formatos ainda podem não tocar em alguns navegadores.

**Decision:** A (API autoriza e redireciona para URL assinada)

**Revisions:**
- 2026-12-26 — A consulta do vídeo devolve a URL assinada da thumbnail, válida por 1 hora, ou `null` enquanto o vídeo não estiver pronto; não há rota própria para a thumbnail. Rationale: o bucket é privado (TD-04), e faltava definir como o cliente obtém a imagem.

---

## TD-10: Quem acessa o vídeo antes de existir publicação

**Scope:** Backend

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** Publicação e visibilidade só chegam na Fase 04, mas streaming e download são desta fase. É preciso definir quem pode ver um vídeo pronto enquanto isso. Vídeo que ainda não está pronto só é visível ao dono, em qualquer opção. O guard JWT é global, então rotas anônimas precisam de `@Public()`.

**Options:**

### Option A: Pronto = acessível a quem tem o link
- Consulta, streaming e download de vídeos prontos são públicos. Não há listagem pública nesta fase.
- **Pros:** Cumpre "usuários anônimos podem assistir livremente". Equivale ao "unlisted" da Fase 04, apoiado no ID difícil de adivinhar (TD-08). Permite demonstrar o streaming sem login.
- **Cons:** O dono não consegue esconder um vídeo pronto até a Fase 04. Na Fase 04 será preciso definir a visibilidade dos vídeos já existentes.

### Option B: Só o dono até a Fase 04
- Todas as rotas exigem autenticação e posse do canal.
- **Pros:** Nada é exposto antes de o dono publicar. Combina com a ideia de rascunho.
- **Cons:** O acesso anônimo não pode ser demonstrado nesta fase. As rotas mudarão de contrato na Fase 04. Um elemento `<video>` não envia o cabeçalho `Authorization`, então o frontend precisaria de um intermediário.

**Recommendation:** **Option A (acessível a quem tem o link)** — segue a visão geral do projeto e evita refazer o contrato das rotas na Fase 04, que só acrescentará a regra de visibilidade. Para quem não é o dono, um vídeo que não está pronto responde 404, sem revelar que existe. **Encaminhamento para a Fase 04 (decidido em 2026-12-25):** nesta fase, a regra de acesso fica em um único ponto, usado por consulta, streaming e download: é o dono, ou o vídeo está pronto. A Fase 04 acrescenta a coluna de visibilidade e muda só essa regra: é o dono, ou o vídeo está pronto e é público ou não listado. Vídeos novos nascem privados até o dono publicar, e os já existentes são migrados como privados. A coluna de visibilidade não entra na Fase 03.

**Decision:** A (Pronto = acessível a quem tem o link)

**Revisions:**
- 2026-12-25 — Rotas públicas de vídeo usam autenticação opcional: sem token, anônimo; token válido identifica o dono; token inválido ou expirado, 401. O dono consulta o status sempre; streaming e download exigem vídeo pronto também para ele (409 se não estiver; 404 para os demais). Rationale: o `JwtAuthGuard` ignora o token em rotas `@Public()`, então o dono não seria reconhecido, e antes de `ready` não há arquivo validado para entregar. Substitui, para streaming e download, a regra "é o dono, ou o vídeo está pronto".

---

## TD-11: Modelo do ciclo de status

**Scope:** Backend

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** O ciclo rascunho → processando → pronto/erro precisa aparecer no banco. "Rascunho" aqui significa "upload iniciado"; na Fase 04 haverá também "rascunho → publicação". Misturar os dois conceitos agora geraria retrabalho depois.

**Options:**

### Option A: Um enum de processamento, separado da futura publicação
- Coluna `status` com `draft`, `processing`, `ready` e `failed`, mais motivo da falha. A publicação virá em outra coluna na Fase 04. As transições são atualizações condicionais ao status atual.
- **Pros:** Simples de consultar e testar. Atualização condicional evita corridas. Não limita a Fase 04.
- **Cons:** Guarda só o estado atual, sem histórico. "Enviando" e "nunca enviou" ficam ambos em `draft`.

### Option B: Um enum único para tudo
- O mesmo `status` incluiria publicação: `draft`, `processing`, `ready`, `published`, `unlisted`, `failed`.
- **Pros:** Uma coluna só.
- **Cons:** Mistura estado técnico com escolha do usuário. Antecipa a Fase 04, fora do escopo.

### Option C: Status mais tabela de tentativas
- Como a opção A, com uma tabela que registra cada processamento (início, fim, erro).
- **Pros:** Histórico completo para diagnóstico.
- **Cons:** Mais uma tabela e sua manutenção. A fila já guarda tentativas recentes.

**Recommendation:** **Option A (enum de processamento separado)** — cobre exatamente o ciclo pedido e deixa a publicação livre para a Fase 04. Transições permitidas: `draft → processing` na conclusão do upload, `processing → ready`, `processing → failed` e `failed → processing` em um reprocessamento. O motivo da falha é um código estável, sem expor a saída do FFmpeg.

**Decision:** A (Um enum de processamento, separado da futura publicação)

---

## TD-12: Falhas, retry e idempotência do processamento

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Serviço de processamento em segundo plano (filas)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** Depende da TD-01 e da TD-11. As filas avaliadas entregam ao menos uma vez: se o worker cair ou perder o lock, o mesmo job pode rodar de novo, até em paralelo. Há também dois tipos de erro: temporário (storage fora do ar) e permanente (arquivo que não é vídeo).

**Options:**

### Option A: Retry só para erro temporário, com processamento idempotente
- Erros temporários são repetidos com espera crescente; os permanentes falham na hora. O vídeo só vai para `failed` quando não há mais tentativas. Chaves fixas no storage e atualização condicional do status tornam a repetição inofensiva.
- **Pros:** Recupera-se sozinho de instabilidades, sem insistir em arquivo inválido. O usuário só vê erro quando ele é definitivo. Um arquivo ruim não trava a fila.
- **Cons:** Exige classificar os erros. Um erro mal classificado falha cedo demais ou repete à toa.

### Option B: Retry igual para qualquer erro
- Toda falha é repetida N vezes e depois vira `failed`.
- **Pros:** Sem classificação de erros.
- **Cons:** Arquivo inválido repete à toa e demora a mostrar o erro.

### Option C: Sem retry automático
- Qualquer falha vira `failed`, e o dono pede para reprocessar.
- **Pros:** Comportamento previsível e o código mais simples.
- **Cons:** Uma falha de rede de segundos vira problema do usuário.

**Recommendation:** **Option A (retry para erro temporário, com idempotência)** — é a única que trata bem os dois tipos de erro. Sugestão: 3 tentativas com espera exponencial a partir de 10 segundos. Worker morto é detectado pelo mecanismo da fila e o job é retomado; ao esgotar o limite, o vídeo vai para `failed`, sem ficar preso em `processing`. O arquivo original é mantido, permitindo reprocessar. Um endpoint de reprocessamento manual não está no plano da fase e fica fora, salvo se você pedir.

**Decision:** A (Retry só para erro temporário, com processamento idempotente)

---

## TD-13: Publicação confiável do job

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de processamento em segundo plano (filas)", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** Depende da TD-01. Ao concluir o upload, a API muda o status para `processing` e publica o job. Se a fila não for o PostgreSQL, são dois sistemas: uma queda entre as duas operações deixa o vídeo em `processing` para sempre, sem job. **Se a TD-01 for a opção B (pg-boss), escolha a opção C aqui.**

**Options:**

### Option A: Publicar após o commit, com reconciliação periódica
- A API grava o status e depois publica com `jobId` igual ao ID do vídeo. Uma tarefa periódica republica os vídeos em `processing` há tempo demais e sem job ativo.
- **Pros:** Simples, sem tabela nova. O `jobId` fixo evita duplicar enquanto o job existir **[testado no BullMQ]**. Também cobre a perda de dados do Redis.
- **Cons:** Em uma falha, o vídeo espera até a próxima varredura. A fila não aceita um `jobId` que ainda guarda, então jobs terminados precisam ser removidos para permitir republicar.

### Option B: Outbox transacional
- O job é gravado em uma tabela na mesma transação do status, e um processo publica o que está pendente.
- **Pros:** Nenhum job se perde. Padrão conhecido e reaproveitável para outros eventos.
- **Cons:** Tabela, publicador e limpeza a mais, para um único tipo de mensagem.

### Option C: Publicar na mesma transação do banco
- Só com fila no PostgreSQL que aceite a transação corrente (TD-01, opção B): status e job são gravados juntos.
- **Pros:** Atômico, sem reconciliação nem tabela própria **[testado com pg-boss e TypeORM]**.
- **Cons:** Indisponível com Redis ou RabbitMQ.

**Recommendation:** **Option A (publicar e reconciliar)**, em conjunto com a TD-01 opção A — com um só tipo de job, a varredura dá a mesma garantia final do outbox com menos peças, e pode compartilhar o agendamento da limpeza da TD-03. Se a TD-01 for pg-boss, a recomendação passa a ser a opção C.

**Decision:** A (Publicar após o commit, com reconciliação periódica)

**Revisions:**
- 2026-12-25 — A reconciliação usa o mesmo agendador e a mesma fila de manutenção da TD-03, e o worker registra os agendamentos sempre que inicia. Rationale: faltava definir quem executa a tarefa. Registrar de novo não duplica o agendamento e o recria se o Redis perder os dados.
- 2026-12-26 — Frequências: reconciliação a cada 5 minutos, para vídeos em `processing` há mais de 15 minutos; limpeza da TD-03 a cada 1 hora. Na reconciliação: sem job, publica de novo; com job ativo, aguardando ou agendado para nova tentativa, não altera; com job que esgotou as tentativas, marca `failed`. Rationale: sem tempos definidos o plano teria que inventá-los, e republicar job esgotado criaria um ciclo sem fim com vídeos que derrubam o worker.

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Tecnologia de fila | A — BullMQ + Redis | A |
| TD-02 | Cross-layer | Protocolo de upload de até 10GB | A — Multipart S3 com URLs pré-assinadas | A |
| TD-03 | Backend | Conclusão do upload e uploads abandonados | A — Conclusão pelo cliente, validação e limpeza agendada | A |
| TD-04 | Backend | Organização de buckets e chaves | A — Dois buckets privados | A |
| TD-05 | Backend | Cliente S3 e endpoint das URLs assinadas | A — AWS SDK v3 com dois endpoints | A |
| TD-06 | Backend | Como o worker roda | A — Mesmo código, container separado | A |
| TD-07 | Backend | Metadados e thumbnail | A — FFmpeg lendo a URL assinada | A |
| TD-08 | Cross-layer | Identificador da URL única | A — 11 caracteres com `crypto` | A |
| TD-09 | Cross-layer | Streaming e download | A — Redirecionar para URL assinada | A |
| TD-10 | Backend | Acesso antes de existir publicação | A — Acessível a quem tem o link | A |
| TD-11 | Backend | Modelo do ciclo de status | A — Enum de processamento separado | A |
| TD-12 | Backend | Falhas, retry e idempotência | A — Retry para erro temporário, com idempotência | A |
| TD-13 | Backend | Publicação confiável do job | A — Publicar e reconciliar (C se TD-01 = B) | A |

## Fontes

- BullMQ: [backend PostgreSQL](https://github.com/taskforcesh/bullmq/blob/master/docs/gitbook/guide/postgresql.md), [retry](https://github.com/taskforcesh/bullmq/blob/master/docs/gitbook/guide/retrying-failing-jobs.md), [jobs interrompidos](https://github.com/taskforcesh/bullmq/blob/master/docs/gitbook/guide/jobs/stalled.md), [release v6.0.0](https://github.com/taskforcesh/bullmq/releases/tag/v6.0.0)
- pg-boss: [transações](https://github.com/timgit/pg-boss/blob/master/docs/api/adapters.md), [filas, heartbeat e dead letter](https://github.com/timgit/pg-boss/blob/master/docs/api/queues.md)
- RabbitMQ: [timeout de ack](https://www.rabbitmq.com/docs/consumers), [novidades da 4.3](https://www.rabbitmq.com/blog/2026/04/23/rabbitmq-4.3-release)
- Amazon S3: [limite do PUT único](https://docs.aws.amazon.com/AmazonS3/latest/userguide/upload-objects.html), [limites do multipart](https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html), [URLs pré-assinadas](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html), [lifecycle de multipart incompleto](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpu-abort-incomplete-mpu-lifecycle-config.html)
- AWS SDK v3: [configuração de checksum e endpoint](https://github.com/aws/aws-sdk-js-v3/blob/main/supplemental-docs/CLIENTS.md)
- tusd: [hooks](https://tus.github.io/tusd/advanced-topics/hooks/)
- MinIO: [relato do arquivamento da edição comunitária](https://www.glukhov.org/data-infrastructure/object-storage/minio-dead/) (fonte secundária; a indisponibilidade das imagens foi verificada diretamente)
