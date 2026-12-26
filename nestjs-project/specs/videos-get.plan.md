---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.11
target_file: nestjs-project/test/videos-get.e2e-spec.ts
---

# GET /videos/:publicId Test Plan

## Application Overview

Devolve os dados e o status de um vídeo. Qualquer pessoa vê um vídeo pronto; antes disso, só o dono.

## Test Scenarios

### 1. GET /videos/:publicId

**Setup:** app criada com `AppModule` e a mesma configuração global do `main.ts` (pipes e filtros); banco, MinIO e Redis reais, com os buckets e o prefixo de fila de teste. Em `beforeEach`: tabelas limpas, fila esvaziada e contador de requisições zerado. Usuários A (dono) e B registrados, confirmados e autenticados pela API. Vídeos de A gravados direto no banco, um em cada status; o `ready` tem metadados preenchidos e objetos reais no storage. O worker ainda não existe neste passo.

#### 1.1. returns-ready-video-to-anonymous

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. GET do vídeo `ready`, sem token
    - expect: status 200, com `duration_seconds`, `width` e `height` preenchidos
    - expect: `url` termina em `/videos/{public_id}`
  2. GET em `thumbnail_url`
    - expect: status 200 com `Content-Type: image/jpeg`

#### 1.2. hides-unready-video-from-others

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. GET dos vídeos `draft`, `processing` e `failed`, sem token e como B
    - expect: status 404 e `error: VIDEO_NOT_FOUND` em todos
  2. GET de um `publicId` inexistente
    - expect: a mesma resposta 404

#### 1.3. returns-any-status-to-owner

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. GET de cada um dos 4 vídeos como A
    - expect: status 200, com o `status` correspondente
    - expect: `thumbnail_url` é `null` em `draft`, `processing` e `failed`

#### 1.4. returns-failure-reason-to-owner

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. GET do vídeo `failed` como A
    - expect: status 200 com `failure_reason: INVALID_MEDIA`

#### 1.5. never-exposes-internal-fields

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. GET de cada vídeo como A
    - expect: as chaves do corpo são exatamente as do contrato
    - expect: nenhum valor contém o `upload_id`, e `id` e a chave do objeto original não aparecem

#### 1.6. rejects-invalid-token

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. GET do vídeo `ready` com token inválido
    - expect: status 401, e não a resposta de anônimo
