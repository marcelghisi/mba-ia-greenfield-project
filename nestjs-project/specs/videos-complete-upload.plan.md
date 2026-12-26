---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.9
target_file: nestjs-project/test/videos-complete-upload.e2e-spec.ts
---

# POST /videos/:publicId/upload/complete Test Plan

## Application Overview

Conclui o upload: a API confere as partes no storage, muda o vídeo para `processing` e publica o job de processamento.

## Test Scenarios

### 1. POST /videos/:publicId/upload/complete

**Setup:** app criada com `AppModule` e a mesma configuração global do `main.ts` (pipes e filtros); banco, MinIO e Redis reais, com os buckets e o prefixo de fila de teste. Em `beforeEach`: tabelas limpas, fila esvaziada e contador de requisições zerado. Usuários A (dono) e B registrados, confirmados e autenticados pela API. Um upload iniciado por A, com 2 partes. O worker não roda no processo do teste, então o job permanece na fila.

#### 1.1. completes-and-queues-processing

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Enviar as 2 partes ao storage e chamar POST complete como A
    - expect: status 202, com `public_id` e `status: processing`
  2. Consultar o banco, o storage e a fila
    - expect: `processing_started_at` preenchido e `upload_id` nulo
    - expect: o objeto `{videoId}/original` existe com o tamanho declarado
    - expect: há um único job `process-video`, com o `videoId` correto

#### 1.2. rejects-missing-parts

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Enviar só a parte 1 e chamar POST complete como A
    - expect: status 409 e `error: UPLOAD_INCOMPLETE`
    - expect: o vídeo continua em `draft` e a fila, vazia

#### 1.3. rejects-size-mismatch

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Enviar as 2 partes, a última menor que o declarado, e chamar POST complete como A
    - expect: status 409 e `error: UPLOAD_INCOMPLETE`
    - expect: o vídeo continua em `draft` e a fila, vazia

#### 1.4. is-idempotent-when-repeated

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Concluir o upload, mudar o vídeo para `ready` no banco, esvaziar a fila e repetir POST complete
    - expect: status 202 com `status: ready`
    - expect: nenhum job novo na fila

#### 1.5. handles-concurrent-completion

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Enviar as 2 partes e disparar duas chamadas POST complete ao mesmo tempo
    - expect: as duas retornam 202
    - expect: há um único job na fila e o vídeo está em `processing`

#### 1.6. hides-video-from-non-owner

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Chamar POST complete como B
    - expect: status 404 e `error: VIDEO_NOT_FOUND`
    - expect: o vídeo continua em `draft`
  2. Chamar POST complete sem token
    - expect: status 401

### 2. POST /videos/:publicId/upload/complete com Redis indisponível

**Setup:** app criada com `AppModule` e a mesma configuração global do `main.ts` (pipes e filtros); banco, MinIO e Redis reais, com os buckets e o prefixo de fila de teste. Em `beforeEach`: tabelas limpas, fila esvaziada e contador de requisições zerado. Usuários A (dono) e B registrados, confirmados e autenticados pela API. Segunda instância da app com a fila apontada para uma porta fechada, para a falha de conexão ser real.

#### 2.1. keeps-processing-when-queue-is-down

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Enviar as 2 partes e chamar POST complete como A
    - expect: status 202 com `status: processing`, em poucos segundos
    - expect: o vídeo está em `processing` no banco, com `processing_started_at` preenchido
