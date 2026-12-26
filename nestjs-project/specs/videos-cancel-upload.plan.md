---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.10
target_file: nestjs-project/test/videos-cancel-upload.e2e-spec.ts
---

# DELETE /videos/:publicId/upload Test Plan

## Application Overview

Cancela um upload em andamento: aborta o multipart, libera o espaço no storage e remove o rascunho.

## Test Scenarios

### 1. DELETE /videos/:publicId/upload

**Setup:** app criada com `AppModule` e a mesma configuração global do `main.ts` (pipes e filtros); banco, MinIO e Redis reais, com os buckets e o prefixo de fila de teste. Em `beforeEach`: tabelas limpas, fila esvaziada e contador de requisições zerado. Usuários A (dono) e B registrados, confirmados e autenticados pela API. Um upload iniciado por A, com 2 partes.

#### 1.1. removes-draft-and-parts

**Covers AC:** #1, #2
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Enviar a parte 1 e chamar DELETE upload como A
    - expect: status 204, sem corpo
  2. GET /videos/:publicId/upload/parts como A
    - expect: status 404 e `error: VIDEO_NOT_FOUND`
  3. Consultar o multipart direto no storage
    - expect: o upload não existe mais (`NoSuchUpload`)

#### 1.2. rejects-video-outside-draft

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Concluir o upload e chamar DELETE upload como A
    - expect: status 409 e `error: UPLOAD_NOT_IN_PROGRESS`
    - expect: a linha e o objeto `{videoId}/original` continuam existindo

#### 1.3. hides-video-from-non-owner

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Chamar DELETE upload como B
    - expect: status 404 e `error: VIDEO_NOT_FOUND`
    - expect: o rascunho e as partes continuam existindo
  2. Chamar DELETE upload sem token
    - expect: status 401

#### 1.4. survives-race-with-completion

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Enviar as 2 partes e disparar DELETE upload e POST complete ao mesmo tempo, em 10 uploads diferentes
    - expect: nenhuma resposta é 500
    - expect: em cada upload, ou o vídeo foi removido, ou está em `processing` com o objeto presente no storage
