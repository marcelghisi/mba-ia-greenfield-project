---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.8
target_file: nestjs-project/test/videos-upload-parts.e2e-spec.ts
---

# Upload parts Test Plan

## Application Overview

Assina em lote as URLs de envio das partes e informa quais já chegaram ao storage, para o cliente retomar um upload interrompido.

## Test Scenarios

### 1. POST /videos/:publicId/upload/part-urls

**Setup:** app criada com `AppModule` e a mesma configuração global do `main.ts` (pipes e filtros); banco, MinIO e Redis reais, com os buckets e o prefixo de fila de teste. Em `beforeEach`: tabelas limpas, fila esvaziada e contador de requisições zerado. Usuários A (dono) e B registrados, confirmados e autenticados pela API. Um upload iniciado por A, com 2 partes, salvo indicação contrária.

#### 1.1. signs-requested-parts

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. POST part-urls como A com `part_numbers: [1, 2]`
    - expect: status 200 e `expires_in: 3600`
    - expect: `parts` tem um item por parte pedida, com `part_number` e `url`
  2. PUT de 16MiB na URL da parte 1, direto no storage
    - expect: o storage responde 200

#### 1.2. accepts-100-parts-per-batch

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Iniciar um upload de 10GiB e pedir as partes de 1 a 100
    - expect: status 200 com 100 URLs distintas

#### 1.3. rejects-invalid-batches

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. POST part-urls com 101 números
    - expect: status 400 e `error: VALIDATION_ERROR`
  2. POST part-urls com `[1, 1]`
    - expect: status 400 e `error: VALIDATION_ERROR`
  3. POST part-urls com lista vazia
    - expect: status 400 e `error: VALIDATION_ERROR`

#### 1.4. rejects-part-above-count

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. POST part-urls com `[3]`
    - expect: status 400 e `error: INVALID_PART_NUMBER`

### 2. GET /videos/:publicId/upload/parts

**Setup:** app criada com `AppModule` e a mesma configuração global do `main.ts` (pipes e filtros); banco, MinIO e Redis reais, com os buckets e o prefixo de fila de teste. Em `beforeEach`: tabelas limpas, fila esvaziada e contador de requisições zerado. Usuários A (dono) e B registrados, confirmados e autenticados pela API. Um upload iniciado por A, com 2 partes.

#### 2.1. lists-only-received-parts

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Enviar só a parte 1 ao storage e chamar GET parts como A
    - expect: status 200, `part_count: 2` e `part_size_bytes: 16777216`
    - expect: `uploaded_parts` contém só a parte 1, com 16777216 bytes
  2. Enviar a parte 2 e repetir a consulta
    - expect: `uploaded_parts` contém as partes 1 e 2

### 3. Acesso e status das duas rotas

**Setup:** app criada com `AppModule` e a mesma configuração global do `main.ts` (pipes e filtros); banco, MinIO e Redis reais, com os buckets e o prefixo de fila de teste. Em `beforeEach`: tabelas limpas, fila esvaziada e contador de requisições zerado. Usuários A (dono) e B registrados, confirmados e autenticados pela API. Um upload iniciado por A, com 2 partes.

#### 3.1. hides-video-from-non-owner

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Chamar as duas rotas como B
    - expect: status 404 e `error: VIDEO_NOT_FOUND` nas duas
  2. Chamar as duas rotas como A com um `publicId` inexistente
    - expect: status 404 e `error: VIDEO_NOT_FOUND` nas duas
  3. Chamar as duas rotas sem token
    - expect: status 401 nas duas

#### 3.2. rejects-video-outside-draft

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Mudar o vídeo para `processing` no banco e chamar as duas rotas como A
    - expect: status 409 e `error: UPLOAD_NOT_IN_PROGRESS` nas duas
