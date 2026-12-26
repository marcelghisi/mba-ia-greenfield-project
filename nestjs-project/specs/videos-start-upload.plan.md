---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.7
target_file: nestjs-project/test/videos-start-upload.e2e-spec.ts
---

# POST /videos Test Plan

## Application Overview

Inicia o upload: cria o vídeo como rascunho, com URL única, e abre o multipart no storage. O arquivo não passa pela API.

## Test Scenarios

### 1. POST /videos

**Setup:** app criada com `AppModule` e a mesma configuração global do `main.ts` (pipes e filtros); banco, MinIO e Redis reais, com os buckets e o prefixo de fila de teste. Em `beforeEach`: tabelas limpas, fila esvaziada e contador de requisições zerado. Usuários A (dono) e B registrados, confirmados e autenticados pela API.

#### 1.1. creates-draft-with-unique-url

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. POST /videos como A, com `filename`, `content_type: video/mp4`, `size_bytes` de 20MiB e `title`
    - expect: status 201
    - expect: `public_id` tem 11 caracteres do alfabeto base64url
    - expect: `status` é `draft`, `part_size_bytes` é 16777216 e `part_count` é 2
    - expect: `url` termina em `/videos/{public_id}` e `upload_expires_at` fica 24h à frente
    - expect: o corpo não contém o `id` interno nem o `upload_id`
  2. Consultar a tabela `videos`
    - expect: uma linha em `draft`, ligada ao canal de A, com `upload_id` preenchido

#### 1.2. accepts-10gib-limit

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. POST /videos como A, com `size_bytes: 10737418240`
    - expect: status 201
    - expect: `part_count` é 640

#### 1.3. rejects-invalid-body

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. POST /videos com `size_bytes: 10737418241`
    - expect: status 400 e `error: VALIDATION_ERROR`
  2. POST /videos com `content_type: video/quicktime`
    - expect: status 400 e `error: VALIDATION_ERROR`
  3. Consultar a tabela `videos`
    - expect: nenhuma linha criada

#### 1.4. defaults-title-to-filename

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. POST /videos com `filename: minhas.ferias.mp4`, sem `title`
    - expect: status 201
    - expect: `title` é `minhas.ferias`

#### 1.5. rejects-anonymous

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. POST /videos com corpo válido, sem token
    - expect: status 401
    - expect: nenhuma linha na tabela `videos`

#### 1.6. limits-requests-per-user

**Covers AC:** #7
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. 60 chamadas a POST /videos como A dentro de um minuto
    - expect: nenhuma retorna 429
  2. 61ª chamada como A
    - expect: status 429
  3. POST /videos como B, a partir do mesmo IP
    - expect: status 201

### 2. POST /videos com storage indisponível

**Setup:** app criada com `AppModule` e a mesma configuração global do `main.ts` (pipes e filtros); banco, MinIO e Redis reais, com os buckets e o prefixo de fila de teste. Em `beforeEach`: tabelas limpas, fila esvaziada e contador de requisições zerado. Usuários A (dono) e B registrados, confirmados e autenticados pela API. Segunda instância da app com o endpoint interno do storage apontado para uma porta fechada, para a falha de conexão ser real.

#### 2.1. removes-draft-when-storage-is-down

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. POST /videos como A, com corpo válido
    - expect: status 503 e `error: STORAGE_UNAVAILABLE`
  2. Consultar a tabela `videos`
    - expect: nenhuma linha permanece
